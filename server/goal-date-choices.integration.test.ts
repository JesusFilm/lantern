import assert from "node:assert/strict";
import { test } from "node:test";
import { checkpoint, coachingFixture, draft } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";

test("an explicit opt-out can be added, dated, and frozen in the reviewed version", async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=on" }, "local"),
    { now: () => new Date("2026-12-07T12:00:00Z") });
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] })).json();
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify(draft.sections)]);
    const path = "/api/focuses/" + saved.id;
    const goal = path + "/sections/0/goals/0";
    const optOut = await f.request("member", goal, "PATCH", { version: 1, targetDate: null });
    assert.equal(optOut.status, 200);
    assert.deepEqual((await optOut.json()).sections[0].goalTargetDates, [{ goal: 0, targetDate: null }]);
    const request = "/api/coach/focuses/" + saved.id + "/request";
    assert.equal((await f.request("member", request, "POST", { version: 2 })).status, 200);
    const change = (date: string) => f.request("member", goal, "PATCH", { version: 2, targetDate: date, timeZone: "Pacific/Auckland" });
    assert.equal((await f.request("member", goal, "PATCH", {version: 2, targetDate: "2026-12-07"})).status, 400);
    assert.equal((await change("2026-12-07")).status, 400);
    assert.equal((await change("2026-12-08")).status, 200);
    const confirm = "/api/department/members/" + f.ids.member + "/focuses/" + saved.id + "/confirm";
    assert.equal((await f.request("lead", confirm, "POST", { version: 3 })).status, 409);
    assert.equal((await f.request("member", request, "POST", { version: 3 })).status, 200);
    assert.equal((await f.request("lead", confirm, "POST", { version: 3 })).status, 200);
    const record = await (await f.request("lead", "/api/coach/focuses/" + saved.id)).json();
    assert.equal(record.requests.find((r: any) => r.document.version === 2).document.sections[0].goalTargetDates[0].targetDate, null);
    assert.equal((await f.request("member", goal, "PATCH", { version: 4, targetDate: null })).status, 409);
  } finally { await f.close(); }
});

test("an objective edit saves choices with wording and preserves untouched legacy rows", async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=on" }, "local"));
  try {
    const section = draft.sections[0]!;
    const saved = await (await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] })).json();
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify([section])]);
    const path = "/api/focuses/" + saved.id;
    const next = { ...draft, version: 1, sections: [{ ...section, goals: [...section.goals, "Review the checklist"] }] };
    assert.equal((await f.request("member", path, "PUT", next)).status, 400);
    const response = await f.request("member", path, "PUT", { ...next, goalDateChanges: [{section:0, goal:1, targetDate:null}] });
    assert.equal(response.status, 200);
    const stored = await response.json();
    assert.deepEqual(stored.sections[0].goalTargetDates, [{ goal: 1, targetDate: null }]);
    assert.equal(stored.version, 2);
    const legacyEdit = { ...next, version: 2, sections: [{ ...section, goals: ["Changed older wording", "Review the checklist"] }],
      targetMoves: [{ from:[0,1], to:[0,1] }] };
    assert.equal((await f.request("member", path, "PUT", legacyEdit)).status, 400);
    assert.equal((await f.request("member", path, "PUT", { ...legacyEdit, goalDateChanges: [{section:0,goal:0,targetDate:draft.end}] })).status, 200);
  } finally { await f.close(); }
});

test("removing a dated twin objective retains its untouched undecided sibling", async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=on" }, "local"));
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] })).json();
    const section = draft.sections[0]!;
    const dated = { ...section, goalTargetDates: [{ goal: 0, targetDate: draft.end }] };
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify([dated, section])]);
    const response = await f.request("member", "/api/focuses/" + saved.id, "PUT", {
      ...draft, version: 1, sections: [section], targetMoves: [{ from: [0, 0], to: null }],
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).sections[0].goalTargetDates, undefined);
    const unchanged = await f.request("member", "/api/focuses/" + saved.id + "/sections/0/goals/0", "PATCH", {
      version: 2, text: section.goals[0],
    });
    assert.equal(unchanged.status, 200);
    assert.equal((await unchanged.json()).sections[0].goalTargetDates, undefined);
  } finally { await f.close(); }
});

