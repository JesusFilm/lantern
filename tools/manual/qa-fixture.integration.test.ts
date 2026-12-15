import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { coachingFixture } from "../../server/coach-test-support.js";
import { resolveFeatureConfig } from "../../server/features.js";
import { hash } from "../../server/access.js";
import { resetQaDepartment } from "./qa-fixture.js";

test("QA reset persists the mission and initiatives without changing another department", async () => {
  const f = await coachingFixture();
  try {
    const ids = [randomUUID(), randomUUID()];
    for (const [i, id] of ids.entries()) {
      const email = `directionqa${i}@example.test`;
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,'QA')", [id, `directionqa-${i}`, email]);
      await f.admin.query("INSERT INTO approved_emails VALUES($1)", [email]);
    }
    const otherBefore = await (await f.request("lead", "/api/department/direction")).json();
    const options = { participants: ["directionqa0@example.test", "directionqa1@example.test", "directionqa2@example.test"], lead: "directionqa0@example.test" };
    await resetQaDepartment(f.migration, options);
    await f.admin.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')", [hash("direction-qa"), ids[0]]);
    const read = async () => {
      const response = await fetch(f.origin + "/api/department/direction", { headers: { Cookie: "lantern-session=direction-qa" } });
      assert.equal(response.status, 200);
      return response.json() as Promise<{ mission: string; initiatives: { id: string; name: string; description: string; appearance: { icon: string }; archived: boolean }[]; version: number }>;
    };
    const initial = await read();
    assert.equal(initial.mission, "We partner with the Body of Christ through heart language media, so everyone, everywhere can encounter Jesus.");
    assert.deepEqual(initial.initiatives.map(({ name, appearance, archived }) => [name, appearance.icon, archived]), [
      ["Love What We Build", "heart", false], ["Rethink How We Build", "lightbulb", false],
      ["Role Clarity And Growth", "sprout", false], ["Team Connectedness", "users", false],
    ]);
    assert.ok(initial.initiatives.every((item) => item.id && item.description));
    const extraId = randomUUID();
    await f.admin.query(`UPDATE department_direction SET initiatives=initiatives || $2::jsonb
      WHERE department_id=(SELECT department_id FROM memberships WHERE user_id=$1)`,
      [ids[0], JSON.stringify([{ id: extraId, name: "QA additional initiative", archived: true }])]);
    await resetQaDepartment(f.migration, options);
    const again = await read();
    assert.equal(again.mission, initial.mission);
    assert.deepEqual(again.initiatives.slice(0, 4), initial.initiatives);
    assert.equal(again.initiatives[4]?.id, extraId);
    assert.deepEqual(await (await f.request("lead", "/api/department/direction")).json(), otherBefore);
  } finally { await f.close(); }
});

test("QA reset leaves active CI acceptance accounts and sessions untouched", async () => {
  // @ts-expect-error The release fixture is a JavaScript module.
  const { withAcceptanceFixture } = await import("../release/acceptance-fixture.mjs");
  const f = await coachingFixture();
  try {
    for (let i = 0; i < 2; i++) {
      const id = randomUUID(), email = `acceptqa${i}@example.test`;
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,$4)", [id, "acceptqa-"+i,email,"QA "+i]);
      await f.admin.query("INSERT INTO approved_emails VALUES($1)", [email]);
    }
    await withAcceptanceFixture(f.migration, async (fixture: { actors: Record<string, { userId: string }> }) => {
      const ids = Object.values(fixture.actors).map((actor) => actor.userId);
      const before = await f.admin.query("SELECT count(*)::int n FROM sessions WHERE user_id=ANY($1::uuid[])", [ids]);
      await resetQaDepartment(f.admin, { participants: ["acceptqa0@example.test","acceptqa1@example.test","acceptqa2@example.test"], lead: "acceptqa0@example.test" });
      const after = await f.admin.query("SELECT count(*)::int n FROM sessions WHERE user_id=ANY($1::uuid[])", [ids]);
      assert.equal(before.rows[0].n, 4);
      assert.equal(after.rows[0].n, 4);
      assert.equal((await f.admin.query("SELECT count(*)::int n FROM memberships WHERE user_id=ANY($1::uuid[])", [ids])).rows[0].n, 4);
    });
  } finally { await f.close(); }
});


