import type { FocusDraftSection } from "../shared/focus.js";
import { sameAuthoredSection } from "./goal-targets.js";
import { AccessError } from "./membership.js";

function normalized(goal: string) {
  return goal.trim().replace(/\s+/g, " ").toLowerCase();
}

// A pure deletion retains the original order. Each saved item can account for
// only one remaining item, even when objective titles or goal texts repeat.
function retainedAfterRemoval<T>(saved: T[], next: T[], same: (a: T, b: T) => boolean) {
  let cursor = 0;
  return next.every(item => {
    while (cursor < saved.length && !same(saved[cursor]!, item)) cursor++;
    if (cursor === saved.length) return false;
    cursor++;
    return true;
  });
}

export function validateGoalWording(sections: FocusDraftSection[], saved: FocusDraftSection[] = []) {
  if (sections.length < saved.length && retainedAfterRemoval(saved, sections, sameAuthoredSection)) return;

  const unchanged = sections.map((section, i) => !!saved[i] && sameAuthoredSection(saved[i], section));
  const singleEdit = sections.length === saved.length && unchanged.filter(same => !same).length === 1;
  for (const [i, section] of sections.entries()) {
    if (unchanged[i] && sections.length >= saved.length) continue;
    const previous = saved[i];
    // Without objective IDs, an edit to one slot has an unambiguous source.
    // A rename to another saved title cannot establish that source.
    const retainsObjective = singleEdit && previous &&
      (previous.objective === section.objective || !saved.some(other => other.objective === section.objective));
    const before = retainsObjective ? previous.goals.map(normalized) : [];
    const goals = section.goals.map(normalized);
    if (goals.length < before.length && retainedAfterRemoval(before, goals, (a, b) => a === b)) continue;
    const first = new Map<string, number>();
    for (const [index, goal] of goals.entries()) {
      const match = first.get(goal);
      if (match === undefined) first.set(goal, index);
      else if (before[index] !== goal || before[match] !== goal)
        throw new AccessError(400, `Goal ${index + 1} repeats goal ${match + 1} in “${section.objective}”. Give each SMART goal distinct wording.`);
    }
  }
}
