import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { coachingFixture, draft } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";
import type { HistoryDirection, HistoryGoal } from "../shared/weekly-lookback.js";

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

test("weekly evidence determines which distinct objective ideas the member sees", async t => {
  type Proposal = { wording: string; sources: string[] };
  let proposals: Proposal[] = [];
  let calls = 0;
  const f = await coachingFixture({ async suggest(_system, text, validate) {
    calls++;
    const { goals }: { goals: HistoryGoal[] } = JSON.parse(text);
    const ids = new Map(goals.map(goal => [goal.title, goal.id]));
    return validate({ directions: proposals.map(({ wording, sources }) => ({
      wording, why: "You planned this work.", sources: sources.map(title => ids.get(title)),
    })) });
  } }, undefined, { now: () => new Date("2026-12-07T12:00:00Z") });
  t.after(() => f.close());

  async function saveWeek(week: string, titles: string[]) {
    const response = await f.request("member", "/api/weeks/" + week + "/plans", "POST", {
      version: 0, goals: titles.map(text => ({ text, links: [] })),
    });
    assert.equal(response.status, 201);
  }
  async function requestIdeas(...choices: Proposal[]): Promise<HistoryDirection[]> {
    proposals = choices;
    const before = calls;
    const response = await f.request("member", "/api/weekly-lookback/directions", "POST", {});
    assert.equal(response.status, 200);
    assert.equal(calls, before + 1);
    return (await response.json()).directions;
  }

  const reader = "Try a screen reader on the sign-in page";
  const contrast = "Check colour contrast on My week and My team";
  const releaseNote = "Check a release note";
  const rollback = "Review the rollback checklist";
  const walkthrough = "Walk a new tester through the checklist";
  const naming = "Agree on test-data naming";
  const accessibility = { wording: "Improve UI accessibility and document checks", sources: [reader, contrast] };
  const release = { wording: "Verify release notes and rollback steps", sources: [releaseNote, rollback] };
  const onboarding = { wording: "Standardize test data naming and onboarding steps", sources: [walkthrough, naming] };
  const captions = { wording: "Help caption reviewers find pronunciation guides",
    sources: ["Trace caption handoffs", "Try a pronunciation guide with a reviewer"] };

  await saveWeek("2026-12-07", [rollback, walkthrough, naming]);
  await t.test("a member with only one week of history can still choose an objective", async () => {
    const ideas = await requestIdeas(onboarding);
    assert.deepEqual(ideas.map(idea => idea.wording), [onboarding.wording]);
  });
  await saveWeek("2026-11-30", [contrast, captions.sources[1]!]);
  await saveWeek("2026-11-23", [reader, releaseNote, captions.sources[0]!]);
  await t.test("two recurring outcomes displace an incidental third, even with several citations from one week", async () => {
    const ideas = await requestIdeas(release, accessibility, onboarding);
    assert.deepEqual(ideas.map(idea => idea.wording), [release.wording, accessibility.wording]);
    assert.deepEqual(ideas[0]!.sources, [
      { week: "2026-11-23", title: releaseNote }, { week: "2026-12-07", title: rollback },
    ]);
  });
  await t.test("an earlier same-week duplicate cannot hide a second recurring choice", async () => {
    const weaker = { wording: release.wording + " carefully", sources: [rollback] };
    const ideas = await requestIdeas(weaker, accessibility, release);
    assert.deepEqual(ideas.map(idea => idea.wording), [accessibility.wording, release.wording]);
    assert.deepEqual(ideas[1]!.sources.map(source => source.week), ["2026-11-23", "2026-12-07"]);
  });
  await t.test("three distinct recurring choices stay in the offered order", async () => {
    const ideas = await requestIdeas(captions, accessibility, release);
    assert.deepEqual(ideas.map(idea => idea.wording), [captions.wording, accessibility.wording, release.wording]);
  });
  await t.test("multiple goals and repeated references within one week still count as one week", async () => {
    const ideas = await requestIdeas({ ...onboarding, sources: [walkthrough, naming, walkthrough] },
      release, { ...accessibility, sources: [reader] });
    assert.deepEqual(ideas.map(idea => idea.wording), [onboarding.wording, release.wording, accessibility.wording]);
    assert.deepEqual(ideas[0]!.sources, [
      { week: "2026-12-07", title: walkthrough }, { week: "2026-12-07", title: naming },
    ]);
  });
  await t.test("duplicate recurring ideas count as one choice and leave the same-week alternative available", async () => {
    const ideas = await requestIdeas(onboarding, release, { ...release, wording: release.wording + " carefully" });
    assert.deepEqual(ideas.map(idea => idea.wording), [onboarding.wording, release.wording]);
  });
  await t.test("an already saved objective does not count toward the two recurring choices", async () => {
    const focus = await f.request("member", "/api/focuses", "POST", {
      ...draft, sections: [{ ...draft.sections[0], objective: release.wording }],
    });
    assert.equal(focus.status, 201);
    const ideas = await requestIdeas(onboarding, release, accessibility);
    assert.deepEqual(ideas.map(idea => idea.wording), [onboarding.wording, accessibility.wording]);
  });
});