test("refuses a registered QA account whose approval has been revoked", async () => {
  const f = await coachingFixture();
  try {
    for (let i = 0; i < 3; i++) {
      const id = randomUUID(), email = `revoked${i}@example.test`;
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,$4)", [id, "revoked-"+i,email,"QA "+i]);
      if (i < 2) await f.admin.query("INSERT INTO approved_emails VALUES($1)", [email]);
    }
    await assert.rejects(resetQaDepartment(f.admin, { participants: ["revoked0@example.test","revoked1@example.test","revoked2@example.test"], lead: "revoked0@example.test" }), /not approved/i);
  } finally { await f.close(); }
});


test("refuses to adopt an unrelated department that happens to have the QA name", async () => {
  const f = await coachingFixture();
  try {
    for (const i of [0, 1]) {
      const id = randomUUID();
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,$4)", [id, "independent-" + i, `independent${i}@example.test`, `QA Person ${i}`]);
      await f.admin.query("INSERT INTO approved_emails VALUES($1)", [`independent${i}@example.test`]);
    }
    await f.admin.query("INSERT INTO departments(id,name) VALUES($1,'Lantern QA')", [randomUUID()]);
    await assert.rejects(resetQaDepartment(f.admin, { participants: ["independent0@example.test", "independent1@example.test", "independent2@example.test"], lead: "independent0@example.test" }), /ownership|unrelated/i);
    assert.equal((await f.admin.query("SELECT count(*)::int AS n FROM departments WHERE name='Lantern QA'")).rows[0].n, 1);
  } finally { await f.close(); }
});


test("enrolls a fourth registered QA participant as a member alongside the selected lead", async () => {
  const f = await coachingFixture();
  try {
    const participants = [0, 1, 2, 3].map((i) => `fourqa${i}@example.test`);
    for (const [i, email] of participants.entries()) {
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,$4)", [randomUUID(), `fourqa-${i}`, email, `Four QA ${i}`]);
      await f.admin.query("INSERT INTO approved_emails VALUES($1)", [email]);
    }
    const result = await resetQaDepartment(f.admin, { participants, lead: participants[0] });
    assert.deepEqual(result, { registered: 4, missing: 0 });
    const members = await f.admin.query(`SELECT u.name,m.role,d.name AS department FROM memberships m JOIN users u ON u.id=m.user_id
      JOIN departments d ON d.id=m.department_id WHERE lower(u.email)=ANY($1::text[]) ORDER BY u.name`, [participants]);
    assert.deepEqual(members.rows, [
      { name: "Four QA 0", role: "career-lead", department: "Lantern QA" },
      { name: "Four QA 1", role: "member", department: "Lantern QA" },
      { name: "Four QA 2", role: "member", department: "Lantern QA" },
      { name: "Four QA 3", role: "member", department: "Lantern QA" },
    ]);
  } finally { await f.close(); }
});

