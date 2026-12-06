import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveFeatureConfig } from "./features.js";
import type { CoachProvider } from "./coach-provider.js";
import { checkpoint, coachingFixture, draft } from "./coach-test-support.js";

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

test("refining wording can retain an elapsed deadline in the focus period", async () => {
  const provider: CoachProvider = { async suggest(_system, _input, validate) {
    return validate({ goal: "Review the incident report and record which instruction helped." });
  } };
  const f = await coachingFixture(provider, resolveFeatureConfig({}, "local"));
  try {
    const context = { ...checkpoint, start: "2020-01-01", date: "2020-02-01", end: "2020-03-01" };
    const suggest = (entry: string) => f.request("member", "/api/coach/suggest", "POST", {
      stage: "goal", context: { ...context, entry },
    });
    const refined = await suggest("goal-refinement");
    assert.equal(refined.status, 200);
    assert.match((await refined.json()).goal, /^By 1 February 2020,/);
    assert.equal((await suggest("goal")).status, 400);
  } finally {
    await f.close();
  }
});
