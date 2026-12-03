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

export type IdeaInitiative = Pick<import("./direction.js").StrategicInitiative,"id"|"name"|"description">;

export interface HistoryDirection {
  kind?: import("./focus.js").ObjectiveKind;
  initiative?: Pick<IdeaInitiative,"id"|"name">;
  wording: string;
  why: string;
  sources: Pick<HistoryGoal,"week" | "title">[];
}

export interface ObjectiveIdeas {
  hasHistory: boolean;
  directions: HistoryDirection[];
}
