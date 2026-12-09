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

export const objectiveTypeWorkshop = {
  title: "Choose an objective type",
  introduction: "The same workshop can serve three purposes. When planning your focus with your career lead, ask what you want to review afterward.",
  examples: [
    {
      kind: "normal",
      example: "I’ll facilitate a workshop so the team can agree on a launch plan.",
      question: "Did the team agree on a plan it can use?",
    },
    {
      kind: "personal-development",
      example: "I’ll practise inviting quieter teammates into the workshop discussion so we hear their concerns before we agree on the launch plan.",
      question: "Whose concerns did you bring into the discussion, and what would you do differently next time?",
    },
    {
      kind: "leadership",
      example: "My manager asked me to coach a teammate to lead the next workshop.",
      question: "How did the coaching help your teammate lead the workshop?",
    },
  ],
  closing: "You can have a complete focus with contribution objectives alone.",
} as const;
