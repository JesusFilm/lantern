import { historicalFocus } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkpoint, coachingFixture, draft } from "./coach-test-support.js";

test("draft and coach saves reject repeated wording within one objective", async () => {
  const f = await coachingFixture();
  try {
    const section = { ...draft.sections[0]!, goals: ["Review  logs!"] };
    const repeated = { ...draft, sections: [{ ...section, goals: [...section.goals, "  REVIEW\tlogs! "] }] };
    const create = (body: unknown) => f.request("member", "/api/focuses", "POST", body);
    const coach = (body: unknown) => f.request("member", "/api/coach/save", "POST", body);
    const rejected = await create(repeated);
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /Goal 1/i);
    assert.equal((await coach({ draft: repeated, checkpoint })).status, 400);
    const distinct = { ...draft, sections: [section, { ...section, goals: ["Review  logs!", "Review logs"] }] };
    const accepted = await create(distinct);
    assert.equal(accepted.status, 201);
    const saved = await accepted.json();
    assert.deepEqual(saved.sections, distinct.sections);
    const path = "/api/focuses/" + saved.id;
    assert.equal((await f.request("member", path, "PUT", { ...repeated, version: saved.version })).status, 400);
    assert.equal((await coach({ id: saved.id, version: saved.version, draft: repeated, checkpoint })).status, 400);
    const record = await (await f.request("member", "/api/coach/focuses/" + saved.id)).json();
    assert.deepEqual(record.focus, saved);
    assert.equal(record.checkpoint, null);
  } finally { await f.close(); }
});

test("older duplicate goals survive unrelated saves and removals without licensing another pair", async () => {
  const f = await coachingFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    const path = "/api/focuses/" + saved.id;
    const original = [
      { ...draft.sections[0]!, objective: "First", goals: [] },
      { ...draft.sections[0]!, objective: "Repeated title", goals: ["Earlier", "Log failures", "LOG failures"] },
      { ...draft.sections[0]!, objective: "Repeated title", goals: ["Log failures", "Discuss"] },
    ];
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify(original)]);
    const update = (version: number, sections: typeof original) =>
      f.request("member", path, "PUT", { ...draft, sections, version });
    const shifted = original.slice(1);
    assert.equal((await update(1, shifted)).status, 200);
    const shortened = [{ ...shifted[0]!, goals: shifted[0]!.goals.slice(1) }, shifted[1]!];
    assert.equal((await update(2, shortened)).status, 200);
    const [old, other] = shortened;
    const transferred = [{ ...old!, goals: ["Different"] }, { ...other!, goals: [...old!.goals] }];
    for (const sections of [transferred, [{ ...transferred[0]!, objective: "Renamed" }, transferred[1]!],
      [old!, { ...other!, goals: [...other!.goals, "LOG  FAILURES"] }],
      [{ ...old!, objective: "First" }, { ...other!, objective: "Changed too" }]]) {
      assert.equal((await update(3, sections)).status, 400, JSON.stringify(sections));
    }
    const current = await (await f.request("member", path)).json();
    assert.deepEqual(current.sections, shortened);
    assert.equal(current.version, 3);
    assert.equal((await update(2, transferred)).status, 409);
    const sibling = { ...other!, objective: "Release notes", goals: ["Updated sibling"] };
    assert.equal((await update(3, [old!, sibling])).status, 200);
    // The existing pair stays put while independent goals in both named objectives change.
    const revised = [{ ...old!, goals: [...old!.goals, "Share findings"] }, { ...sibling, goals: ["Publish notes"] }];
    assert.equal((await update(4, revised)).status, 200);
  } finally { await f.close(); }
});

test("changing the order of like-titled objectives cannot transfer an old pair to the other objective", async () => {
  const f = await coachingFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    const path = "/api/focuses/" + saved.id;
    const first = { kind: "leadership", objective: "Training", goals: ["Review", "Review", "Lead a group"] };
    const second = { kind: "personal-development", objective: "Training", goals: ["Review", "Practise", "Take a course"] };
    const sections = [first, second];
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify(sections)]);
    const reordered = [{ ...second, goals: ["Review", "Review", "Take a course"] },
      { ...first, goals: ["Review", "Lead a group"] }];
    assert.equal((await f.request("member", path, "PUT", { ...draft, version: 1, sections: reordered })).status, 400);
    const after = await (await f.request("member", path)).json();
    assert.deepEqual(after.sections, sections);
    assert.equal(after.version, 1);
  } finally { await f.close(); }
});

