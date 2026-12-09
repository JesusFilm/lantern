import type { ObjectiveKind } from "./focus.js";

export const objectiveTypes: Record<
  ObjectiveKind,
  { label: string; description: string }
> = {
  normal: {
    label: "Contribution",
    description:
      "Choose this for an outcome your work will deliver for the mission.",
  },
  "personal-development": {
    label: "Personal development (optional)",
    description:
      "Choose a skill you want to build. How could you use it in your work to help your team, strengthen your organisation or advance its mission?",
  },
  leadership: {
    label: "Leadership assignment (optional)",
    description:
      "Choose this for a leadership development assignment your manager has asked you to take on.",
  },
};
