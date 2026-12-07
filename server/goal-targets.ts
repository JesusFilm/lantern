import { maxGoalWordingLength, validFocusVersion } from "../shared/focus.js";
import { isDeepStrictEqual } from "node:util";
import type { FocusDraft, FocusDraftSection, PositionFocus, TargetMove } from "../shared/focus.js";
import { AccessError } from "./membership.js";

export interface GoalCommand {
  section: number;
  goal?: number;
  text?: string;
  targetDate?: string | null;
  timeZone?: string;
}

export function calendarDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= "1900-01-01" && value <= "9999-12-31" &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

// Clients predating time zone support can safely choose a date that is current anywhere.
export function currentGoalDay(now: Date, zone: unknown = "Pacific/Kiritimati"): string {
  if (typeof zone !== "string" || zone.length > 100) throw new AccessError(400, "Choose a valid time zone.");
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    throw new AccessError(400, "Choose a valid time zone.");
  }
}

export function requireGoalDate(choice: string | null | undefined, previous: string | null | undefined,
  start: string, end: string, today: string) {
  if (choice === undefined) throw new AccessError(400, "Choose a target date or select No target date.");
  if (choice !== null && (choice < start || choice > end || (choice !== previous && choice < today)))
    throw new AccessError(400, "Choose a target date today or later, within this position focus period.");
}

export function parseGoalCommand(body: unknown, section: string, goal?: string) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new AccessError(400, "Supply the saved version and goal changes.");
  const data = body as Record<string, unknown>;
  const { version, text, targetDate } = data;
  if (Object.keys(data).some(key => !["version", "text", "targetDate", "timeZone"].includes(key)) ||
      !validFocusVersion(version) ||
      (text === undefined && targetDate === undefined))
    throw new AccessError(400, "Supply the saved version and goal changes.");
  if ((goal === undefined || text !== undefined) &&
      (typeof text !== "string" || !text.trim() || text.length > maxGoalWordingLength))
    throw new AccessError(400, "Enter goal wording of at most 10,000 characters.");
  if ((goal === undefined || targetDate !== undefined) && targetDate !== null && !calendarDate(targetDate))
    throw new AccessError(400, "Choose a valid target date within the focus period.");
  const index = (value: string) => {
    if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
      throw new AccessError(400, "Choose an existing objective and goal.");
    return Number(value);
  };
  return { version, command: {
    section: index(section), goal: goal === undefined ? undefined : index(goal),
    text: typeof text === "string" ? text.trim() : undefined,
    targetDate: targetDate as string | null | undefined,
    timeZone: data.timeZone as string | undefined,
  } };
}

export function applyGoalCommand(current: PositionFocus, command: GoalCommand, now: Date): PositionFocus {
  const section = current.sections[command.section];
  if (!section) throw new AccessError(400, "Choose an existing objective.");
  const goal = command.goal ?? section.goals.length;
  const dates = section.goalTargetDates ?? [];
  const existing = dates.find(entry => entry.goal === goal);
  if (command.goal !== undefined && section.goals[goal] === undefined)
    throw new AccessError(400, "Choose an existing dated goal.");
  if (command.goal === undefined && goal >= 100)
    throw new AccessError(400, "An objective can have at most 100 goals.");
  const targetDate = command.targetDate === undefined ? existing?.targetDate : command.targetDate;
  if (targetDate === undefined && command.goal !== undefined && command.text === section.goals[goal])
    return current;
  requireGoalDate(targetDate, existing?.targetDate, current.start, current.end, currentGoalDay(now, command.timeZone));
  const goals = [...section.goals];
  if (command.text !== undefined) goals[goal] = command.text;
  const sections = [...current.sections];
  sections[command.section] = { ...section, goals, goalTargetDates: [
    ...dates.filter(entry => entry.goal !== goal), { goal, targetDate: targetDate! },
  ].sort((a, b) => a.goal - b.goal) };
  return { ...current, sections };
}

function validPosition(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 &&
    value.every(index => Number.isInteger(index) && index >= 0 && index < 100);
}