test("dated edits compare with siblings, preserve original wording, and retain historical pairs on date-only saves", async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({LANTERN_FEATURES:"smart-goal-target-date=on,coach-redesign=off"}, "local"), { now: () => new Date("2026-10-01T12:00:00Z") });
  try {
    const saved = await historicalFocus(f);
    const goals = "/api/focuses/" + saved.id + "/sections/0/goals";
    const text = "  Publish    Fridays! ";
    const added = await f.request("member", goals, "POST", { version: 1, text, targetDate: draft.start, timeZone: "UTC" });
    assert.equal(added.status, 201);
    const dated = await added.json();
    assert.equal(dated.sections[0].goals[1], text.trim());
    const edit = (version: number, changes: object) => f.request("member", goals + "/1", "PATCH", { version, ...changes });
    assert.equal((await edit(2, { text: checkpoint.goal.toUpperCase(), targetDate: draft.end })).status, 400);
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), dated);
    assert.equal((await edit(2, { text: "Publish FRIDAYS!" })).status, 200);
    const historical = { ...dated.sections[0], goals: [text, "Publish FRIDAYS!"] };
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify([historical])]);
    const changed = await edit(3, { targetDate: draft.end });
    assert.equal(changed.status, 200);
    assert.deepEqual((await changed.json()).sections, [{ ...historical, goalTargetDates: [{ goal: 1, targetDate: draft.end }] }]);
  } finally { await f.close(); }
});

test("an existing pair can move when a member removes and rewrites other goals in one save", async () => {
  const f = await coachingFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    const original = { ...saved.sections[0], goals: ["Plan", "Log failures", "Log failures", "Share"] };
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify([original])]);
    const sections = [{ ...original, goals: ["Log failures", "Log failures", "Share findings"] }];
    const result = await f.request("member", "/api/focuses/" + saved.id, "PUT", { ...draft, version: 1, sections });
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).sections, sections);
  } finally { await f.close(); }
});

test("the coach's formatted target date is separate from the action when matching duplicates", async () => {
  const f = await coachingFixture();
  try {
    const action = "Review the deployment failures";
    const first = "By 1 December 2026, " + action;
    const withGoals = (goals: string[]) => ({ ...draft, sections: [{ ...draft.sections[0]!, goals }] });
    for (const other of [action.toUpperCase(), "By 6 December 2026, Review   the deployment failures"]) {
      const response = await f.request("member", "/api/coach/save", "POST", { draft: withGoals([first, other]), checkpoint });
      assert.equal(response.status, 400);
      assert.match(await response.text(), /goal 1/i);
    }
    const distinct = withGoals([first, "Review the 1 December 2026 deployment failures", "By early December, " + action, "By 31 February 2026, " + action]);
    const created = await f.request("member", "/api/focuses", "POST", distinct);
    assert.equal(created.status, 201);
    assert.deepEqual((await created.json()).sections, distinct.sections);
  } finally { await f.close(); }
});

test("renaming two objectives cannot transfer a historical pair by borrowing the old title", async () => {
  const f = await coachingFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    const mentoring = { kind: "leadership", objective: "Mentoring", goals: ["Review", "Review", "Lead a group"] };
    const course = { kind: "personal-development", objective: "Course", goals: ["Review", "Practise", "Take a course"] };
    const original = [mentoring, course];
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify(original)]);
    const path = "/api/focuses/" + saved.id;
    const sections = [{ ...mentoring, objective: "Mentoring update", goals: ["Lead a group"] },
      { ...course, objective: "Mentoring", goals: ["Review", "Review", "Take a course"] }];
    assert.equal((await f.request("member", path, "PUT", { ...draft, sections, version: 1 })).status, 400);
    const current = await (await f.request("member", path)).json();
    assert.equal(current.version, 1);
    assert.deepEqual(current.sections, original);
  } finally { await f.close(); }
});

test("an untouched objective can shift while a sibling is edited", async () => {
  const f = await coachingFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    const section = saved.sections[0];
    const original = [
      { ...section, objective: "Research", goals: ["Read notes"] },
      { ...section, objective: "Reliability", goals: ["Review logs", "Review logs"] },
      { ...section, objective: "Writing", goals: ["Draft guide"] },
    ];
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify(original)]);
    const sections = [original[1], { ...original[2], goals: ["Publish guide"] }];
    const result = await f.request("member", "/api/focuses/" + saved.id, "PUT", { ...draft, version: 1, sections });
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).sections, sections);
  } finally { await f.close(); }
});
