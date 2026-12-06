// Opt-in live trial for #320. See the weekly history prototype README.
import assert from "node:assert/strict";
import { loadEvalEnvironment } from "../coach-eval/env.js";
import { createCoachProvider, type CoachProvider } from "../../server/coach-provider.js";
import { coachingFixture, draft } from "../../server/coach-test-support.js";
import type { ObjectiveIdeas } from "../../shared/weekly-lookback.js";
import type { WeeklyGoalDraft } from "../../shared/weekly.js";

const earlier = ["Try a screen reader on the sign-in page", "List keyboard-only problems found on position focuses"];
const later = ["Check colour contrast on My week and My team", "Write a short accessibility checklist for new pages"];
const unrelated = ["Fix a typo in a help message", "Check a release note", "Run the smoke test", "Archive old screenshots"];
const otherObjectives = ["Build Playwright automation for regression testing", "Mentor new testers"];
const goals = (titles: string[]): WeeklyGoalDraft[] => titles.map(text => ({ text, links: [] }));

interface Scenario {
  name: string;
  weeks: Record<string, WeeklyGoalDraft[]>;
  objectives: string[];
  expectAccessibility: boolean;
}

const scenarios: Scenario[] = [
  {
    name: "mixed",
    weeks: {
      "2026-11-23": goals([...earlier, ...unrelated]),
      "2026-11-30": goals(later),
      "2026-12-07": [
        ...goals(["Review the rollback checklist", "Check release notes", "Walk a new tester through the checklist"]),
        { text: "Agree on test-data naming", links: [], visibility: "private" },
      ],
    },
    objectives: otherObjectives,
    expectAccessibility: true,
  },
  {
    name: "covered",
    weeks: { "2026-11-23": goals(earlier), "2026-11-30": goals(later) },
    objectives: ["Find accessibility barriers on Lantern pages and document checks for new pages"],
    expectAccessibility: false,
  },
  {
    name: "finished",
    weeks: { "2026-11-30": [{ text: "Archive the screenshots from the closed ticket", links: [], completed: true }] },
    objectives: otherObjectives,
    expectAccessibility: false,
  },
];

const repeats = Number(process.argv[2] ?? 3);
assert.ok(Number.isSafeInteger(repeats) && repeats > 0, "Supply a positive repeat count");
const env = loadEvalEnvironment();
assert.ok(env.qwenKey, "Configure the local coach evaluation gateway");
const primary = { url: env.gatewayUrl, key: env.qwenKey, model: "coding" };
const model = createCoachProvider({ primary, fallback: primary, timeoutMs: 25000, cooldownMs: 60000 });
const provider: CoachProvider = {
  async suggest(system, context, validate) {
    return validate(await model.primaryOnly(system, context));
  },
};

let failures = 0;
for (const scenario of scenarios) {
  const f = await coachingFixture(provider, undefined, { now: () => new Date("2026-12-06T21:42:00Z") });
  try {
    for (const [week, entries] of Object.entries(scenario.weeks)) {
      const response = await f.request("member", "/api/weeks/" + week + "/plans", "POST", { version: 0, goals: entries });
      assert.equal(response.status, 201);
    }
    const sections = scenario.objectives.map(objective => ({ ...draft.sections[0], objective }));
    const focus = await f.request("member", "/api/focuses", "POST", { ...draft, end: "2026-12-30", sections });
    assert.equal(focus.status, 201);

    for (let i = 1; i <= repeats; i++) {
      for (const kind of scenario.expectAccessibility ? [undefined, "normal"] : [undefined]) {
        const response = await f.request("member", "/api/weekly-lookback/directions", "POST", { kind });
        if (response.status !== 200) {
          failures++;
          console.log(scenario.name, kind ?? "any", i, "FAIL", "HTTP", response.status);
          continue;
        }
        const { hasHistory, directions }: ObjectiveIdeas = await response.json();
        assert.equal(hasHistory, true);
        const pass = scenario.expectAccessibility ? directions.some(idea =>
          /accessib|assistive|screen reader|keyboard|contrast/i.test(idea.wording) &&
          idea.sources.some(s => s.week === "2026-11-23" && earlier.includes(s.title)) &&
          idea.sources.some(s => s.week === "2026-11-30" && later.includes(s.title)) &&
          (!kind || idea.kind === kind)
        ) : directions.length === 0;
        if (!pass) failures++;
        console.log(scenario.name, kind ?? "any", i, pass ? "PASS" : "FAIL", JSON.stringify(directions));
      }
    }
  } finally {
    await f.close();
  }
}
assert.equal(failures, 0, "Live objective-idea trials that missed their expected outcome");
