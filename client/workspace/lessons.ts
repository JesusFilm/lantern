import { exampleGoalDates } from "./focusDate.js";

// Instructional content, kept separate from layout and user documents. Built on
// each read so the Time-bound example date follows today in a long-open session.
export function lessons(): Record<"Objectives" | "SMART goals", string[][]> {
  // Matches the second goal of the Single Example, which this lesson previews.
  const [, timeBoundDate] = exampleGoalDates();
  return {
    Objectives: [
      [
        "Purpose",
        "Describe the change you want",
        "An objective explains the outcome your work should create, not just the activity you will do. It helps you decide which work matters.",
        "Activity → Change",
        "Hold more meetings.",
        "Help new team members find the information they need to begin their work.",
        "The stronger version describes a useful result for people.",
      ],
      [
        "Define it",
        "Name who benefits and how",
        "Write one clear sentence: who will benefit, what will improve, and why that matters. Keep detailed targets for your goals.",
        "People → Outcome → Purpose",
        "Improve everything for everyone.",
        "Help new team members find essential information so they can begin their work with confidence.",
        "A defined audience and outcome make the objective easier to act on.",
      ],
      [
        "Check it",
        "Keep the objective focused",
        "Choose an outcome you can influence and that supports your role. If it contains several unrelated outcomes, separate them.",
        "One outcome → Focused work",
        "Improve onboarding, organise events and rebuild the website.",
        "Make essential onboarding information easier for new team members to find.",
        "One outcome makes it easier to choose relevant SMART goals.",
      ],
    ],
    "SMART goals": [
      [
        "S",
        "Specific",
        "Say exactly what you will do and what it applies to. A clear action turns the objective into work you can recognise.",
        "Vague → Concrete",
        "Make onboarding better.",
        "Create a one-page checklist covering the five essential onboarding tasks.",
        "The action and deliverable are explicit.",
      ],
      [
        "M",
        "Measurable",
        "Describe evidence that will tell you whether the goal is met. Use a count, a quality check or a result you can observe.",
        "Action → Evidence",
        "Make the checklist easy to use.",
        "Test the checklist with five new team members; at least four can find all five tasks without help.",
        "You can check the outcome instead of guessing whether it is better.",
      ],
      [
        "A",
        "Achievable",
        "Check the time, resources and support available. A useful goal stretches you without depending on an unrealistic promise.",
        "Scope ↔ Capacity",
        "Replace every department’s onboarding process this week.",
        "Pilot one checklist with five new team members, using two agreed work sessions and help from the onboarding lead.",
        "The smaller scope and agreed support make delivery plausible. Confirm that capacity together.",
      ],
      [
        "R",
        "Relevant",
        "Show how the goal contributes to your objective. A measurable activity can still be the wrong work.",
        "Goal → Objective",
        "Redesign the team’s social-event poster.",
        "Test whether new team members can find their onboarding tasks using the checklist.",
        "This directly supports the objective of finding essential onboarding information.",
      ],
      [
        "T",
        "Time-bound",
        "Set a clear completion date or period. Agree timing that fits the work rather than adding an arbitrary deadline.",
        "Start ───── Finish",
        "Test the checklist soon.",
        `By ${timeBoundDate}, test the checklist with five new team members and record the results.`,
        "A clear finish point lets you plan the work and review progress.",
      ],
    ],
  };
}
