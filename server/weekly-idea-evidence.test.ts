import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { coachingFixture } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";
import type { HistoryGoal } from "../shared/weekly-lookback.js";

test("published results follow the work described when the member posted them", async () => {
  let observed: HistoryGoal[] = [];
  const f = await coachingFixture({ async suggest(_system, text, validate) {
    observed = JSON.parse(text).goals;
    return validate({ directions: [] });
  } }, resolveFeatureConfig({ LANTERN_FEATURES: "weekly-publishing=off" }, "local"),
    { now: () => new Date("2026-12-04T12:00:00Z") });
  try {
    const path = "/api/weeks/2026-11-30";
    const originals = ["Interview the first reviewer", "Finish testing", "Draft a training note"];
    const plan = await f.request("member", path + "/plans", "POST", {
      version: 0, goals: originals.map(text => ({ text, links: [] })),
    });
    assert.equal(plan.status, 201);
    const goals: { id: string; text: string }[] = (await plan.json()).plans[0].goals;
    const posted = await f.request("member", path + "/updates", "POST", {
      date: "2026-11-30", body: "", planVersion: 1,
      goalStatuses: goals.map(goal => ({ goalId: goal.id, status: "done" })),
    });
    assert.equal(posted.status, 201);
    const updated = await f.request("member", path + "/plans", "POST", {
      version: 1, goals: goals.map(({ id, text }, index) => ({
        id, text: index === 0 ? "Train the entire reviewer group" : text,
        description: index === 1 ? "Test the new release instead" : "", links: [],
      })),
    });
    assert.equal(updated.status, 201);
    assert.equal((await f.request("member", "/api/weekly-lookback/directions", "POST", {})).status, 200);
    assert.deepEqual(observed.map(goal => [goal.status, goal.reported]), [
      [null, null], [null, null], ["done", "2026-11-30"],
    ]);
    const sql = await readFile(new URL("../tools/weekly-history-prototype/export-my-weekly-goals.sql", import.meta.url), "utf8");
    const result = await f.admin.query(sql.replace("'you@example.com'", "'member@example.test'"));
    assert.deepEqual(result.rows[0].weekly_goals.map((goal: { reports: unknown[] }) => goal.reports),
      [[], [], [{ date: "2026-11-30", status: "done" }]]);
  } finally {
    await f.close();
  }
});