test("hiding goal-date editing retains the saved opt-out through a whole-focus edit", async () => {
  const config = resolveFeatureConfig({}, "local");
  const states = new Map(config.states);
  const f = await coachingFixture(undefined, { ...config, states });
  try {
    const created = await f.request("member", "/api/focuses", "POST", {
      ...draft, sections:[],
    });
    assert.equal(created.status, 201);
    const focus = await created.json();
    const section = { ...draft.sections[0], goals:["An older choice","A dated goal","An undecided goal"],
      goalTargetDates:[{goal:0,targetDate:null},{goal:1,targetDate:draft.start}] };
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [focus.id,JSON.stringify([section])]);
    const path = "/api/focuses/" + focus.id;
    states.set("smart-goal-target-date", "off");
    const current = { ...draft, version:1, title:"Updated title", sections:[section] };
    assert.equal((await f.request("member", path, "PUT", { ...current,
      goalDateChanges: [{section:0, goal:0, targetDate:draft.end}],
    })).status, 400);
    const response = await f.request("member", path, "PUT", current);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).sections, [section]);
    assert.equal((await f.request("member", path + "/sections/0/goals/0", "PATCH", {version:2, targetDate:draft.end})).status, 404);
  } finally { await f.close(); }
});

test("goal dates follow the member's local day independently of the focus period", async () => {
  let now = new Date("2026-12-10T12:00:00Z"); // 11 December in Auckland
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, "local"), { now: () => now });
  try {
    const timeZone = "Pacific/Auckland";
    const period = { ...draft, start: "2027-01-01", end: "2027-06-30", timeZone };
    const create = (targetDate: string) => f.request("member", "/api/focuses", "POST", {
      ...period, goalDateChanges: [{ section: 0, goal: 0, targetDate }],
    });
    assert.equal((await create("2026-12-10")).status, 400);
    const created = await create("2026-12-11");
    assert.equal(created.status, 201);
    const focus = await created.json();
    const path = "/api/focuses/" + focus.id;
    const goals = path + "/sections/0/goals";
    const added = await f.request("member", goals, "POST", {
      version: 1, text: "Publish the findings", targetDate: "2027-12-31", timeZone,
    });
    assert.equal(added.status, 201);
    const dates = [{ goal: 0, targetDate: "2026-12-11" }, { goal: 1, targetDate: "2027-12-31" }];
    const { sections } = await added.json();
    assert.deepEqual(sections[0].goalTargetDates, dates);

    now = new Date("2026-12-12T12:00:00Z");
    const update = { ...period, version: 2, end: "2027-02-01", sections };
    assert.equal((await f.request("member", path, "PUT", update)).status, 200);
    const patch = (targetDate: string) => f.request("member", goals + "/0", "PATCH", {
      version: 3, text: "Review the deployment logs", targetDate, timeZone,
    });
    assert.equal((await patch("2026-12-12")).status, 400);
    assert.equal((await patch("2026-12-11")).status, 200);
    const saved = await (await f.request("member", path)).json();
    assert.equal(saved.end, update.end);
    assert.deepEqual(saved.sections[0].goalTargetDates, dates);
  } finally { await f.close(); }
});

test("a coached save can add a future deadline after the draft period has ended", async () => {
  let now = new Date("2026-12-11T12:00:00Z");
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, "local"), { now: () => now });
  try {
    const period = { title: draft.title, start: "2026-07-01", end: "2026-12-31" };
    const created = await f.request("member", "/api/focuses", "POST", { ...period, sections: [] });
    assert.equal(created.status, 201);
    const { id, version } = await created.json();
    now = new Date("2027-01-02T00:00:00Z");
    const goal = "Review release reports with the team";
    const save = (targetDate: string) => f.request("member", "/api/coach/save", "POST", {
      id, version,
      draft: { ...period, sections: [{ ...draft.sections[0], goals: [goal] }], timeZone: "UTC",
        goalDateChanges: [{ section: 0, goal: 0, targetDate }] },
      checkpoint: { ...checkpoint, ...period, goal, date: targetDate, targetDate },
    });
    assert.equal((await save("2027-01-01")).status, 400);
    assert.equal((await save("2028-02-29")).status, 200);
    const record = await (await f.request("member", "/api/coach/focuses/" + id)).json();
    assert.equal(record.focus.end, period.end);
    assert.deepEqual(record.focus.sections[0].goalTargetDates, [{ goal: 0, targetDate: "2028-02-29" }]);
    assert.equal(record.checkpoint.targetDate, "2028-02-29");
  } finally { await f.close(); }
});