export function validTargetMoves(value: unknown): value is TargetMove[] {
  return Array.isArray(value) && value.length <= 10000 && value.every(move =>
    move && typeof move === "object" && !Array.isArray(move) &&
    Object.keys(move).every(key => key === "from" || key === "to") &&
    validPosition(move.from) && (move.to === null || validPosition(move.to)));
}

export function validTargetDates(value: unknown, goalCount: number, start: string, end: string) {
  if (!Array.isArray(value) || !value.length || value.length > goalCount) return false;
  let previous = -1;
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
        Object.keys(entry).some(key => key !== "goal" && key !== "targetDate") ||
        !Number.isInteger(entry.goal) || entry.goal <= previous || entry.goal >= goalCount ||
        (entry.targetDate !== null && (!calendarDate(entry.targetDate) || entry.targetDate < start || entry.targetDate > end))) return false;
    previous = entry.goal;
  }
  return true;
}

export function validGoalDateChanges(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 10000 && value.every(change =>
    change && typeof change === "object" && !Array.isArray(change) &&
    Object.keys(change).every(key => ["section", "goal", "targetDate"].includes(key)) &&
    validPosition([change.section, change.goal]) &&
    (change.targetDate === null || calendarDate(change.targetDate)));
}

function authoredSection({ kind, objective, goals, alignment }: FocusDraftSection) {
  return { kind, objective, goals, other: alignment?.other ?? false,
    initiatives: alignment?.initiatives.map(choice => choice.id) ?? [] };
}

export function sameAuthoredSection(a: FocusDraftSection, b: FocusDraftSection) {
  return isDeepStrictEqual(authoredSection(a), authoredSection(b));
}

// Resolve every date against the locked source version. Request metadata can
// echo the result, but can never supply the value of a new or moved date.
export function retainTargetDates(source: Pick<PositionFocus, "sections">, draft: FocusDraft): FocusDraftSection[] {
  const sources = new Map<string, string | null>();
  source.sections.forEach((section, sectionIndex) => {
    for (const { goal, targetDate } of section.goalTargetDates ?? [])
      sources.set([sectionIndex, goal].join(","), targetDate);
  });
  const { targetMoves } = draft;
  let expected = source.sections.map(section => section.goalTargetDates);
  if (targetMoves !== undefined) {
    expected = draft.sections.map(() => undefined);
    const destinations = new Set<string>();
    for (const { from, to } of targetMoves) {
      const date = sources.get(from.join(","));
      if (date === undefined) throw new AccessError(400, "Map each dated source goal exactly once.");
      sources.delete(from.join(","));
      if (!to) continue;
      const [section, goal] = to;
      const destination = to.join(",");
      if (draft.sections[section]?.goals[goal] === undefined || destinations.has(destination))
        throw new AccessError(400, "Choose a unique existing destination for each retained date.");
      destinations.add(destination);
      (expected[section] ??= []).push({ goal, targetDate: date });
    }
    if (sources.size) throw new AccessError(400, "Map each dated source goal exactly once.");
    for (const entries of expected) entries?.sort((a, b) => a.goal - b.goal);
  } else if (sources.size && (source.sections.length !== draft.sections.length ||
    !source.sections.every((section, i) => sameAuthoredSection(section, draft.sections[i]!)))) {
    throw new AccessError(409, "This edit changes objectives with saved target dates. Reopen the focus to choose which goals to keep.");
  }
  return draft.sections.map(({ goalTargetDates, ...section }, i) => {
    const dates = expected[i];
    if (goalTargetDates !== undefined && !isDeepStrictEqual(goalTargetDates, dates))
      throw new AccessError(400, "Saved target dates can only be changed in the dated goal editor.");
    if (!draft.goalDateChanges?.length && dates?.some(entry => entry.targetDate !== null && (entry.targetDate < draft.start || entry.targetDate > draft.end)))
      throw new AccessError(400, "Choose a focus period that includes all retained target dates.");
    return dates?.length ? { ...section, goalTargetDates: dates } : section;
  });
}
