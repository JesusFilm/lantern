import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { membershipWrite } from "../../server/membership.js";
import { memberCalendarDay } from "../../server/slack-preferences.js";
import { teamCalendarDay } from "../../shared/team-points.js";
import { syntheticMission } from "../../server/synthetic-direction.js";
import { initiativeDefaults } from "../../server/local-initiatives.js";
import type { StrategicInitiative } from "../../shared/direction.js";

const qaDepartmentId = "e2a42cf2-e1ba-4e71-992d-61c080d1e8d0";

type QaReset = { participants: string[]; now?: () => Date } & (
  | { action?: "restore"; lead?: string }
  | { action: "clear-judy-recent-goals" | "clear-judy-focuses"; judy: string; lead?: never }
);

/** Only the stage secrets select accounts. Dispatch inputs can never supply a target. */
export function qaStageOptions(env: NodeJS.ProcessEnv): QaReset {
  function email(value: string | undefined) {
    if (!value || !/^[^\s@]+@[^\s@]+$/.test(value)) throw new Error("Missing or invalid QA participant.");
    return value.toLowerCase();
  }
  const leads = { SharonQA: email(env.QA_SHARON), SushmaQA: email(env.QA_SUSHMA), EstherQA: email(env.QA_ESTHER) };
  const judy = email(env.QA_JUDY);
  const participants = [...Object.values(leads), judy];
  if (new Set(participants).size !== participants.length) throw new Error("Duplicate QA participant.");
  const action = env.QA_ACTION;
  if (action === "clear-judy-recent-goals" || action === "clear-judy-focuses") {
    if (env.QA_LEAD !== "keep") throw new Error("Judy-only actions require keep.");
    return { action, participants, judy };
  }
  if (action !== "restore") throw new Error("Unknown QA action.");
  if (env.QA_LEAD === "keep") return { action, participants };
  if (!env.QA_LEAD || !Object.hasOwn(leads, env.QA_LEAD)) throw new Error("Invalid QA lead.");
  return { action, participants, lead: leads[env.QA_LEAD as keyof typeof leads] };
}

export class QaWeekMismatch extends Error {
  constructor() {
    super("The member and Auckland calendars are in different weeks. No goals changed. Retry once both have reached Monday.");
  }
}

async function clearRecentGoals(client: PoolClient, userId: string, now: Date) {
  const day = await memberCalendarDay(client, userId, now);
  // The deployed slack-updates flag selects the saved timezone or Auckland.
  // This job has no access to that flag. Only write when both windows agree.
  const { rows } = await client.query<{ same_week: boolean }>(
    "SELECT date_trunc('week',$1::date) = date_trunc('week',$2::date) AS same_week",
    [day, teamCalendarDay(now)],
  );
  if (!rows[0]?.same_week) throw new QaWeekMismatch();
  // As in weeklyStore.hasRecentGoals, only the latest plan in each week counts.
  // Append a revision so updates, drafts and assessments keep their original snapshots.
  await client.query(`WITH latest AS (
    SELECT DISTINCT ON (week_start) week_start, version, goals FROM weekly_plans
    WHERE user_id=$1 AND department_id=$2
      AND week_start BETWEEN date_trunc('week',$3::date)::date-21 AND $3::date
    ORDER BY week_start DESC, version DESC
  )
  INSERT INTO weekly_plans (user_id, department_id, week_start, version, goals)
  SELECT $1, $2, week_start, version+1, '[]'::jsonb FROM latest WHERE jsonb_array_length(goals)>0`,
  [userId, qaDepartmentId, day]);
}

/** Reset a QA-only department inside a transaction. Participants are matched by
 * exact approved email; ambiguous, unapproved and foreign memberships fail closed. */
