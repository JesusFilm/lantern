import type { InitiativeAppearance } from "./initiative-appearance.js";

export interface ObjectiveAlignment {
  initiatives: Array<{ id: string; name: string; appearance?: InitiativeAppearance }>;
  other: boolean;
}
export type ObjectiveKind = "normal" | "personal-development" | "leadership";
export interface FocusSection {
  kind: ObjectiveKind;
  objective: string;
  goals: string[];
  goalTargetDates?: Array<{ goal: number; targetDate: string | null }>;
  alignment?: ObjectiveAlignment;
}
export function goalTargetDate(section: Pick<FocusSection, "goalTargetDates"> | undefined, goal: number | undefined) {
  return section?.goalTargetDates?.find(entry => entry.goal === goal)?.targetDate;
}

// Older coached drafts prefill a date. Use the focus end only as a fallback.
export function provisionalGoalDate(suggestion: string | undefined, focusEnd: string, today: string) {
  if (suggestion && suggestion >= today) return suggestion;
  return focusEnd >= today ? focusEnd : today;
}

// A saved deadline may stay on its goal after it passes. Only a new choice
// depends on the member's local day, independently of the focus period.
export function goalDateError(value: string | null | undefined, saved: string | null | undefined,
  today: string, required = true) {
  if (value === null) return "";
  if (!value) return required ? "Choose a target date or select No target date." : "";
  return value !== saved && value < today ? "Choose a target date today or later." : "";
}

export const maxGoalWordingLength = 10000;
export const blankTitleMessage = "Enter a document title.";
export const pastEndDateMessage = "Choose an end date of today or later.";

export function validFocusVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// Member intent contains no historical labels or appearance.
export interface ObjectiveAlignmentChoice {
  initiatives: Array<{ id: string }>;
  other: boolean;
}
export interface FocusDraftSection extends Omit<FocusSection, "alignment"> {
  alignment?: ObjectiveAlignmentChoice;
}
export interface TargetMove {
  from: [number, number];
  to: [number, number] | null;
}
export interface GoalDateChange {
  section: number;
  goal: number;
  targetDate: string | null;
}
export interface FocusDraft {
  goalDateChanges?: GoalDateChange[];
  timeZone?: string;
  targetMoves?: TargetMove[];
  title: string;
  start: string;
  end: string;
  sections: FocusDraftSection[];
}
export interface PositionFocus extends Omit<FocusDraft, "sections" | "targetMoves" | "goalDateChanges" | "timeZone"> {
  sections: FocusSection[];
  id: string;
  version: number;
  updatedAt: string;
  status: "draft" | "confirmed";
  // Server-derived review state; absent on historical snapshots.
  latestRequestedVersion?: number | null;
  confirmedAt: string | null;
  confirmedBy: { id: string; name: string } | null;
}

export interface FocusMember {
  id: string;
  name: string;
  email: string;
}
export interface MemberFocusList {
  member: FocusMember;
  focuses: PositionFocus[];
}
export interface MemberFocusDetail {
  member: FocusMember;
  focus: PositionFocus;
}
