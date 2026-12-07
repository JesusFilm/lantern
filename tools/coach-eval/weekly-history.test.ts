import assert from "node:assert/strict";
import test from "node:test";
import type { HistoryDirection } from "../../shared/weekly-lookback.js";
import { checkObjectiveIdeas } from "../weekly-history-prototype/objective-idea-scenarios.js";

const idea: HistoryDirection = {
  wording: "Help people use Lantern pages with assistive technology",
  why: "Your plans include keyboard testing and checking page contrast.",
  kind: "normal",
  sources: [
    { week: "2026-11-23", title: "Try a screen reader on the sign-in page" },
    { week: "2026-11-30", title: "Check colour contrast on My week and My team" },
  ],
};

test("mixed plans require an uncovered accessibility outcome and only relevant dated evidence", () => {
  const check = (directions: HistoryDirection[]) =>
    checkObjectiveIdeas("accessibility", { hasHistory: true, directions }, "normal");
  assert.deepEqual(check([idea]), []);
  for (const directions of [
    [],
    [{ ...idea, sources: idea.sources.slice(0, 1) }],
    [{ ...idea, sources: [...idea.sources, { week: "2026-11-23", title: "Archive old screenshots" }] }],
    [{ ...idea, sources: [...idea.sources, { ...idea.sources[0]!, week: "2026-11-30" }] }],
    [idea, { ...idea, wording: "Coach new QA hires as they learn testing" }],
    [{ ...idea, wording: "Mentor new testers in keyboard accessibility" }],
    [{ ...idea, kind: "leadership" as const }],
  ]) assert.ok(check(directions).length, JSON.stringify(directions));
});

test("plan-only evidence allows intentions and rejects claims of progress or completion", () => {
  const rationale = (why: string) => checkObjectiveIdeas("accessibility", {
    hasHistory: true, directions: [{ ...idea, why }],
  });
  for (const why of [
    "You planned to check keyboard access and contrast across pages.",
    "Your weekly goals aim to find keyboard and contrast issues.",
    "The proposed checks would help identify accessibility barriers.",
    "The plans include testing sign-in and reviewing contrast.",
    "You planned to get keyboard testing underway and check contrast.",
  ]) assert.deepEqual(rationale(why), [], why);
  for (const why of [
    "You are testing pages and fixing accessibility barriers.",
    "Your plans show you have already tested sign-in and reviewed contrast.",
    "Your planned checks are underway across the product.",
    "You checked keyboard access and now plan to review colour contrast.",
    "The keyboard review was completed and contrast checks are planned.",
    "You planned to review the contrast on each page and check the navigation with a keyboard and a screen reader before starting the next round of checks.",
  ]) assert.ok(rationale(why).length, why);
});

test("a distinct release-readiness idea may accompany the required accessibility idea", () => {
  const release: HistoryDirection = {
    wording: "Help the team prepare clear release notes and checklists",
    why: "The plans call for checking release notes and reviewing the rollback checklist.",
    sources: [
      { week: "2026-11-23", title: "Check a release note" },
      { week: "2026-12-07", title: "Review the rollback checklist" },
    ],
  };
  const check = (...directions: HistoryDirection[]) => checkObjectiveIdeas("accessibility", { hasHistory: true, directions });
  assert.deepEqual(check(release, idea), []);
  assert.ok(check(release).includes("Missing accessibility objective"));
  assert.ok(check(idea, { ...release, wording: "Train new QA hires to review releases" }).includes("Repeated a covered outcome"));
});

test("the covered and finished controls require seeded history and an empty picker", () => {
  assert.deepEqual(checkObjectiveIdeas("empty", { hasHistory: true, directions: [] }), []);
  assert.ok(checkObjectiveIdeas("empty", { hasHistory: false, directions: [] }).length);
  assert.ok(checkObjectiveIdeas("empty", { hasHistory: true, directions: [idea] }).length);
});
