import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveFeatureConfig } from "./features.js";
import type { CoachProvider } from "./coach-provider.js";
import { checkpoint, coachingFixture, draft, historicalFocus } from "./coach-test-support.js";

test("a temporary goal refinement cannot become a saved coaching checkpoint", async () => {
  const f = await coachingFixture(undefined, undefined, { defaultFeatures: false });
  try {
    const created = await f.request("member", "/api/coach/save", "POST", { draft, checkpoint });
    assert.equal(created.status, 200);
    const saved = await created.json();
    const path = "/api/coach/focuses/" + saved.focus.id;
    for (const entry of ["goal-refinement", ["work"]]) {
      const invalid = { ...checkpoint, entry };
      const progress = await f.request("member", path + "/progress", "PUT", {
        version: saved.focus.version, checkpointRevision: saved.checkpoint.revision, checkpoint: invalid,
      });
      assert.equal(progress.status, 400);
      assert.equal((await f.request("member", "/api/coach/save", "POST", { draft, checkpoint: invalid })).status, 400);
    }
    const hiddenChoice = { ...checkpoint, date:"", targetDate:null };
    assert.equal((await f.request("member", path + "/progress", "PUT", {
      version:saved.focus.version, checkpointRevision:saved.checkpoint.revision, checkpoint:hiddenChoice,
    })).status, 400);
    const after = await (await f.request("member", path)).json();
    assert.equal(after.checkpoint.revision, saved.checkpoint.revision);
  } finally {
    await f.close();
  }
});

test("refining legacy wording keeps its saved elapsed deadline but cannot introduce another past date", async () => {
  const provider: CoachProvider = { async suggest(_system, _input, validate) {
    return validate({ goal: "Review the incident report and record which instruction helped." });
  } };
  const f = await coachingFixture(provider, resolveFeatureConfig({}, "local"), { now: () => new Date("2026-11-01T12:00:00Z") });
  try {
    const goal = "By 1 February 2020, review the incident report.";
    const focus = await historicalFocus(f, { ...draft, sections: [{ ...draft.sections[0]!, goals: [goal] }] });
    const suggest = (entry: string, date = "2020-02-01") => f.request("member", "/api/coach/suggest", "POST", {
      stage: "goal", focusId: focus.id, version: focus.version,
      context: { ...checkpoint, goal, date, entry, sectionIndex: 0, goalIndex: 0 },
    });
    assert.equal((await suggest("goal-refinement", "2026-10-15")).status, 400);
    const refined = await suggest("goal-refinement");
    assert.equal(refined.status, 200);
    assert.match((await refined.json()).goal, /^By 1 February 2020,/);
    assert.equal((await suggest("goal")).status, 400);
  } finally {
    await f.close();
  }
});

test("refinement cannot convert an impossible saved leap day into a different past deadline", async () => {
  const provider: CoachProvider = { async suggest(_system, _input, validate) {
    return validate({ goal: "Review the incident report." });
  } };
  const f = await coachingFixture(provider, resolveFeatureConfig({}, "local"), { now: () => new Date("2026-11-01T12:00:00Z") });
  try {
    const goal = "By 29 February 2026, review the incident report.";
    const focus = await historicalFocus(f, { ...draft, sections: [{ ...draft.sections[0]!, goals: [goal] }] });
    const response = await f.request("member", "/api/coach/suggest", "POST", {
      stage: "goal", focusId: focus.id, version: focus.version,
      context: { ...checkpoint, entry: "goal-refinement", goal, sectionIndex: 0, goalIndex: 0, date: "2026-03-01" },
    });
    assert.equal(response.status, 400);
  } finally { await f.close(); }
});
