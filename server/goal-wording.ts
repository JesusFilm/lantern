import type { FocusDraftSection } from "../shared/focus.js";
import { isDeepStrictEqual } from "node:util";
import { sameAuthoredSection } from "./goal-targets.js";
import { AccessError } from "./membership.js";

// Guide with AI stores its selected date as this English prefix in the goal.
// Dates mentioned elsewhere and other deadline phrases are part of the wording.
const months = "january february march april may june july august september october november december".split(" ");
const coachDatePrefix = /^by ([1-9]\d?) ([a-z]+) ([1-9]\d{3}), (?=\S)/;

function wording(goal: string) {
  const normalized = goal.trim().replace(/\s+/g, " ").toLowerCase();
  const prefix = normalized.match(coachDatePrefix);
  if (!prefix) return normalized;
  const month = months.indexOf(prefix[2]!);
  const day = Number(prefix[1]);
  if (month < 0 || new Date(Date.UTC(Number(prefix[3]), month, day)).getUTCDate() !== day) return normalized;
  return normalized.slice(prefix[0].length);
}

export function sourceObjectives(saved: FocusDraftSection[], next: FocusDraftSection[]) {
  // Drafts have no persistent objective IDs. Reserve unchanged sections first,
  // including sections shifted by removal or reordering. Consume each only once.
  const unused = new Set(saved);
  const exact = next.map(section => {
    const candidates = [...unused].filter(candidate => sameAuthoredSection(candidate, section));
    const original = candidates.find(candidate => isDeepStrictEqual(candidate.goalTargetDates, section.goalTargetDates)) ?? candidates[0];
    if (original) unused.delete(original);
    return original;
  });
  if (exact.every(Boolean)) return exact;

  // When rows are also edited, a shifted exact match could be a new copy in
  // a different like-titled objective. Match unchanged slots before using names.
  const sources = next.map((section, i) =>
    saved[i] && sameAuthoredSection(saved[i], section) ? saved[i] : undefined);
  const available = new Set(saved);
  for (const source of sources) if (source) available.delete(source);
  const unmatched = next.filter((_, i) => !sources[i]);
  for (const [i, section] of next.entries()) {
    if (sources[i]) continue;
    const candidates = [...available].filter(candidate => candidate.objective === section.objective);
    if (candidates.length !== 1 || unmatched.filter(other => other.objective === section.objective).length !== 1) continue;
    const original = candidates[0]!;
    if (original === saved[i] || sameAuthoredSection(original, section)) {
      sources[i] = original;
      available.delete(original);
    }
  }
  // A single in-place edit can rename an objective or share a sibling's title.
  // Multiple unidentifiable replacements must meet today's uniqueness rule.
  if (saved.length === next.length && available.size === 1) {
    const missing = sources.findIndex(source => !source);
    if (missing >= 0 && available.has(saved[missing]!)) sources[missing] = saved[missing];
  }
  return sources;
}

export function validateGoalWording(sections: FocusDraftSection[], saved: FocusDraftSection[] = []) {
  let sources: ReturnType<typeof sourceObjectives> | undefined;
  for (const [i, section] of sections.entries()) {
    const groups = new Map<string, number[]>();
    for (const [index, goal] of section.goals.entries()) {
      const key = wording(goal);
      const positions = groups.get(key);
      if (positions) positions.push(index);
      else groups.set(key, [index]);
    }
    for (const [key, positions] of groups) {
      if (positions.length < 2) continue;
      sources ??= sourceObjectives(saved, sections);
      const existingCount = sources[i]?.goals.filter(goal => wording(goal) === key).length ?? 0;
      if (positions.length > existingCount) {
        const repeat = positions[Math.max(1, existingCount)]!;
        throw new AccessError(400, `Goal ${repeat + 1} repeats goal ${positions[0]! + 1} in “${section.objective}”. Give each SMART goal distinct wording.`);
      }
    }
  }
}
