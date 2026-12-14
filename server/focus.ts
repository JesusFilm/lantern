import { blankTitleMessage, maxGoalWordingLength, pastEndDateMessage, validFocusVersion } from "../shared/focus.js";
import { sourceObjectives, validateGoalWording } from "./goal-wording.js";
import { applyGoalCommand, calendarDate, currentGoalDay, requireGoalDate, validGoalDateChanges, retainTargetDates, validTargetDates, validTargetMoves, type GoalCommand } from "./goal-targets.js";
import type { CoachCheckpoint } from "../shared/coach.js";
import { localCalendarDay } from "../shared/team-points.js";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AccessError, membership, membershipWrite } from "./membership.js";
import type {
  FocusDraft,
  FocusDraftSection,
  FocusSection,
  PositionFocus,
} from "../shared/focus.js";
import { readDirection } from "./direction.js";
import { validateInitiativeAppearance } from "../shared/initiative-appearance.js";

const columns = `id,title,to_char(period_start,'YYYY-MM-DD') AS start,to_char(period_end,'YYYY-MM-DD') AS end,sections,version,updated_at AS "updatedAt",status,confirmed_at AS "confirmedAt",
  (SELECT jsonb_build_object('id',u.id,'name',u.name) FROM users u WHERE u.id=confirmed_by) AS "confirmedBy",
  (SELECT max(r.version) FROM focus_review_requests r WHERE r.focus_id=position_focuses.id) AS "latestRequestedVersion"`;
export async function listOwnedFocuses(db: Pool | PoolClient, userId: string, departmentId: string): Promise<PositionFocus[]> {
  const result = await db.query<PositionFocus>(
    `SELECT ${columns} FROM position_focuses WHERE user_id=$1 AND department_id=$2 ORDER BY period_start DESC,updated_at DESC`,
    [userId, departmentId],
  );
  return result.rows;
}
export async function readOwnedFocus(
  db: Pool | PoolClient,
  userId: string,
  departmentId: string,
  id: string,
): Promise<PositionFocus> {
  const result = await db.query(
    `SELECT ${columns} FROM position_focuses WHERE user_id=$1 AND department_id=$2 AND id::text=$3`,
    [userId, departmentId, id],
  );
  if (!result.rowCount) throw new AccessError(404, "Position focus not found.");
  return result.rows[0];
}

