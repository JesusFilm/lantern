import { coachContextLimits, type CoachCheckpoint, type CoachSuggestion } from "../../shared/coach.js";
import type { ObjectiveKind } from "../../shared/focus.js";
import { validateCheckpoint } from "../../server/coach-contract.js";
import type { Scenario } from "./scenarios.js";
import type {
  CoachCall,
  CoachStage,
  FlowStep,
  GoalPlan,
  Member,
  ObjectiveScreen,
  Outcome,
  Turn,
} from "./types.js";

/**
 * Replays the guided authoring flow in client/workspace/ObjectiveEditor.tsx on main:
 * Your work → up to three questions → Objective → Add SMART goal (actions → goal).
 * Check objective makes no model call. Update this module when that flow changes.
 */
export async function runCurrentFlow(
  scenario: Scenario,
  coach: CoachCall,
  member: Member,
  options: { retries?: number; redesigned?: boolean; structuredDates?: boolean; today?: string } = {},
): Promise<{ turns: Turn[]; outcome: Outcome }> {
  const retries = options.retries ?? 1;
  const redesigned = options.redesigned ?? false;
  const turns: Turn[] = [];
  const focus = { ...scenario.focus, version: 3 };
  const today = options.today ?? focus.start;
  const earliest = today > focus.start ? today : focus.start;
  let kindResolved = scenario.typeChoice !== "recommended" || !!scenario.existing;
  const edit = {
    text: scenario.existing?.objective ?? "",
    kind: (scenario.existing?.kind ?? (redesigned && !["keep", "recommended"].includes(scenario.typeChoice) ? scenario.typeChoice : "normal")) as ObjectiveKind,
    initiatives: [] as string[],
    other: false,
    goals: [...(scenario.existing?.goals ?? [])],
  };
  let work = "",
    answers: CoachCheckpoint["answers"] = [],
    question = "",
    answer = "",
    choices: string[] = [];
  let plan = { actions: [] as string[], action: "", date: focus.end, text: "" };
  let recommendedKind: ObjectiveKind | undefined;
  let recommendedInitiatives: string[] = [];
  const plans: GoalPlan[] = [];
  const screens: ObjectiveScreen[] = [];

  // Mirrors ObjectiveEditor's context(); the server adds department direction.
  const context = (): CoachCheckpoint => ({
    entry: "work",
    step: 0,
    work,
    answers,
    question,
    answer,
    options: choices,
    objective: edit.text,
    kind: redesigned && !kindResolved ? undefined : edit.kind,
    initiatives: [...edit.initiatives],
    other: edit.other,
    actions: plan.actions,
    action: plan.action,
    date: plan.date,
    goal: plan.text,
    siblings: redesigned ? [...edit.goals] : edit.goals.slice(0, 12).map((g) => g.slice(0, 500)),
    title: focus.title,
    start: focus.start,
    end: focus.end,
    concern: "",
    sourceVersion: focus.version,
  });

  const outcome = (failure?: string): Outcome => ({
    completed: !failure,
    ...(failure ? { failure } : {}),
    objective: edit.text,
    kind: edit.kind,
    recommendedKind,
    initiatives: edit.initiatives,
    recommendedInitiatives,
    other: edit.other,
    goals: edit.goals,
    plans,
    screens,
  });

  // A failed turn is retried like a member pressing Next again. The coach call runs the
  // shipped server turn, including automatic drafting and checks.
  async function ask(
    step: FlowStep,
    stage: CoachStage,
    input: CoachCheckpoint,
  ): Promise<CoachSuggestion | undefined> {
    try {
      validateCheckpoint(structuredClone(input), redesigned ? coachContextLimits.answers : 3, redesigned ? coachContextLimits.characters : 32000);
    } catch {
      turns.push({ type: "coach", step, stage, context: input, ok: false, error: "request-rejected", elapsedMs: 0, attempts: [] });
      return undefined;
    }
    for (let attempt = 0; attempt <= retries; attempt++) {
      const result = await coach(stage, input);
      turns.push({ type: "coach", step, stage, context: input, ...result });
      if (result.ok && result.suggestion) {
        if (redesigned && stage !== "clarify" && result.suggestion.question) {
          if (answers.length >= 12) return result.suggestion;
          const q = result.suggestion.question;
          const a = await member.answer(q, result.suggestion.options ?? []);
          answers = [...answers, { question: q, answer: a }];
          turns.push({ type: "member", step: "answer", text: a });
          return ask(step, stage, { ...input, answers, question: q, answer: a });
        }
        return result.suggestion;
      }
    }
    return undefined;
  }

  // What ObjectiveEditor shows on the Objective step: wording, type, checks and feedback.
  function showScreen(reply: CoachSuggestion, extra = "") {
    screens.push({
      objective: edit.text,
      kind: edit.kind,
      ...(reply.assessment ? { assessment: reply.assessment } : {}),
      concern: [reply.concern, extra].filter(Boolean).join(" "),
    });
  }

  function chooseObjectiveFields() {
    if (scenario.typeChoice === "recommended") {
      // The redesigned editor selects a recommendation as the draft appears.
      if (!redesigned && recommendedKind) edit.kind = recommendedKind;
    } else if (scenario.typeChoice !== "keep") edit.kind = scenario.typeChoice;
    // Next requires an initiative or Other; the member accepts the recommendation.
    if (recommendedInitiatives.length) edit.initiatives = [...recommendedInitiatives];
    else edit.other = true;
    turns.push({
      type: "member",
      step: "objective",
      text: JSON.stringify({ kind: edit.kind, initiatives: edit.initiatives, other: edit.other }),
    });
  }

  if (scenario.existing) {
    edit.other = true;
    if (redesigned || scenario.improvement?.trim()) {
      const result = await ask("refine", "objective", {
        ...context(),
        entry: "objective",
        concern: redesigned ? "" : scenario.improvement ?? "",
      });
      if (!result) return { turns, outcome: outcome("coach unavailable") };
      const unchanged = !result.objective || result.objective.trim() === edit.text.trim();
      const checksMet = !!result.assessment && Object.values(result.assessment).every(check => check.status === "met");
      // Without new wording the editor keeps the member's objective and shows checks of it.
      // Refinement replaces the wording only; type and alignment stay as saved.
      if (result.objective) edit.text = result.objective;
      recommendedKind = result.recommendedKind;
      recommendedInitiatives = result.initiativeIds ?? [];
      if (scenario.typeChoice === "recommended" && recommendedKind) edit.kind = recommendedKind;
      else if (scenario.typeChoice !== "keep" && scenario.typeChoice !== "recommended")
        edit.kind = scenario.typeChoice;
      if (redesigned) showScreen(result, unchanged && !checksMet ? "The coach could not improve this objective yet." : "");
    }
  } else {
    work = scenario.work ?? "";
    let step: "work" | "question" = "work";
    for (;;) {
      const nextAnswers = step === "question" ? [...answers, { question, answer }] : answers;
      if (redesigned && nextAnswers.length > 12) return { turns, outcome: outcome("clarification limit; manual continuation available") };
      const stage: CoachStage = !redesigned && nextAnswers.length >= 3 ? "objective" : "clarify";
      const result = await ask(step, stage, { ...context(), answers: nextAnswers });
      if (!result) return { turns, outcome: outcome("coach unavailable") };
      answers = nextAnswers;
      if (redesigned && (!result.objective || result.ready === false) && (!result.question || step === "question")) {
        edit.text = work;
        recommendedKind = result.recommendedKind;
        if (scenario.typeChoice === "recommended" && recommendedKind) { edit.kind = recommendedKind; kindResolved = true; }
        showScreen(result, result.question ?? "");
        break;
      }
      if (result.objective && result.ready !== false) {
        edit.text = result.objective;
        recommendedKind = result.recommendedKind;
        recommendedInitiatives = result.initiativeIds ?? [];
        if (redesigned && scenario.typeChoice === "recommended" && recommendedKind) { edit.kind = recommendedKind; kindResolved = true; }
        if (redesigned) showScreen(result);
        break;
      }
      if (redesigned && !result.question) return { turns, outcome: outcome("coach raised a concern; member revision needed") };
      question = result.question ?? "Who benefits from this work?";
      choices = result.options ?? [];
      answer = await member.answer(question, choices);
      turns.push({ type: "member", step: "answer", text: answer });
      step = "question";
    }
  }

  // Help me address this: the member answers the first gap, while they have something to add.
  const alreadyAnswered = turns.some(turn => turn.type === "member" && turn.step === "answer");
  const rounds = !redesigned ? 0 : scenario.respondToFeedback && (!scenario.existing || !alreadyAnswered) ? 1 : member.respond ? 2 : 0;
  for (let round = 0; round < rounds; round++) {
    const screen = screens.at(-1);
    const gap = screen?.concern || Object.values(screen?.assessment ?? {}).find(check => check.status !== "met")?.note;
    if (!gap) break;
    const detail = scenario.feedbackDetail ?? (scenario.respondToFeedback ? await member.answer(gap, []) : await member.respond!(gap));
    if (!detail?.trim()) break;
    const priorAnswers = answers;
    answers = [...answers, { question: gap, answer: detail }];
    turns.push({ type: "member", step: "answer", text: detail });
    const revision = await ask("refine", "objective", { ...context(), entry: "objective", question: gap, answer: detail });
    if (!revision) return { turns, outcome: outcome("coach unavailable") };
    if (revision.objective && revision.objective.trim() !== edit.text.trim()) {
      edit.text = revision.objective;
      recommendedKind = revision.recommendedKind;
      if (!scenario.existing && !kindResolved && scenario.typeChoice === "recommended" && recommendedKind) { edit.kind = recommendedKind; kindResolved = true; }
      recommendedInitiatives = revision.initiativeIds ?? [];
    } else {
      showScreen(revision, "The coach could not update the objective. Details remain for retry or clearing.");
      // The member explicitly clears the details and continues with the existing draft.
      answers = priorAnswers;
      turns.push({ type: "member", step: "objective", text: "Clear details" });
      break;
    }
    showScreen(revision);
  }
  if (!scenario.existing && redesigned && scenario.typeChoice === "recommended" && !kindResolved)
    return { turns, outcome: outcome("objective type needs a member choice") };
  if (!scenario.existing) chooseObjectiveFields();
  if (scenario.endAtObjective && !scenario.goals.length) return { turns, outcome: outcome() };

  let ideas = redesigned && !edit.goals.length ? await ask("actions", "actions", {
    ...context(), entry: "goal", actions: [], action: "", goal: "", question: "", answer: "",
  }) : undefined;
  for (const choice of scenario.goals) {
    const suggested = ideas ?? await ask("actions", "actions", {
      ...context(),
      entry: "goal",
      question: "",
      answer: "",
      actions: [],
      action: "",
      goal: "",
    });
    ideas = undefined;
    if (!suggested) return { turns, outcome: outcome("coach unavailable") };
    if (redesigned && !suggested.actions?.length) return { turns, outcome: outcome("goal needs member context") };
    plan = {
      actions: suggested.actions ?? [],
      action: "",
      date: redesigned && suggested.suggestedDate && (suggested.suggestedDate < earliest || suggested.suggestedDate > focus.end) ? focus.end : suggested.suggestedDate ?? focus.end,
      text: "",
    };
    const action =
      typeof choice.action === "number"
        ? (plan.actions[choice.action] ?? plan.actions[0] ?? "")
        : choice.action;
    // The browser clears stale date validation feedback when the member changes this value.
    // This replay supplies the corrected choice directly; no extra model turn is introduced.
    const targetDate = choice.date;
    const date = options.structuredDates ? targetDate ?? "" : choice.date ?? plan.date;
    const record: GoalPlan = {
      actions: plan.actions,
      ...(suggested.suggestedDate ? { suggestedDate: suggested.suggestedDate } : {}),
      action,
      date,
      concerns: suggested.concern ? [suggested.concern] : [],
    };
    plans.push(record);
    plan = { ...plan, action, date };
    turns.push({ type: "member", step: "plan", text: JSON.stringify({ action, date }) });
    if (options.structuredDates && targetDate === undefined) {
      record.concerns.push("Choose a target date or select No target date.");
      return { turns, outcome: outcome("target date choice needed") };
    }
    if (redesigned && !(options.structuredDates && targetDate === null) && (date < earliest || date > focus.end)) {
      record.concerns.push("Choose a target date today or later, within this position focus period.");
      return { turns, outcome: outcome("target date outside focus period; member correction needed") };
    }
    const chosen = options.structuredDates ? {targetDate} : {};
    const written = await ask("goal", "goal", { ...context(), ...chosen, entry: "goal", question: "", answer: "" });
    if (!written?.goal) return { turns, outcome: outcome(written ? "goal needs member context" : "coach unavailable") };
    record.goal = written.goal;
    if (options.structuredDates) record.targetDate = targetDate;
    if (written.concern) record.concerns.push(written.concern);
    if (redesigned && choice.refinement) {
      const preview = await ask("refine", "goal", {...context(), entry:"goal-refinement", action:written.goal, goal:written.goal,
        date, ...chosen, question:"", answer:"", concern:written.concern ?? "", siblings:[...edit.goals]});
      if (choice.refinement === "use" && preview?.goal) record.goal = preview.goal;
    }
    edit.goals.push(record.goal);
    plan = { actions: [], action: "", date: plan.date, text: "" };
  }
  return { turns, outcome: outcome() };
}