export async function resetQaDepartment(db: Pool, options: QaReset) {
  const names = options.participants.map((name) => name.trim());
  if (names.length < 2 || names.some((name) => !name) || new Set(names.map((name) => name.toLowerCase())).size !== names.length)
    throw new Error("At least two distinct participant names are required.");
  return membershipWrite(db, async client => {
    const users = (await client.query(
      "SELECT u.id,u.suspended_at,lower(btrim(u.email)) AS email,EXISTS(SELECT 1 FROM approved_emails a WHERE a.email=lower(btrim(u.email))) AS approved FROM users u WHERE lower(btrim(u.email))=ANY($1::text[]) FOR UPDATE OF u",
      [names.map((name) => name.toLowerCase())],
    )).rows as { id: string; suspended_at: Date | null; email: string; approved: boolean }[];
    if (users.some((u) => !u.approved)) throw new Error("A registered QA participant is not approved.");
    for (const name of names) if (users.filter((u) => u.email === name.toLowerCase()).length > 1)
      throw new Error("A participant name is ambiguous.");
    if (users.length < 2) throw new Error("At least two approved QA participants must register before provisioning.");
    const departments = (await client.query("SELECT id,name,deleted_at FROM departments WHERE name=$1 OR id=$2 FOR UPDATE", ["Lantern QA", qaDepartmentId])).rows as { id: string; name: string; deleted_at: Date | null }[];
    if (departments.length > 1 || departments.some((row) => row.id !== qaDepartmentId || row.name !== "Lantern QA" || row.deleted_at))
      throw new Error("QA department ownership conflicts with an unrelated department.");
    const id = qaDepartmentId;
    const judyOnly = options.action !== undefined && options.action !== "restore";
    if (!departments.length) {
      if (judyOnly) throw new Error("Restore the QA department before clearing a member.");
      await client.query("INSERT INTO departments(id,name) VALUES($1,$2)", [id, "Lantern QA"]);
    }
    const memberships = (await client.query("SELECT user_id,department_id,role,deleted_at FROM memberships WHERE user_id=ANY($1::uuid[]) OR department_id=$2 FOR UPDATE", [users.map((u) => u.id), id])).rows;
    if (memberships.some((row) => row.deleted_at || !users.some((u) => u.id === row.user_id) || (row.department_id !== id && row.role !== "member")))
      throw new Error("A participant or QA department has an unexpected membership.");
    const result = { registered: users.length, missing: names.length - users.length };
    const participantIds = users.map(user => user.id);
    if (judyOnly) {
      if (!("judy" in options)) throw new Error("Missing QA member.");
      const judyEmail = options.judy.trim().toLowerCase();
      const judy = users.find(user => user.email === judyEmail);
      if (!judy || judy.suspended_at || !memberships.some(row =>
        row.user_id === judy.id && row.department_id === id && row.role === "member"))
        throw new Error("Judy must be an active QA member.");
      if (options.action === "clear-judy-recent-goals")
        await clearRecentGoals(client, judy.id, options.now?.() ?? new Date());
      else if (options.action === "clear-judy-focuses")
        await clearFocuses(client, participantIds, [judy.id]);
      else throw new Error("Unknown QA action.");
      return result;
    }
    const current = memberships.find((row) => row.role === "career-lead");
    const lead = options.lead ? users.find((u) => u.email === options.lead!.trim().toLowerCase()) : users.find((u) => u.id === current?.user_id);
    if (!lead) throw new Error("Select a registered QA career lead.");
    await clearFocuses(client, participantIds, participantIds);
    const previous = await client.query("SELECT initiatives FROM department_direction WHERE department_id=$1 FOR UPDATE", [id]);
    const existing: StrategicInitiative[] = previous.rows[0]?.initiatives ?? [];
    const initiatives = initiativeDefaults.map((preset) => {
      const matches = existing.filter((item) => item.name.trim().toLowerCase() === preset.name.toLowerCase());
      return { ...preset, id: (matches.find((item) => !item.archived) ?? matches[0])?.id ?? randomUUID(), archived: false };
    });
    const extraInitiatives = existing.filter((item) => !initiatives.some((preset) => item.id === preset.id));
    if (initiatives.length + extraInitiatives.length > 100) throw new Error("QA initiative defaults exceed the department limit.");
    await client.query(`INSERT INTO department_direction(department_id,mission,initiatives) VALUES($1,$2,$3)
      ON CONFLICT(department_id) DO UPDATE SET mission=EXCLUDED.mission,initiatives=EXCLUDED.initiatives,version=department_direction.version+1`,
      [id, syntheticMission, JSON.stringify([...initiatives, ...extraInitiatives])]);
    await client.query("UPDATE memberships SET role='member' WHERE department_id=$1 AND role='career-lead'", [id]);
    for (const user of users)
      await client.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET department_id=EXCLUDED.department_id,role=EXCLUDED.role", [user.id, id, user.id === lead.id ? "career-lead" : "member"]);
    const year = (options.now?.() ?? new Date()).getUTCFullYear();
    const start = `${year}-01-01`, end = `${year + 1}-12-31`;
    for (const user of users) {
      const sections = [{ kind: "normal", objective: "Improve the team's release process.", goals: [`By 30 November ${year + 1}, review three release failures.`] }];
      for (const state of user.id === lead.id ? ["draft"] : ["draft", "review", "confirmed"]) {
        const focusId = randomUUID(), requestId = randomUUID();
        const title = state === "draft" ? "Draft example" : state === "review" ? "Ready for review" : "Agreed example";
        await client.query("INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections) VALUES($1,$2,$3,$4,$5,$6,$7)", [focusId,user.id,id,title,start,end,JSON.stringify(sections)]);
        if (state !== "draft") {
          const snapshot = { id: focusId, title, start, end, sections, version: 1, updatedAt: new Date().toISOString(), status: "draft", confirmedAt: null, confirmedBy: null };
          await client.query("INSERT INTO focus_review_requests(id,focus_id,version,document) VALUES($1,$2,1,$3)", [requestId,focusId,JSON.stringify(snapshot)]);
          await client.query("INSERT INTO focus_review_notes(id,request_id,author_id,body) VALUES($1,$2,$3,$4)", [randomUUID(),requestId,lead.id,"This is a useful starting point. Let's discuss the measures together."]);
          if (state === "confirmed") await client.query("UPDATE position_focuses SET status='confirmed',confirmed_by=$2,confirmed_at=now(),version=2 WHERE id=$1", [focusId,lead.id]);
        }
      }
    }
    return result;
  });
}