test("provision two registered QA participants and preserve unrelated acceptance data", async () => {
  const f = await coachingFixture();
  try {
    const ids = [randomUUID(), randomUUID()];
    for (const [i, id] of ids.entries()) {
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,$4)", [id, "qa-test-" + i, `qa${i}@example.test`, `QA Person ${i}`]);
      await f.admin.query("INSERT INTO approved_emails VALUES($1)", [`qa${i}@example.test`]);
      if (i === 1) await f.admin.query("INSERT INTO memberships(user_id,department_id,role) SELECT $1,department_id,'member' FROM memberships WHERE user_id=$2", [id, f.ids.member]);
    }
    await resetQaDepartment(f.admin, { participants: ["qa0@example.test", "qa1@example.test", "qa2@example.test"], lead: "qa0@example.test" });
    const members = await f.admin.query("SELECT u.name,m.role,d.name AS department FROM memberships m JOIN users u ON u.id=m.user_id JOIN departments d ON d.id=m.department_id WHERE u.id=ANY($1::uuid[]) ORDER BY u.name", [ids]);
    assert.deepEqual(members.rows, [
      { name: "QA Person 0", role: "career-lead", department: "Lantern QA" },
      { name: "QA Person 1", role: "member", department: "Lantern QA" },
    ]);
    assert.equal((await f.admin.query("SELECT count(*)::int AS n FROM memberships WHERE user_id=ANY($1::uuid[])", [Object.values(f.ids)])).rows[0].n, 4);
    assert.ok((await f.admin.query("SELECT count(*)::int AS n FROM position_focuses WHERE user_id=ANY($1::uuid[])", [ids])).rows[0].n > 0);
    const seeded = await f.admin.query("SELECT status FROM position_focuses WHERE user_id=ANY($1::uuid[]) ORDER BY status", [ids]);
    assert.deepEqual(seeded.rows.map((r) => r.status), ["confirmed", "draft", "draft", "draft"]);
    assert.ok((await f.admin.query("SELECT count(*)::int n FROM focus_review_notes")).rows[0].n > 0);
    await f.admin.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')", [hash("qa-lead"), ids[0]]);
    const underReview = (await f.admin.query("SELECT id FROM position_focuses WHERE user_id=$1 AND title='Ready for review'", [ids[1]])).rows[0].id;
    const response = await fetch(f.origin + "/api/coach/focuses/" + underReview, { headers: { Cookie: "lantern-session=qa-lead" } });
    assert.equal(response.status, 200);
    const record = await response.json() as { requests: unknown[]; notes: { body: string }[] };
    assert.equal(record.requests.length, 1);
    assert.match(record.notes[0]!.body, /discuss/);
    const original = await f.admin.query("SELECT id FROM position_focuses WHERE user_id=ANY($1::uuid[])", [ids]);
    await resetQaDepartment(f.admin, { participants: ["qa0@example.test", "qa1@example.test", "qa2@example.test"], lead: "qa1@example.test" });
    const changed = await f.admin.query("SELECT u.name,m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE u.id=ANY($1::uuid[]) ORDER BY u.name", [ids]);
    assert.deepEqual(changed.rows, [{ name: "QA Person 0", role: "member" }, { name: "QA Person 1", role: "career-lead" }]);
    assert.equal((await f.admin.query("SELECT count(*)::int AS n FROM position_focuses WHERE id=ANY($1::uuid[])", [original.rows.map((row) => row.id)])).rows[0].n, 0);
    await resetQaDepartment(f.admin, { participants: ["qa0@example.test", "qa1@example.test", "qa2@example.test"] });
    assert.equal((await f.admin.query("SELECT role FROM memberships WHERE user_id=$1", [ids[1]])).rows[0].role, "career-lead");
    const third = randomUUID();
    await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,'qa-test-2','qa2@example.test','QA Person 2')", [third]);
    await f.admin.query("INSERT INTO approved_emails VALUES('qa2@example.test')");
    await resetQaDepartment(f.admin, { participants: ["qa0@example.test", "qa1@example.test", "qa2@example.test"] });
    assert.equal((await f.admin.query("SELECT role FROM memberships WHERE user_id=$1", [third])).rows[0].role, "member");
    const request = (await f.admin.query("SELECT id FROM focus_review_requests LIMIT 1")).rows[0].id;
    await f.admin.query("INSERT INTO focus_review_notes(id,request_id,author_id,body) VALUES($1,$2,$3,'foreign')", [randomUUID(), request, f.ids.outsider]);
    await assert.rejects(resetQaDepartment(f.admin, { participants: ["qa0@example.test", "qa1@example.test", "qa2@example.test"] }), /unexpected note author/i);
    assert.equal((await f.admin.query("SELECT count(*)::int n FROM focus_review_notes WHERE author_id=$1", [f.ids.outsider])).rows[0].n, 1);
    await f.admin.query("DELETE FROM focus_review_notes WHERE author_id=$1", [f.ids.outsider]);
    const focus = (await f.admin.query("SELECT id FROM position_focuses WHERE department_id=(SELECT department_id FROM memberships WHERE user_id=$1) AND status='confirmed' LIMIT 1", [ids[0]])).rows[0].id;
    await f.admin.query("INSERT INTO focus_progress_notes(id,focus_id,section_index,author_id,body) VALUES($1,$2,0,$3,'foreign progress')", [randomUUID(), focus, f.ids.outsider]);
    await assert.rejects(resetQaDepartment(f.admin, { participants: ["qa0@example.test", "qa1@example.test", "qa2@example.test"] }), /unexpected progress author/i);
    assert.equal((await f.admin.query("SELECT count(*)::int n FROM focus_progress_notes WHERE author_id=$1", [f.ids.outsider])).rows[0].n, 1);
    await f.admin.query("DELETE FROM focus_progress_notes WHERE author_id=$1", [f.ids.outsider]);
    await f.admin.query("UPDATE position_focuses SET confirmed_by=$2 WHERE id=$1", [focus, f.ids.outsider]);
    await assert.rejects(resetQaDepartment(f.admin, { participants: ["qa0@example.test", "qa1@example.test", "qa2@example.test"] }), /unexpected confirm/i);
  } finally { await f.close(); }
});


