// Weekly-history benchmark for #320. Local runs and PRs use this same gate.
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { loadEvalEnvironment } from "../coach-eval/env.js";
import { createCoachProvider, type CoachProvider } from "../../server/coach-provider.js";
import { coachingFixture, draft } from "../../server/coach-test-support.js";
import type { ObjectiveIdeas } from "../../shared/weekly-lookback.js";
import type { WeekRecord } from "../../shared/weekly.js";
import { checkObjectiveIdeas, scenarios } from "./objective-idea-scenarios.js";

const repeats = 5;

export async function runWeeklyHistoryBenchmark(provider: CoachProvider) {
  const rows: string[] = [];
  let passed = true;
  for (const scenario of scenarios) {
    const f = await coachingFixture(provider, undefined, { now: () => new Date("2026-12-06T21:42:00Z") });
    try {
      for (const [week, goals] of Object.entries(scenario.weeks)) {
        const path = "/api/weeks/" + week;
        const response = await f.request("member", path + "/plans", "POST", { version: 0, goals });
        assert.equal(response.status, 201, "Create weekly plan for " + scenario.name);
        if (week === scenario.reportDoneWeek) {
          const record: WeekRecord = await response.json();
          const plan = record.plans.at(-1)!;
          const update = await f.request("member", path + "/updates", "POST", {
            date: week, planVersion: plan.version, body: "",
            goalStatuses: plan.goals.map(goal => ({ goalId: goal.id, status: "done" })),
          });
          assert.equal(update.status, 201, "Post final report for " + scenario.name);
        }
      }
      const sections = scenario.objectives.map(objective => ({ ...draft.sections[0], objective }));
      const focus = await f.request("member", "/api/focuses", "POST", { ...draft, end: "2026-12-30", sections });
      assert.equal(focus.status, 201, "Create existing objectives for " + scenario.name);

      for (const kind of scenario.kinds) {
        let successes = 0;
        const reasons = new Set<string>();
        for (let i = 1; i <= repeats; i++) {
          const response = await f.request("member", "/api/weekly-lookback/directions", "POST", { kind });
          if (response.status !== 200) {
            reasons.add("HTTP " + response.status);
            console.log(scenario.name, kind ?? "any", i, "HTTP", response.status);
            continue;
          }
          const ideas: ObjectiveIdeas = await response.json();
          const failures = checkObjectiveIdeas(scenario.expected, ideas, kind);
          if (!failures.length) successes++;
          for (const reason of failures) reasons.add(reason);
          console.log(scenario.name, kind ?? "any", i, failures.join(", ") || "PASS", JSON.stringify(ideas.directions));
        }
        const majority = successes > repeats / 2;
        if (!majority) passed = false;
        rows.push(`| ${scenario.name} | ${kind ?? "any"} | ${successes}/${repeats} | ${majority ? "PASS" : "FAIL"} | ${[...reasons].join(". ") || "—"} |`);
      }
    } finally {
      await f.close();
    }
  }
  const markdown = [
    "## Weekly-history objective ideas", "",
    `**${passed ? "PASS" : "FAIL"}** · Each case requires a majority of ${repeats} Qwen responses.`, "",
    "| Scenario | Requested kind | Passed | Gate | Failed checks |",
    "| --- | --- | --- | --- | --- |",
    ...rows, "",
  ].join("\n");
  return { passed, markdown };
}

if (import.meta.main) {
  assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === String(repeats)),
    "The weekly-history benchmark uses five fixed repeats");
  const env = loadEvalEnvironment();
  assert.ok(env.qwenKey, "Configure the coach evaluation Qwen key");
  const primary = { url: env.gatewayUrl, key: env.qwenKey, model: "coding" };
  const model = createCoachProvider({ primary, fallback: primary, timeoutMs: 25000, cooldownMs: 60000 });
  const result = await runWeeklyHistoryBenchmark({
    async suggest(system, context, validate) {
      return validate(await model.primaryOnly(system, context));
    },
  });
  console.log(result.markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.markdown + "\n");
  if (!result.passed) process.exitCode = 1;
}
