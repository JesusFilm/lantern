import { exampleGoalDates } from "./focusDate.js";

export const startHere = {
  gettingStarted: "Start with one objective and one or two goals. Personal and leadership development are optional.",
  initiatives: "When editing an objective, choose all the initiatives it supports, or Other if none fit.",
  draftVisibility: "Saved drafts, including personal development objectives and leadership assignments, are visible to you and your career lead so you can discuss work in progress.",
  personalDevelopment: "Personal development means your own growth, not private goals. It can extend beyond immediate work tasks, but happens in work time and should support your career. Your career lead provides input and agrees these goals with you.",
} as const;

export interface GuideLesson {
  label: string;
  title: string;
  guidance: string;
  comparison: string;
  weakExample: string;
  strongExample: string;
  explanation: string;
  weakReason: string;
  strongReason: string;
}

// Instructional content, kept separate from layout and user documents. Built on
// each read so the Time-bound example date follows today in a long-open session.
export function lessons(): Record<"Objectives" | "SMART goals", GuideLesson[]> {
  // Matches the second goal of the Single Example, which this lesson previews.
  const [, timeBoundDate] = exampleGoalDates();
  return {
    Objectives: [
      {
        label: "Purpose",
        title: "Describe the change you want",
        guidance: "An objective explains the outcome your work should create, not just the activity you will do. It helps you decide which work matters.",
        comparison: "Activity → Change",
        weakExample: "Hold more meetings.",
        strongExample: "Help new team members find the information they need to begin their work.",
        explanation: "The stronger version describes a useful result for people.",
        weakReason: "Activity without an outcome",
        strongReason: "A useful outcome for people",
      },
      {
        label: "Define it",
        title: "Name who benefits and how",
        guidance: "Write one clear sentence: who will benefit, what will improve, and why that matters. Keep detailed targets for your goals.",
        comparison: "People → Outcome → Purpose",
        weakExample: "Improve everything for everyone.",
        strongExample: "Help new team members find essential information so they can begin their work with confidence.",
        explanation: "A defined audience and outcome make the objective easier to act on.",
        weakReason: "Audience and outcome unclear",
        strongReason: "A defined audience and benefit",
      },
      {
        label: "Check it",
        title: "Keep the objective focused",
        guidance: "Choose an outcome you can influence and that supports your role. If it contains several unrelated outcomes, separate them.",
        comparison: "One outcome → Focused work",
        weakExample: "Improve onboarding, organise events and rebuild the website.",
        strongExample: "Make essential onboarding information easier for new team members to find.",
        explanation: "One outcome makes it easier to choose relevant SMART goals.",
        weakReason: "Too many unrelated outcomes",
        strongReason: "One focused outcome",
      },
    ],
    "SMART goals": [
      {
        label: "S",
        title: "Specific",
        guidance: "Say exactly what you will do and what it applies to. A clear action turns the objective into work you can recognise.",
        comparison: "Vague → Concrete",
        weakExample: "Make onboarding better.",
        strongExample: "Create a one-page checklist covering the five essential onboarding tasks.",
        explanation: "The action and deliverable are explicit.",
        weakReason: "Action is vague",
        strongReason: "A concrete action and deliverable",
      },
      {
        label: "M",
        title: "Measurable",
        guidance: "Describe evidence that will tell you whether the goal is met. Use a count, a quality check or a result you can observe.",
        comparison: "Action → Evidence",
        weakExample: "Make the checklist easy to use.",
        strongExample: "Test the checklist with five new team members; at least four can find all five tasks without help.",
        explanation: "You can check the outcome instead of guessing whether it is better.",
        weakReason: "Success cannot be checked",
        strongReason: "An observable success measure",
      },
      {
        label: "A",
        title: "Achievable",
        guidance: "Check the time, resources and support available. A useful goal stretches you without depending on an unrealistic promise.",
        comparison: "Scope ↔ Capacity",
        weakExample: "Replace every department’s onboarding process this week.",
        strongExample: "Pilot one checklist with five new team members, using two agreed work sessions and help from the onboarding lead.",
        explanation: "The smaller scope and agreed support make delivery plausible. Confirm that capacity together.",
        weakReason: "Scope exceeds likely capacity",
        strongReason: "A manageable pilot with support",
      },
      {
        label: "R",
        title: "Relevant",
        guidance: "Show how the goal contributes to your objective. A measurable activity can still be the wrong work.",
        comparison: "Goal → Objective",
        weakExample: "Redesign the team’s social-event poster.",
        strongExample: "Test whether new team members can find their onboarding tasks using the checklist.",
        explanation: "This directly supports the objective of finding essential onboarding information.",
        weakReason: "Does not support this objective",
        strongReason: "Directly supports the objective",
      },
      {
        label: "T",
        title: "Time-bound",
        guidance: "Set a clear completion date or period. Agree timing that fits the work rather than adding an arbitrary deadline.",
        comparison: "Start ───── Finish",
        weakExample: "Test the checklist soon.",
        strongExample: `By ${timeBoundDate}, test the checklist with five new team members and record the results.`,
        explanation: "A clear finish point lets you plan the work and review progress.",
        weakReason: "No completion date",
        strongReason: "A clear completion date",
      },
    ],
  };
}