for (const reference of ["note", "read receipt", "request read receipt"] as const) test(`reset preserves an outside ${reference} committed concurrently with its ownership checks`, async () => {
  const f = await coachingFixture();
  const writer = await f.migration.connect();
  let resetting: Promise<unknown> | undefined;
  try {
    for (const i of [0, 1]) {
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,'QA')", [randomUUID(), "race-" + i, `race${i}@example.test`]);
      await f.admin.query("INSERT INTO approved_emails VALUES($1)", [`race${i}@example.test`]);
    }
    const options = { participants: ["race0@example.test", "race1@example.test", "race2@example.test"], lead: "race0@example.test" };
    await resetQaDepartment(f.migration, options);
    const request = (await f.admin.query("SELECT r.id,r.focus_id FROM focus_review_requests r JOIN position_focuses f ON f.id=r.focus_id WHERE f.title='Ready for review'")).rows[0];
    const noteId = randomUUID();
    await writer.query("BEGIN");
    const pid = (await writer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const existingNote = (await f.admin.query("SELECT id FROM focus_review_notes WHERE request_id=$1", [request.id])).rows[0].id;
    if (reference === "note")
      await writer.query("INSERT INTO focus_review_notes(id,request_id,author_id,body) VALUES($1,$2,$3,'Outside note')", [noteId, request.id, f.ids.outsider]);
    else if (reference === "request read receipt")
      await writer.query("INSERT INTO focus_request_reads(request_id,user_id) VALUES($1,$2)", [request.id, f.ids.outsider]);
    else
      await writer.query("INSERT INTO focus_note_reads(note_id,user_id) VALUES($1,$2)", [existingNote, f.ids.outsider]);
    // The writer bypasses the application's cooperative advisory lock. Wait for
    // the reset's real FK/row lock conflict, then commit the new reference.
    resetting = resetQaDepartment(f.migration, options);
    const rejected = assert.rejects(resetting, reference === "note" ? /unexpected note author/i : reference === "request read receipt" ? /unexpected request reader/i : /unexpected note reader/i);
    const deadline = Date.now() + 5000;
    while (!(await f.admin.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting", [pid])).rows[0].waiting) {
      assert.ok(Date.now() < deadline, "reset must reach the concurrent writer");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await writer.query("COMMIT");
    await rejected;
    if (reference === "note")
      assert.equal((await f.admin.query("SELECT count(*)::int n FROM focus_review_notes WHERE id=$1", [noteId])).rows[0].n, 1);
    else if (reference === "request read receipt")
      assert.equal((await f.admin.query("SELECT count(*)::int n FROM focus_request_reads WHERE request_id=$1 AND user_id=$2", [request.id, f.ids.outsider])).rows[0].n, 1);
    else
      assert.equal((await f.admin.query("SELECT count(*)::int n FROM focus_note_reads WHERE note_id=$1 AND user_id=$2", [existingNote, f.ids.outsider])).rows[0].n, 1);
    assert.equal((await f.admin.query("SELECT count(*)::int n FROM position_focuses WHERE id=$1", [request.focus_id])).rows[0].n, 1);
  } finally {
    await writer.query("ROLLBACK");
    writer.release();
    await resetting?.catch(() => {});
    await f.close();
  }
});

test("QA examples use one current period and dated goal in both focus and review snapshot", async () => {
  const f = await coachingFixture();
  try {
    const participants = ["periodqa0@example.test", "periodqa1@example.test"];
    for (const email of participants) {
      const id = randomUUID();
      await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$2,$3,'QA')", [id, id, email]);
      await f.admin.query("INSERT INTO approved_emails VALUES($1)", [email]);
    }
    await resetQaDepartment(f.migration, { participants, lead: participants[0], now: () => new Date("2032-12-31T23:59:59Z") });
    const rows = (await f.admin.query(`SELECT f.period_start::text AS start, f.period_end::text AS end, f.sections, r.document
      FROM position_focuses f JOIN focus_review_requests r ON r.focus_id=f.id
      JOIN users u ON u.id=f.user_id WHERE u.email=ANY($1::text[])`, [participants])).rows;
    assert.ok(rows.length);
    for (const row of rows) {
      assert.equal(row.start, "2032-01-01");
      assert.equal(row.end, "2033-12-31");
      assert.equal(row.sections[0].goals[0], "By 30 November 2033, review three release failures.");
      assert.equal(row.document.start, row.start);
      assert.equal(row.document.end, row.end);
      assert.deepEqual(row.document.sections, row.sections);
    }
  } finally { await f.close(); }
});

const now = () => new Date("2026-12-13T12:00:00Z"); // Monday in Auckland.
const participants = ["sharon", "sushma", "esther", "judy"].map(name => name + "@example.test");
const judy = participants[3]!;
const thisWeek = "2026-12-14";

async function registeredQa(t: import("node:test").TestContext, clock = now, slackUpdates = "on") {
  const features = resolveFeatureConfig({ LANTERN_FEATURES: `slack-updates=${slackUpdates},weekly-publishing=off` }, "stage");
  const f = await coachingFixture(undefined, features, { now: clock });
  t.after(() => f.close());
  for (const email of participants) {
    const id = randomUUID();
    await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,$1::uuid::text,$2,'QA')", [id, email]);
    await f.admin.query("INSERT INTO approved_emails VALUES($1)", [email]);
    await f.admin.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')", [hash(email), id]);
  }
  await resetQaDepartment(f.migration, { participants, lead: participants[0], now });
  async function addGoal(email: string, week: string, version = 0) {
    const saved = await f.request(email, "/api/weeks/" + week + "/plans", "POST", {
      version, goals: [{ text: "Private goal", visibility: "private", links: [] }],
    });
    assert.equal(saved.status, 201);
  }
  async function read(email: string, path: string) {
    const response = await f.request(email, path);
    assert.equal(response.status, 200);
    return response.json();
  }
  const week = (date: string) => read(judy, "/api/weeks/" + date);
  const focuses = () => read(judy, "/api/focuses");
  const others = () => Promise.all(participants.slice(0, 3).map(email => Promise.all([
    read(email, "/api/focuses"), read(email, "/api/weeks/" + thisWeek), read(email, "/api/department/direction"),
  ])));
  for (const email of participants) await addGoal(email, thisWeek);
  return { ...f, addGoal, week, focuses, others, read };
}