async function clearFocuses(client: PoolClient, participantIds: string[], ownerIds: string[]) {
  // Lock the roots before checking cascading references. Delete only the exact
  // roots checked here, even if another writer adds a focus during the reset.
  const { rows } = await client.query<{ id: string; user_id: string; department_id: string; confirmed_by: string | null }>(
    `SELECT id,user_id,department_id,confirmed_by FROM position_focuses
     WHERE department_id=$1 OR user_id=ANY($2::uuid[]) FOR UPDATE`, [qaDepartmentId, participantIds]);
  if (rows.some(row => row.department_id !== qaDepartmentId || !participantIds.includes(row.user_id)))
    throw new Error("Unexpected focus ownership prevents QA reset.");
  const selected = rows.filter(row => ownerIds.includes(row.user_id));
  if (selected.some(row => row.confirmed_by && !participantIds.includes(row.confirmed_by)))
    throw new Error("Unexpected confirmer prevents QA reset.");
  const focusIds = selected.map(row => row.id);
  if (!focusIds.length) return;
  const foreignDraft = await client.query(`SELECT k.focus_id FROM draft_creation_keys k JOIN position_focuses f ON f.id=k.focus_id
    WHERE k.focus_id=ANY($1::uuid[]) AND (k.account_id<>f.user_id OR k.department_id<>f.department_id)`, [focusIds]);
  if (foreignDraft.rowCount) throw new Error("Unexpected draft owner prevents QA reset.");
  // A focus lock stops new requests, but not notes on existing requests.
  // Lock each cascading parent before validating its children.
  await client.query("SELECT r.id FROM focus_review_requests r WHERE r.focus_id=ANY($1::uuid[]) FOR UPDATE OF r", [focusIds]);
  const foreignRequestReads = await client.query(`SELECT x.user_id FROM focus_request_reads x JOIN focus_review_requests r ON r.id=x.request_id WHERE r.focus_id=ANY($1::uuid[]) AND NOT (x.user_id=ANY($2::uuid[])) FOR UPDATE OF x`, [focusIds, participantIds]);
  if (foreignRequestReads.rowCount) throw new Error("Unexpected request reader prevents QA reset.");
  const foreignNotes = await client.query(`SELECT n.id FROM focus_review_notes n JOIN focus_review_requests r ON r.id=n.request_id WHERE r.focus_id=ANY($1::uuid[]) AND NOT (n.author_id=ANY($2::uuid[])) FOR UPDATE OF n`, [focusIds, participantIds]);
  if (foreignNotes.rowCount) throw new Error("Unexpected note author prevents QA reset.");
  await client.query("SELECT n.id FROM focus_review_notes n JOIN focus_review_requests r ON r.id=n.request_id WHERE r.focus_id=ANY($1::uuid[]) FOR UPDATE OF n", [focusIds]);
  const foreignReads = await client.query(`SELECT x.user_id FROM focus_note_reads x JOIN focus_review_notes n ON n.id=x.note_id JOIN focus_review_requests r ON r.id=n.request_id WHERE r.focus_id=ANY($1::uuid[]) AND NOT (x.user_id=ANY($2::uuid[])) FOR UPDATE OF x`, [focusIds, participantIds]);
  if (foreignReads.rowCount) throw new Error("Unexpected note reader prevents QA reset.");
  const foreignProgress = await client.query(`SELECT n.id FROM focus_progress_notes n JOIN position_focuses f ON f.id=n.focus_id WHERE f.id=ANY($1::uuid[]) AND (n.author_id<>f.user_id OR NOT (n.author_id=ANY($2::uuid[]))) FOR UPDATE OF n`, [focusIds, participantIds]);
  if (foreignProgress.rowCount) throw new Error("Unexpected progress author prevents QA reset.");
  await client.query("DELETE FROM position_focuses WHERE department_id=$1 AND user_id=ANY($2::uuid[]) AND id=ANY($3::uuid[])",
    [qaDepartmentId, ownerIds, focusIds]);
}
