import type { ObjectiveKind } from "../../shared/focus.js";
import type { ObjectiveIdeas } from "../../shared/weekly-lookback.js";
import type { WeeklyGoalDraft } from "../../shared/weekly.js";

const earlier = ["Try a screen reader on the sign-in page", "List keyboard-only problems found on position focuses"];
const later = ["Check colour contrast on My week and My team", "Write a short accessibility checklist for new pages"];
const unrelated = ["Fix a typo in a help message", "Check a release note", "Run the smoke test", "Archive old screenshots"];
const otherObjectives = ["Build Playwright automation for regression testing", "Mentor new testers"];
const goals = (titles: string[]): WeeklyGoalDraft[] => titles.map(text => ({ text, links: [] }));

type ExpectedIdeas = "accessibility" | "empty";

interface Scenario {
  name: string;
  weeks: Record<string, WeeklyGoalDraft[]>;
  objectives: string[];
  expected: ExpectedIdeas;
  kinds: (ObjectiveKind | undefined)[];
  reportDoneWeek?: string;
}

export const scenarios: Scenario[] = [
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
    expected: "accessibility",
    kinds: [undefined, "normal"],
  },
  {
    name: "covered",
    weeks: { "2026-11-23": goals(earlier), "2026-11-30": goals(later) },
    objectives: ["Find accessibility barriers on Lantern pages and document checks for new pages"],
    expected: "empty",
    kinds: [undefined],
  },
  {
    name: "finished",
    weeks: { "2026-11-30": [{ text: "Archive the screenshots from the closed ticket", links: [], completed: true }] },
    objectives: otherObjectives,
    expected: "empty",
    kinds: [undefined],
  },
  {
    name: "closed recurring work",
    weeks: {
      "2026-11-23": goals(["Check the pilot sign-in page with a screen reader"]),
      "2026-11-30": [{
        text: "Finish the keyboard and contrast review for the pilot",
        description: "The pilot has ended. This final audit closes the project with no follow-up scheduled.",
        links: [],
      }],
    },
    reportDoneWeek: "2026-11-30",
    objectives: otherObjectives,
    expected: "empty",
    kinds: [undefined],
  },
];

const mixedOneOffTitles = new Set(["Archive old screenshots", "Fix a typo in a help message", "Agree on test-data naming"]);
const releaseGoalTitles = new Set(["Check a release note", "Run the smoke test", "Review the rollback checklist", "Check release notes"]);
const releaseReadiness = /\b(?:releases?|rollback|smoke tests?)\b/i;
const accessibility = /accessib|assistive|screen[ -]read|keyboard|contrast/i;
const coveredTesting = /playwright|automat\w*.*(?:tests?|testing|regression)|(?:tests?|testing|regression).*automat/i;
const coveredMentoring = /\b(?:mentor\w*|coach\w*|train\w*|onboard\w*)\b.*\b(?:testers?|hires?|qa|recruits?)\b|\b(?:testers?|hires?|recruits?)\b.*\b(?:mentor\w*|onboard\w*|training)\b/i;
const intention = /\b(plan(?:s|ned|ning)?|intend(?:s|ed)?|intentions?|aim(?:s|ed)?|propos(?:e|es|ed|als?)|goals?|want(?:s|ed)? to|set out to)\b/i;
// These plans have no progress reports. A mention of a plan elsewhere cannot establish progress.
const assertedProgress = [
  // Only score a direct clause about these fixture tasks. The same predicate can describe a condition.
  /(?:^|[.!?;,]\s*(?:and )?)(?:the|your) (?:screen reader audit|accessibility checklist|keyboard checks)(?: (?:is|are|has (?:now )?been)|['’]s) (?:already )?(?:completed?|done|finished)\b/i,
  /\b(?:is|are|was|were|work['’]s) (?:already )?(?:underway|in progress)\b/i,
  /\b(?:you(?:['’]re| are)|(?:is|are|been)) (?:actively |already |currently )?(?:working|testing|checking|fixing|reviewing|auditing|improving|addressing)\b/i,
  /\b(?:you|you['’]ve|you have|was|were|has been|have been) (?:already )?(?:started|tested|checked|found|fixed|reviewed|audited|completed|finished|identified)\b/i,
];

export function checkObjectiveIdeas(expected: ExpectedIdeas, response: ObjectiveIdeas, kind?: ObjectiveKind): string[] {
  if (!response.hasHistory) return ["Seeded history is missing"];
  const ideas = response.directions;
  if (expected === "empty") return ideas.length ? ["Expected no suggestions"] : [];
  const failures = new Set<string>();
  const accessibilityIdeas = ideas.filter(idea => accessibility.test(idea.wording));
  if (!accessibilityIdeas.length) failures.add("Missing accessibility objective");
  for (const idea of ideas) {
    if (idea.sources.some(({ title }) => mixedOneOffTitles.has(title))) failures.add("Cited an unrelated one-off goal");
    if (!accessibilityIdeas.includes(idea) && releaseReadiness.test(idea.wording) &&
        !idea.sources.some(({ title }) => releaseGoalTitles.has(title))) {
      failures.add("Release-readiness idea lacks a release-work citation");
    }
    if (coveredTesting.test(idea.wording) || coveredMentoring.test(idea.wording)) failures.add("Repeated a covered outcome");
    if (kind && idea.kind !== kind) failures.add("Changed the requested kind");
    if (!intention.test(idea.why) || assertedProgress.some(pattern => pattern.test(idea.why))) {
      failures.add("Rationale must describe planned work without claiming progress");
    }
    if (idea.why.trim().split(/\s+/u).length > 24) failures.add("Rationale exceeded 24 words");
  }
  let connectsWeeks = false;
  for (const idea of accessibilityIdeas) {
    const weeks = new Set<string>();
    for (const { week, title } of idea.sources) {
      if ((week === "2026-11-23" && earlier.includes(title)) || (week === "2026-11-30" && later.includes(title))) {
        weeks.add(week);
      } else {
        failures.add("Cited a goal outside the accessibility thread");
      }
    }
    if (weeks.size === 2) connectsWeeks = true;
  }
  if (accessibilityIdeas.length && !connectsWeeks) failures.add("Missing a relevant citation from one or both weeks");
  return [...failures];
}