test("clearing Judy's recent goals disables suggestions for her alone and keeps plan and update history", async t => {
  const f = await registeredQa(t);
  const availability = () => f.read(judy, "/api/weekly-lookback/availability");
  const recent = ["2026-11-23", "2026-11-30", "2026-12-07", thisWeek];
  const older = "2026-11-16", future = "2026-12-21";
  for (const date of [older, ...recent.slice(0, 3), future]) await f.addGoal(judy, date);
  const posted = await f.request(judy, "/api/weeks/" + thisWeek + "/updates", "POST",
    { date: thisWeek, planVersion: 1, body: "QA update", goalStatuses: [] });
  assert.equal(posted.status, 201);
  const before = await f.week(thisWeek);
  const preserved = () => Promise.all([f.week(older), f.week(future), f.focuses(), f.others()]);
  const untouched = await preserved();
  assert.deepEqual(await availability(), { hasHistory: true });

  const clear = () => resetQaDepartment(f.migration, { participants, now, action: "clear-judy-recent-goals", judy });
  await clear();
  assert.deepEqual(await availability(), { hasHistory: false });
  await clear();
  for (const date of recent) {
    const saved = await f.week(date);
    assert.equal(saved.plans.length, 2);
    assert.deepEqual(saved.plans[1].goals, []);
  }
  const after = await f.week(thisWeek);
  assert.deepEqual(after.plans[0], before.plans[0]);
  assert.deepEqual(after.updates, before.updates);
  assert.deepEqual(await preserved(), untouched);

  await f.addGoal(judy, thisWeek, 2);
  assert.deepEqual(await availability(), { hasHistory: true });
});

