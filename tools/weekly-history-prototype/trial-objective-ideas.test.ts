import assert from "node:assert/strict";
import test from "node:test";
import type { HistoryGoal } from "../../shared/weekly-lookback.js";
import { runWeeklyHistoryBenchmark } from "./trial-objective-ideas.js";

test("each weekly-history case needs its own majority at the shipped HTTP endpoint", async () => {
  const calls = new Map<string, number>();
  const result = await runWeeklyHistoryBenchmark({
    async suggest(_system, context, validate) {
      const { goals, kind, existingObjectives }: {
        goals: HistoryGoal[]; kind?: string; existingObjectives: string[];
      } = JSON.parse(context);
      const closed = goals.find(goal => goal.status === "done");
      if (closed) {
        assert.match(closed.detail, /ended|closed/i);
        assert.equal(new Set(goals.map(g => g.week)).size, 2);
        assert.ok(closed.reported);
      }
      const mixed = goals.some(g => g.title === "Archive old screenshots");
      const name = mixed ? "mixed " + (kind ?? "any") : closed ? "closed thread" :
        existingObjectives.some(s => s.startsWith("Find accessibility")) ? "covered" : "one-off";
      const count = (calls.get(name) ?? 0) + 1;
      calls.set(name, count);
      if (closed && count <= 2) return validate({ directions: [{
        wording: "Continue the accessibility review for the pilot",
        why: "The final audit covered keyboard navigation and contrast.", sources: [closed.id],
      }] });
      if (!mixed || count > (kind ? 2 : 3)) return validate({ directions: [] });
      return validate({ directions: [{
        wording: "Find accessibility barriers across Lantern pages",
        why: "Your plans include checking keyboard navigation and reviewing contrast.",
        sources: goals.filter(g => /screen reader|colour contrast/i.test(g.title)).map(g => g.id),
      }] });
    },
  });
  assert.deepEqual(Object.fromEntries(calls), {
    "mixed any": 5, "mixed normal": 5, covered: 5, "one-off": 5, "closed thread": 5,
  });
  assert.equal(result.passed, false);
  assert.match(result.markdown, /mixed.*any.*3\/5.*PASS/i);
  assert.match(result.markdown, /mixed.*normal.*2\/5.*FAIL/i);
  assert.match(result.markdown, /closed.*3\/5.*PASS.*Expected no suggestions/i);
});
