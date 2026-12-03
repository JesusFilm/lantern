import type { GoalStatus, GoalVisibility } from "./weekly.js";

export interface HistoryGoal {
  week: string;
  id: string;
  title: string;
  detail: string;
  visibility: GoalVisibility;
  completed: boolean;
  status: GoalStatus | null;
  reported: string | null;
}

export interface WeeklyLookback {
  revision: string;
  goals: HistoryGoal[];
}

export interface HistoryDirection {
  wording: string;
  sources: string[];
}
