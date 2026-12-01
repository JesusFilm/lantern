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
  goalTargetDates?: Array<{ goal: number; targetDate: string }>;
  alignment?: ObjectiveAlignment;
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
export interface FocusDraft {
  targetMoves?: TargetMove[];
  title: string;
  start: string;
  end: string;
  sections: FocusDraftSection[];
}
export interface PositionFocus extends Omit<FocusDraft, "sections" | "targetMoves"> {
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
