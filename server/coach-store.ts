import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { CoachRecord, CoachCheckpoint } from "../shared/coach.js";
import { AccessError, membership, membershipWrite } from "./membership.js";
import { readOwnedFocus } from "./focus.js";

export function coachStore(db: Pool) {
  async function access(
    client: Pool | PoolClient,
    actor: string,
    id: string,
    ownerOnly = false,
  ) {
    const dept = await membership(client, actor);
    if (!dept)
      throw new AccessError(403, "Active department membership is required.");
    const row = (
      await client.query(
        `SELECT f.user_id AS owner,u.name FROM position_focuses f JOIN users u ON u.id=f.user_id
      WHERE f.id::text=$1 AND f.department_id=$2 AND (f.user_id=$3 OR ($4 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=f.user_id AND m.department_id=$2 AND m.deleted_at IS NULL)))`,
        [id, dept.id, actor, !ownerOnly && dept.role === "career-lead"],
      )
    ).rows[0];
    if (!row) throw new AccessError(404, "Position focus not found.");
    return { ...row, dept };
  }
  async function record(actor: string, id: string): Promise<CoachRecord> {
    // One transaction holds authority and the document/notes snapshot together.
    return membershipWrite(db, async (client) => {
      const a = await access(client, actor, id);
      const focus = await readOwnedFocus(client, a.owner, a.dept.id, id);
      const checkpoint =
        a.owner === actor
          ? ((
              await client.query(
                "SELECT document FROM coach_checkpoints WHERE focus_id::text=$1",
                [id],
              )
            ).rows[0]?.document as CoachCheckpoint)
          : undefined;
      const requests = (
        await client.query(
          `SELECT id,created_at AS at,document FROM focus_review_requests WHERE focus_id::text=$1 ORDER BY version`,
          [id],
        )
      ).rows;
      const notes = (
        await client.query(
          `SELECT n.id,n.author_id AS "authorId",u.name AS "authorName",CASE WHEN n.deleted_at IS NULL THEN n.body ELSE '' END AS body,
        n.created_at AS "createdAt",n.deleted_at AS "deletedAt",r.version AS "requestVersion"
        FROM focus_review_notes n JOIN focus_review_requests r ON r.id=n.request_id JOIN users u ON u.id=n.author_id WHERE r.focus_id::text=$1 ORDER BY n.created_at,n.id`,
          [id],
        )
      ).rows;
      const readIds = (
        await client.query(
          `SELECT x.note_id AS id FROM focus_note_reads x JOIN focus_review_notes n ON n.id=x.note_id JOIN focus_review_requests r ON r.id=n.request_id WHERE r.focus_id::text=$1 AND x.user_id=$2`,
          [id, actor],
        )
      ).rows.map((r) => r.id);
      return {
        focus,
        memberId: a.owner,
        memberName: a.name,
        checkpoint: checkpoint ?? null,
        requests,
        notes,
        readIds,
      };
    });
  }
  async function change(
    actor: string,
    id: string,
    work: (
      client: PoolClient,
      a: Awaited<ReturnType<typeof access>>,
    ) => Promise<void | boolean>,
    ownerOnly = false,
    onChanged?: () => void,
  ) {
    const changed = await membershipWrite(db, async (client) => {
      const a = await access(client, actor, id, ownerOnly);
      await client.query(
        "SELECT id FROM position_focuses WHERE id::text=$1 FOR UPDATE",
        [id],
      );
      return work(client, a);
    });
    if (changed) onChanged?.();
    return record(actor, id);
  }
  async function latest(client: PoolClient, id: string, version: number) {
    const row = (
      await client.query(
        "SELECT id,version FROM focus_review_requests WHERE focus_id::text=$1 ORDER BY version DESC LIMIT 1",
        [id],
      )
    ).rows[0];
    if (!row || row.version !== version)
      throw new AccessError(
        409,
        "The review changed. Reopen it before adding your note.",
      );
    return row;
  }
  async function requireDraftNotes(client: PoolClient, a: Awaited<ReturnType<typeof access>>, id: string) {
    const focus = await readOwnedFocus(client, a.owner, a.dept.id, id);
    if (focus.status !== "draft")
      throw new AccessError(409, "Notes are read-only after the focus is confirmed.");
  }
  return {
    record,
    access,
    progress(
      actor: string,
      id: string,
      version: number,
      revision: string | 0,
      checkpoint?: CoachCheckpoint,
    ) {
      return change(
        actor,
        id,
        async (client, a) => {
          const focus = await readOwnedFocus(client, actor, a.dept.id, id);
          if (focus.status !== "draft" || focus.version !== version)
            throw new AccessError(
              409,
              "This focus changed. Your coaching answers are retained; reopen the current draft before continuing.",
            );
          const previous = (
            await client.query(
              "SELECT document FROM coach_checkpoints WHERE focus_id::text=$1",
              [id],
            )
          ).rows[0]?.document;
          if ((previous?.revision ?? 0) !== revision)
            throw new AccessError(
              409,
              "Coaching progress changed in another window. Reopen the saved progress before replacing it.",
            );
          if (checkpoint) {
            const section = focus.sections[checkpoint.sectionIndex ?? 0];
            if (
              !checkpoint.entry ||
              (checkpoint.sectionIndex ?? 0) > focus.sections.length ||
              (checkpoint.entry === "goal" &&
                (!section ||
                  (checkpoint.goalIndex ?? 0) > section.goals.length))
            )
              throw new AccessError(
                400,
                "Choose an objective or goal in this focus.",
              );
            await client.query(
              `INSERT INTO coach_checkpoints(focus_id,document) VALUES($1,$2)
            ON CONFLICT(focus_id) DO UPDATE SET document=EXCLUDED.document`,
              [
                id,
                JSON.stringify({
                  ...checkpoint,
                  sourceVersion: version,
                  revision: randomUUID(),
                }),
              ],
            );
          } else
            await client.query(
              "DELETE FROM coach_checkpoints WHERE focus_id::text=$1",
              [id],
            );
        },
        true,
      );
    },
    request(actor: string, id: string, version: number, note?: string, onRequested?: () => void) {
      return change(
        actor,
        id,
        async (client, a) => {
          const focus = await readOwnedFocus(client, actor, a.dept.id, id);
          if (focus.status !== "draft" || focus.version !== version)
            throw new AccessError(
              409,
              "Save and reopen your latest draft before requesting review.",
            );
          if (
            !focus.sections.some((s) => s.kind === "normal" && s.goals.length)
          )
            throw new AccessError(
              400,
              "Add an objective and goal before requesting review.",
            );
          const inserted = await client.query(
            `INSERT INTO focus_review_requests(id,focus_id,version,document) VALUES($1,$2,$3,$4) ON CONFLICT(focus_id,version) DO NOTHING RETURNING id`,
            [randomUUID(), id, version, JSON.stringify(focus)],
          );
          // Replaying the request cannot create duplicate notes.
          if (note && inserted.rowCount)
            await client.query(
              "INSERT INTO focus_review_notes(id,request_id,author_id,body) VALUES($1,$2,$3,$4)",
              [randomUUID(), inserted.rows[0].id, actor, note],
            );
          return inserted.rowCount === 1;
        },
        true,
        onRequested,
      );
    },
    addNote(actor: string, id: string, version: number, body: string) {
      return change(actor, id, async (client, a) => {
        await requireDraftNotes(client, a, id);
        const request = await latest(client, id, version);
        await client.query(
          "INSERT INTO focus_review_notes(id,request_id,author_id,body) VALUES($1,$2,$3,$4)",
          [randomUUID(), request.id, actor, body],
        );
      });
    },
    removeNote(actor: string, id: string, noteId: string) {
      return change(actor, id, async (client, a) => {
        await requireDraftNotes(client, a, id);
        const result = await client.query(
          `UPDATE focus_review_notes n SET deleted_at=COALESCE(n.deleted_at,now()) FROM focus_review_requests r
        WHERE n.id::text=$1 AND n.author_id=$2 AND n.request_id=r.id AND r.focus_id::text=$3 RETURNING n.id`,
          [noteId, actor, id],
        );
        if (!result.rowCount)
          throw new AccessError(403, "You can remove only your own notes.");
      });
    },
    markRead(actor: string, id: string, noteIds: string[]) {
      return change(actor, id, async (client) => {
        await client.query(
          `INSERT INTO focus_note_reads(note_id,user_id)
        SELECT n.id,$1 FROM focus_review_notes n JOIN focus_review_requests r ON r.id=n.request_id WHERE r.focus_id::text=$2 AND n.id::text=ANY($3::text[])
        ON CONFLICT DO NOTHING`,
          [actor, id, noteIds],
        );
      });
    },
    async list(actor: string, lead = false) {
      const dept = await membership(db, actor);
      if (!dept)
        throw new AccessError(403, "Active department membership is required.");
      if (lead && dept.role !== "career-lead")
        throw new AccessError(
          403,
          "Only the career lead can open review requests.",
        );
      const rows = (
        await db.query(
          `SELECT f.id FROM position_focuses f WHERE f.department_id=$1 AND
      (CASE WHEN $3 THEN EXISTS(SELECT 1 FROM focus_review_requests r WHERE r.focus_id=f.id) AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=f.user_id AND m.department_id=$1 AND m.deleted_at IS NULL)
      ELSE f.user_id=$2 END) ORDER BY f.updated_at DESC`,
          [dept.id, actor, lead],
        )
      ).rows;
      const records = [];
      for (const row of rows) records.push(await record(actor, row.id));
      return records;
    },
  };
}