test("clearing Judy's position focuses removes her reviews without reseeding or touching weekly plans", async t => {
  const f = await registeredQa(t);
  const before = await f.focuses();
  assert.equal(before.length, 3);
  const reviews = async () => (await f.migration.query(
    "SELECT id FROM focus_review_requests WHERE focus_id=ANY($1::uuid[])",
    [before.map((focus: { id: string }) => focus.id)],
  )).rowCount;
  assert.equal(await reviews(), 2);
  const linked = await f.request(judy, "/api/weeks/" + thisWeek + "/plans", "POST", {
    version: 1, goals: [{ text: "Review release", links: [{ kind: "focus", focusId: before[0].id }] }],
  });
  assert.equal(linked.status, 201);
  const preserved = () => Promise.all([f.week(thisWeek), f.others()]);
  const untouched = await preserved();

  const clear = () => resetQaDepartment(f.migration, { participants, action: "clear-judy-focuses", judy });
  await clear();
  assert.deepEqual(await f.focuses(), []);
  assert.equal(await reviews(), 0);
  await clear();
  assert.deepEqual(await f.focuses(), []);
  assert.deepEqual(await preserved(), untouched);

  await resetQaDepartment(f.migration, { participants, now });
  assert.equal((await f.focuses()).length, 3);
});

test("Judy-only actions refuse a missing, suspended or non-member account without falling back to a full restore", async t => {
  const f = await registeredQa(t);
  const preserved = () => Promise.all([f.focuses(), f.week(thisWeek), f.others()]);
  const untouched = await preserved();
  for (const action of ["clear-judy-recent-goals", "clear-judy-focuses"] as const) {
    for (const target of ["absent@example.test", participants[0]!]) {
      await assert.rejects(resetQaDepartment(f.migration, { participants, action, judy: target }), /active QA member/);
    }
    await f.migration.query("UPDATE users SET suspended_at=now() WHERE email=$1", [judy]);
    await assert.rejects(resetQaDepartment(f.migration, { participants, action, judy }), /active QA member/);
    await f.migration.query("UPDATE users SET suspended_at=NULL WHERE email=$1", [judy]);
  }
  assert.deepEqual(await preserved(), untouched);
});

for (const mode of ["off", "on"]) {
  test(`Judy's weekly reset holds both weeks intact across conflicting Monday boundaries (slack-updates=${mode})`, async t => {
    let instant = now();
    const clock = () => instant;
    const f = await registeredQa(t, clock, mode);
    // Sunday in Los Angeles, Monday in Auckland. The workflow cannot see the deployed flag.
    await f.migration.query(`INSERT INTO slack_preferences(user_id, department_id, timezone, workdays)
      SELECT u.id,m.department_id,'America/Los_Angeles','[1]' FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.email=$1`, [judy]);
    const older = "2026-11-16", shared = "2026-11-23";
    await f.addGoal(judy, older);
    await f.addGoal(judy, shared);
    const snapshot = () => Promise.all([f.week(older), f.week(shared), f.week(thisWeek)]);
    const before = await snapshot();
    const available = () => f.read(judy, "/api/weekly-lookback/availability");
    const clear = () => resetQaDepartment(f.migration, { participants, now: clock, action: "clear-judy-recent-goals", judy });
    await assert.rejects(clear(), /different weeks/);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await available(), { hasHistory: true });

    // Monday in Los Angeles and Tuesday in Auckland. The two windows now agree.
    instant = new Date("2026-12-14T12:00:00Z");
    await clear();
    assert.deepEqual(await available(), { hasHistory: false });
    assert.deepEqual(await f.week(older), before[0]);
    assert.deepEqual((await f.week("2026-12-07")).plans, []);
  });
}

test("a foreign review on Judy's focus prevents the entire deletion", async t => {
  const f = await registeredQa(t);
  const focuses = await f.focuses();
  await f.migration.query(`INSERT INTO focus_review_notes(id, request_id, author_id, body)
    SELECT $1,id,$2,'Foreign note' FROM focus_review_requests WHERE focus_id=ANY($3::uuid[]) LIMIT 1`,
    [randomUUID(), f.ids.outsider, focuses.map((focus: { id: string }) => focus.id)]);
  await assert.rejects(resetQaDepartment(f.migration, { participants, judy, action: "clear-judy-focuses" }), /unexpected note author/i);
  assert.deepEqual(await f.focuses(), focuses);
});