// The earliest calendar date in effect anywhere right now (UTC-12). Members enter
// dates in their own time zone, so this is the most lenient reading of "today".
export function earliestCurrentDate(now: Date): string {
  return new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// Applies when a focus is created or its end date is changed. Saved periods that
// have ended stay editable, and stored records are never re-checked against today.
function requireCurrentEndDate(end: string, now: Date) {
  if (end < earliestCurrentDate(now)) throw new AccessError(400, pastEndDateMessage);
}

function resolveGoalChoices(draft: FocusDraft, source: FocusSection[], enabled: boolean, now: Date) {
  const sections = retainTargetDates({ sections: source }, draft);
  if (!enabled) {
    if (draft.goalDateChanges !== undefined || draft.timeZone !== undefined)
      throw new AccessError(400, "Target date editing is unavailable.");
    return sections;
  }
  const today = currentGoalDay(now, draft.timeZone);
  const originals = sourceObjectives(source, sections);
  const seen = new Set<string>();
  for (const change of draft.goalDateChanges ?? []) {
    const section = sections[change.section];
    const key = change.section + "," + change.goal;
    if (section?.goals[change.goal] === undefined || seen.has(key))
      throw new AccessError(400, "Choose a distinct existing goal for each target date.");
    seen.add(key);
    const dates = section.goalTargetDates ?? [];
    const previous = dates.find(entry => entry.goal === change.goal);
    requireGoalDate(change.targetDate, previous?.targetDate, today);
    section.goalTargetDates = [...dates.filter(entry => entry.goal !== change.goal),
      { goal: change.goal, targetDate: change.targetDate }].sort((a,b) => a.goal - b.goal);
  }
  for (const [index, section] of sections.entries()) {
    const previous = originals[index];
    const unchosen = new Map<string, number>();
    previous?.goals.forEach((text, goal) => {
      if (!previous.goalTargetDates?.some(entry => entry.goal === goal))
        unchosen.set(text, (unchosen.get(text) ?? 0) + 1);
    });
    section.goals.forEach((text, goal) => {
      if (section.goalTargetDates?.some(entry => entry.goal === goal)) return;
      const remaining = unchosen.get(text) ?? 0;
      if (!remaining) throw new AccessError(400, "Choose a target date or select No target date for goal " + (goal + 1) + ".");
      unchosen.set(text, remaining - 1);
    });
  }
  return sections;
}

// A retry in the same member/department scope resolves to the same document.
// PostgreSQL accepts the 16 UUID bytes as hex and returns the canonical spelling.
function draftRequestUuid(userId: string, departmentId: string, requestId: string) {
  const bytes = createHash("sha256").update([userId, departmentId, requestId.toLowerCase()].join("/")).digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x80; // UUIDv8, application-defined contents.
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.subarray(0, 16).toString("hex");
}

// Both adapters hold the membership write lock and have resolved the active department.
export async function insertOwnedDraft(
  client: PoolClient, userId: string, departmentId: string, id: string,
  draft: FocusDraft, datesEnabled: boolean, now: Date,
): Promise<PositionFocus> {
  requireCurrentEndDate(draft.end, now);
  validateGoalWording(draft.sections);
  const sections = await resolveAlignment(client, userId, resolveGoalChoices(draft, [], datesEnabled, now));
  const saved = (
    await client.query(
      `INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${columns}`,
      [
        id,
        userId,
        departmentId,
        draft.title,
        draft.start,
        draft.end,
        JSON.stringify(sections),
      ],
    )
  ).rows[0];
  return saved;
}

export class DraftConflict extends AccessError {
  constructor(readonly code: "confirmed" | "stale_version", message: string) {
    super(409, message);
  }
}

// Resolve the saved version before interpreting any numbered selection.
export async function lockOwnedDraft(client: PoolClient, userId: string, departmentId: string, id: string, version: number) {
  const currentResult = await client.query(
    `SELECT ${columns} FROM position_focuses WHERE user_id=$1 AND department_id=$2 AND id::text=$3 FOR UPDATE`,
    [userId, departmentId, id],
  );
  if (!currentResult.rowCount)
    throw new AccessError(404, "Position focus not found.");
  const current = currentResult.rows[0] as PositionFocus;
  if (current.status === "confirmed")
    throw new DraftConflict(
      "confirmed",
      "This focus is confirmed and read-only. Your unsaved text is still here; copy it before closing this dialog.",
    );
  if (current.version !== version)
    throw new DraftConflict(
      "stale_version",
      "This focus changed in another window. Close this dialog and reopen the focus before editing.",
    );
  return current;
}

// Check proposed removals before issuing a preview. Recheck on save as direction and dates can change.
export async function validateDraftRevision(
  client: PoolClient, userId: string, current: PositionFocus, draft: FocusDraft, now: Date,
): Promise<FocusSection[]> {
  if (draft.end !== current.end) requireCurrentEndDate(draft.end, now);
  validateGoalWording(draft.sections, current.sections);
  return resolveAlignment(client, userId, draft.sections, current.sections);
}

export async function saveOwnedDraft(
  client: PoolClient, userId: string, departmentId: string, current: PositionFocus,
  draft: FocusDraft, now: Date,
): Promise<PositionFocus> {
  const { id, version } = current;
  const sections = await validateDraftRevision(client, userId, current, draft, now);
  const result = await client.query(
    `UPDATE position_focuses SET title=$4,period_start=$5,period_end=$6,sections=$7,version=version+1,updated_at=now() WHERE user_id=$1 AND department_id=$2 AND id::text=$3 AND version=$8 AND status='draft' RETURNING ${columns}`,
    [
      userId,
      departmentId,
      id,
      draft.title,
      draft.start,
      draft.end,
      JSON.stringify(sections),
      version,
    ],
  );
  if (!result.rowCount) throw new DraftConflict("stale_version", "Reopen the focus before editing.");
  return result.rows[0];
}

export function resolveDraftDates(draft: FocusDraft, current: PositionFocus, datesEnabled: boolean, now: Date) {
  return { ...draft, sections: resolveGoalChoices(draft, current.sections, datesEnabled, now) };
}

// A focus is saved atomically as one versioned document. Ownership never comes from its payload.
export function focusStore(db: Pool, now: () => Date = () => new Date()) {
  async function revise(
    userId: string, departmentId: string, id: string, version: number,
    change: (current: PositionFocus) => FocusDraft,
    checkpoint?: CoachCheckpoint,
  ): Promise<PositionFocus> {
    return membershipWrite(db, async (client) => {
      if ((await membership(client, userId))?.id !== departmentId)
        throw new AccessError(
          403,
          "Active department membership is required.",
        );
      const current = await lockOwnedDraft(client, userId, departmentId, id, version);
      const saved = await saveOwnedDraft(client, userId, departmentId, current, change(current), now());
      await saveCheckpoint(client, saved, checkpoint);
      return saved;
    });
  }
  return {
    list(userId: string, departmentId: string) {
      return listOwnedFocuses(db, userId, departmentId);
    },
    async get(
      userId: string,
      departmentId: string,
      id: string,
    ): Promise<PositionFocus> {
      return readOwnedFocus(db, userId, departmentId, id);
    },
    async create(
      userId: string,
      departmentId: string,
      input: FocusDraft | { requestId: string; timeZone: string },
      checkpoint?: CoachCheckpoint,
      datesEnabled = false,
    ): Promise<PositionFocus> {
      return membershipWrite(db, async (client) => {
        if ((await membership(client, userId))?.id !== departmentId)
          throw new AccessError(
            403,
            "Active department membership is required.",
          );
        const id = "requestId" in input ? draftRequestUuid(userId, departmentId, input.requestId) : randomUUID();
        let draft: FocusDraft;
        if ("requestId" in input) {
          const prior = await client.query(
            `SELECT ${columns} FROM position_focuses WHERE id=$1 AND user_id=$2 AND department_id=$3`,
            [id, userId, departmentId],
          );
          if (prior.rowCount) return prior.rows[0] as PositionFocus;

          const { rows: [member] } = await client.query<{ name: string; number: number }>(
            `SELECT name, (SELECT count(*) + 1 FROM position_focuses
               WHERE user_id=users.id AND department_id=$2)::int AS number FROM users WHERE id=$1`,
            [userId, departmentId],
          );
          const today = localCalendarDay(now(), input.timeZone);
          const year = today.slice(0, 4);
          const firstHalf = today.slice(5, 7) <= "06";
          const suffix = " · Focus " + member!.number;
          draft = {
            title: member!.name.trim().slice(0, 200 - suffix.length) + suffix,
            start: year + (firstHalf ? "-01-01" : "-07-01"),
            end: year + (firstHalf ? "-06-30" : "-12-31"),
            sections: [],
          };
        } else {
          draft = input;
        }
        const saved = await insertOwnedDraft(client, userId, departmentId, id, draft, datesEnabled, now());
        await saveCheckpoint(client, saved, checkpoint);
        return saved;
      });
    },
    async confirm(
      actorId: string,
      memberId: string,
      id: string,
      version: number,
      onConfirmed?: () => void,
    ): Promise<PositionFocus> {
      const saved: PositionFocus = await membershipWrite(db, async (client) => {
        const department = await membership(client, actorId);
        if (department?.role !== "career-lead")
          throw new AccessError(
            403,
            "Only the career lead can confirm a focus.",
          );
        const target = await client.query(
          `SELECT ${columns} FROM position_focuses
           WHERE id::text=$1 AND user_id::text=$2 AND department_id=$3
             AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=position_focuses.user_id
               AND m.department_id=$3 AND m.deleted_at IS NULL)
           FOR UPDATE`,
          [id, memberId, department.id],
        );
        if (!target.rowCount)
          throw new AccessError(404, "Member or position focus unavailable.");
        const focus = target.rows[0] as PositionFocus;
        if (focus.version !== version)
          throw new AccessError(
            409,
            "This focus changed. Close this dialog and reopen the focus before confirming.",
          );
        if (focus.status === "confirmed") return focus;
        const latestRequest = (
          await client.query(
            "SELECT version FROM focus_review_requests WHERE focus_id::text=$1 ORDER BY version DESC LIMIT 1",
            [id],
          )
        ).rows[0];
        if (!latestRequest || latestRequest.version !== focus.version)
          throw new AccessError(
            409,
            "Send the latest saved version for review before confirming.",
          );
        validateFocus({
          title: focus.title,
          start: focus.start,
          end: focus.end,
          sections: focus.sections,
        }, "stored");
        if (
          !focus.sections.some(
            (section) => section.kind === "normal" && section.goals.length > 0,
          )
        )
          throw new AccessError(
            400,
            "Add a Contribution objective with at least one SMART goal before confirming.",
          );
        const result = await client.query(
          `UPDATE position_focuses SET status='confirmed',confirmed_at=now(),confirmed_by=$2,
           version=version+1,updated_at=now() WHERE id::text=$1 RETURNING ${columns}`,
          [id, actorId],
        );
        await client.query(
          "DELETE FROM coach_checkpoints WHERE focus_id::text=$1",
          [id],
        );
        return result.rows[0];
      });
      if (saved.version !== version) onConfirmed?.();
      return saved;
    },
    update(userId: string, departmentId: string, id: string, draft: FocusDraft, version: number, checkpoint?: CoachCheckpoint, datesEnabled = false) {
      return revise(userId, departmentId, id, version, current => resolveDraftDates(draft, current, datesEnabled, now()), checkpoint);
    },
    writeGoal(userId: string, departmentId: string, id: string, version: number, command: GoalCommand) {
      return revise(userId, departmentId, id, version, current => applyGoalCommand(current, command, now()));
    },
  };
}

export function validateFocus(
  value: unknown,
  mode: "create" | "update" | "coach-update" | "stored" = "create",
): FocusDraft & { version?: number } {
  const fail = (): never => {
    throw new AccessError(
      400,
      "Enter a title, valid date range, and non-empty objectives and goals.",
    );
  };
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  const data = value as Record<string, unknown>;
  if (
    Object.keys(data).some(
      (k) =>
        ![
          "title",
          "start",
          "end",
          "sections",
          ...(mode === "update" ? ["version"] : []),
          ...(mode !== "stored" ? ["goalDateChanges", "timeZone"] : []),
          ...(mode === "update" || mode === "coach-update" ? ["targetMoves"] : []),
        ].includes(k),
    )
  )
    return fail();
  // A blank title is the one mistake a member can easily make in the dialog, so name it.
  if (mode !== "stored" && typeof data.title === "string" && !data.title.trim())
    throw new AccessError(400, blankTitleMessage);
  const text = (v: unknown, max: number): v is string =>
    typeof v === "string" && !!v.trim() && v.length <= max;
  if (
    !text(data.title, 200) ||
    !calendarDate(data.start) ||
    !calendarDate(data.end) ||
    data.start > data.end ||
    !Array.isArray(data.sections) ||
    data.sections.length > 100 ||
    (data.goalDateChanges !== undefined && !validGoalDateChanges(data.goalDateChanges)) ||
    (data.timeZone !== undefined && typeof data.timeZone !== "string") ||
    (data.targetMoves !== undefined && !validTargetMoves(data.targetMoves))
  )
    return fail();
  for (const section of data.sections) {
    if (
      !section ||
      typeof section !== "object" ||
      Object.keys(section).some(
        (k) => !["kind", "objective", "goals", "alignment"].includes(k) &&
          !(mode !== "create" && k === "goalTargetDates"),
      ) ||
      !["normal", "personal-development", "leadership"].includes(
        section.kind,
      ) ||
      !text(section.objective, 10000) ||
      !Array.isArray(section.goals) ||
      section.goals.length > 100 ||
      !section.goals.every((g: unknown) => text(g, maxGoalWordingLength)) ||
      (section.goalTargetDates !== undefined &&
        !validTargetDates(section.goalTargetDates, section.goals.length))
    )
      return fail();
    if (section.alignment !== undefined) {
      const alignment = section.alignment;
      if (
        !alignment ||
        typeof alignment !== "object" ||
        Array.isArray(alignment) ||
        Object.keys(alignment).some(
          (k) => !["initiatives", "other"].includes(k),
        ) ||
        typeof alignment.other !== "boolean" ||
        !Array.isArray(alignment.initiatives) ||
        alignment.initiatives.length > 100 ||
        (alignment.other && alignment.initiatives.length)
      )
        return fail();
      const ids = new Set<string>();
      for (const item of alignment.initiatives) {
        if (
          !item ||
          typeof item !== "object" ||
          Array.isArray(item) ||
          Object.keys(item).some(
            (k) => !["id", "name", "appearance"].includes(k),
          ) ||
          typeof item.id !== "string" ||
          !/^[a-f0-9-]{36}$/.test(item.id) ||
          (item.name !== undefined && !text(item.name, 120)) ||
          ids.has(item.id)
        )
          return fail();
        ids.add(item.id);
        if (item.appearance !== undefined) {
          try {
            validateInitiativeAppearance(item.appearance);
          } catch {
            return fail();
          }
        }
      }
    }
  }
  if (
    mode === "update" &&
    !validFocusVersion(data.version)
  )
    return fail();
  // Legacy clients may send snapshots; only validated member intent crosses
  // the write interface. Supplied identity is never a source of saved history.
  const draft = data as unknown as FocusDraft & { version?: number };
  return {
    ...draft,
    title: draft.title.trim(),
    sections: draft.sections.map((section) => ({
      ...section,
      ...(section.alignment
        ? {
            alignment: {
              other: section.alignment.other,
              initiatives: section.alignment.initiatives.map(({ id }) => ({
                id,
              })),
            },
          }
        : {}),
    })),
  };
}

// Private to focus writes: configuration and previous history are read under the
// same membership-write lock as persistence. Confirmation never refreshes snapshots.
async function resolveAlignment(
  client: PoolClient,
  actorId: string,
  sections: FocusDraftSection[],
  previous: FocusSection[] = [],
): Promise<FocusSection[]> {
  const direction = await readDirection(client, actorId);
  const retained = new Map<
    string,
    NonNullable<FocusSection["alignment"]>["initiatives"]
  >();
  // Preserve whole-focus use counts and traversal order, not objective identity.
  for (const section of previous)
    for (const item of section.alignment?.initiatives ?? []) {
      const snapshots = retained.get(item.id) ?? [];
      snapshots.push(item);
      retained.set(item.id, snapshots);
    }
  return sections.map((section) => {
    if (!section.alignment) return { ...section, alignment: undefined };
    return {
      ...section,
      alignment: {
        other: section.alignment.other,
        initiatives: section.alignment.initiatives.map((choice) => {
          const initiative = direction.initiatives.find(
            (item) => item.id === choice.id,
          );
          const retainedSnapshots = retained.get(choice.id);
          if (
            !initiative ||
            (initiative.archived && !retainedSnapshots?.length)
          )
            throw new AccessError(
              400,
              "An initiative is no longer available. Reopen the objective and choose an active initiative or Other.",
            );
          if (initiative.archived) return retainedSnapshots!.shift()!;
          return {
            id: initiative.id,
            name: initiative.name,
            ...(initiative.appearance
              ? { appearance: initiative.appearance }
              : {}),
          };
        }),
      },
    };
  });
}

async function saveCheckpoint(
  client: PoolClient,
  focus: PositionFocus,
  checkpoint?: CoachCheckpoint,
) {
  if (checkpoint) {
    // The caller holds the focus write lock. A legacy checkpoint without a
    // revision can be replaced once; token-bearing progress requires its token.
    const previous = (
      await client.query(
        "SELECT document FROM coach_checkpoints WHERE focus_id=$1",
        [focus.id],
      )
    ).rows[0]?.document as CoachCheckpoint | undefined;
    if ((previous?.revision ?? 0) !== (checkpoint.revision ?? 0))
      throw new AccessError(
        409,
        "Coaching progress changed in another window. Reopen the saved progress before replacing it.",
      );
    await client.query(
      `INSERT INTO coach_checkpoints(focus_id,document) VALUES($1,$2)
    ON CONFLICT(focus_id) DO UPDATE SET document=excluded.document`,
      [
        focus.id,
        JSON.stringify({ ...checkpoint, sourceVersion: focus.version, revision: randomUUID() }),
      ],
    );
  }
  // Manual edits retain private progress at its original sourceVersion.
  // Resumption must reconcile it explicitly; confirmation still removes it.
}
