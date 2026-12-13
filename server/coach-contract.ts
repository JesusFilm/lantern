import { objectiveTypes } from "../shared/objective-types.js";
import type { CoachCheckpoint, CoachSuggestion } from "../shared/coach.js";
import { lowerCaseOrdinaryOpening } from "../shared/goal-wording.js";
import { AccessError } from "./membership.js";
export type CoachStage = "clarify" | "objective" | "actions" | "goal" | "review";
export const date = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  value >= "1900-01-01" &&
  value <= "9999-12-31" &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
/** Translate schema terminology when it is used as an objective type label. */
type MemberTerms = { development: boolean; kind: boolean; normal: boolean; recommendedKind: boolean };
function memberFacingText(text: string, terms: MemberTerms, typeChoices = false, recommended = false, memberDraft = false): string {
  const typeContext = typeChoices || /personal[-_ ]development|\brecommendedKind\b|\bobjective\s+(?:type|kind)\b|\b(?:your|current|selected|recommended)\s+(?:kind|type)\b|\bkind\s*(?:is|was|:|=|currently|set to|should be|could be|might be)\s*(?:(?:currently|set to)\s*)?["'`]*(?:normal|Contribution|Personal development|Leadership)\b/i.test(text);
  let result = terms.development
    ? text.replace(/(\b(?:recommend|suggest|choose|select)\s+(?:the\s+)?["'`]*)(personal[-_]development)\b(?=["'`]*\s*(?:[.,;!?]|$|objective\b|type\b))/gi, "$1Personal development")
    : text.replace(/\bpersonal[-_]development\b/gi, "Personal development");
  if (terms.development) result = result.replace(/(\b(?:objective\s+type|kind|type)\s*(?:is|was|currently|set to|should be|could be|might be)\s*(?:(?:currently|set to)\s*)?["'`]*)(personal[-_]development)\b(?=["'`]*\s*(?:[.,;!?]|$))/gi, "$1Personal development");
  if (!terms.recommendedKind) result = result.replace(/\brecommendedKind\b/g, "recommended objective type");
  result = result.replace(/(\bobjective\s+type\s+(?:is|was)\s+)the\s+normal\s+type\b/gi, "$1Contribution");
  if (typeContext) result = result.replace(/(\bobjective\s+(?:is|was)\s*["'`]*)(normal)\b(?!\s+(?:for|in|when|at|during|under|with)\b)/gi, "$1Contribution");
  result = result.replace(/(\b(?:objective\s+type|kind|type)\s*(?:is|was|:|=|currently|set to)\s*(?:currently\s+)?(?:set to\s+)?["'`]*)(normal)\b(?!\s+(?:for|in|when|at|during|under|with)\b)/gi,
    (match, prefix: string, _normal: string, offset: number, source: string) => {
      const before = source.slice(0, offset);
      const technicalKind = /\b(?:the|a|an|this|my)\s+(?!(?:current|selected|recommended|objective)\b)(?:[\w-]+\s+){1,3}$/i.test(before);
      const explicitKind = /\b(?:your|current|selected|recommended)\s+$/i.test(before) || (recommended && /^kind\s*(?:[:=]|is\s+currently)/i.test(prefix));
      if ((/^type\b/i.test(prefix) && !typeContext) || (/^kind\b/i.test(prefix) && (technicalKind || (terms.kind && terms.normal && (memberDraft || !explicitKind))))) return match;
      return prefix + "Contribution";
    });
  result = result.replace(/(\b(?:you\s+)?(?:chose|choose|select(?:ed)?|pick(?:ed)?)\s*["'`]*)(normal)\b(?=\s*(?:[.,;!?]|$|for\s+(?:the\s+)?objective\s+(?:type|kind)|(?:and|but)\s+I\s+(?:suggest|recommend)))/gi,
    (match, prefix: string) => typeContext ? prefix + "Contribution" : match);
  result = result.replace(/\bnormal(?=\s+objective\s+(?:kind|type)\b|\s+(?:is\s+)?(?:currently\s+)?selected\b)/gi,
    (match, offset: number, source: string) => /^(?:\s+is)?\s+(?:currently\s+)?selected\s+for\b(?!\s+(?:(?:the|your)\s+)?objective\b)/i.test(source.slice(offset + match.length)) ? match : typeContext || recommended || !memberDraft || !terms.normal ? "Contribution" : match);
  if (!terms.kind) result = result.replace(/`kind`/gi, "`Objective type`");
  result = result.replace(/\bkind(?=\s*(?:is|was|currently|set to|should be|could be|might be)\s*(?:(?:currently|set to)\s*)?["'`]*(?:Contribution|Personal development|Leadership)\b)/gi,
    match => match[0] === "K" ? "Objective type" : "objective type");
  result = result.replace(/\bkind(?=\s*[:=]\s*["'`]*Contribution\b)/gi, match => match[0] === "K" ? "Objective type" : "objective type");
  if (!terms.kind) result = result.replace(/\bkind(?=\s*[:=])/gi, match => match[0] === "K" ? "Objective type" : "objective type");
  if (!memberDraft) result = coachTypeReferences(result, typeContext || recommended);
  return result.replace(/\bin the editor\b/gi, match => typeContext || (recommended && /\bchange\s+(?:it|the type|your type)\s+in the editor\b/i.test(text)) ? "on the Objective step" : match);
}

// Only expand earlier labels where the coach is identifying an objective type.
function coachTypeReferences(text: string, typeContext: boolean): string {
  return text.replace(/\b(?:leadership\b(?: (?:development )?assignment\b)?(?: \(optional\))?|critical mission objective\b)/gi,
    (name, offset: number) => {
      const before = text.slice(0, offset);
      const after = text.slice(offset + name.length);
      const declaredType = /\bobjective (?:type|kind)\s*(?:(?:should|could|might|will|can|may|must)\s+)?(?:be|is|was|:|=)\s*["'`]?$/i.test(before);
      const namesObjective = /^\s+(?:be )?(?:(?:the right|a better) )?objective(?:\s+(?:type|kind)\b|\s*(?:[.,;!?]|$))/i.test(after);
      if (declaredType || namesObjective) return typeOptionLabel(name)!;
      const selected = /\b(?:recommend|suggest|choose|chose|select(?:ed)?)\s*["'`]?$/i.test(before);
      const alternative = /\b(?:which|what) objective (?:type|kind)\b[^.!?]*$/i.test(before) &&
        (/\bor\s+$/i.test(before) || /^\s+or\s+/i.test(after));
      const endsLabel = name.endsWith(")") || /^["'`]?\s*(?:$|[.,;:!?]|(?:or|and|because|since|if|when|as|for|to|so|given|based|rather|instead)\b)/i.test(after);
      // A recommendation alone does not turn ordinary nouns (e.g. "leadership
      // and communication") into labels. Preserve them outside explicit type syntax.
      const titled = name[0] === name[0]?.toUpperCase();
      const sentenceBefore = before.split(/[.!?]/).at(-1) ?? "";
      const discussingType = /\bobjective (?:type|kind)\b/i.test(sentenceBefore);
      const namedChoice = titled && (selected || discussingType);
      return endsLabel && (namedChoice || (typeContext && alternative)) ? typeOptionLabel(name)! : name;
    });
}

function typeOptionLabel(value: string): string | undefined {
  const option = value.trim();
  if (/^(?:normal|contribution|critical mission objective)$/i.test(option)) return objectiveTypes.normal.label;
  if (/^personal[-_ ]development(?: \(optional\))?$/i.test(option)) return objectiveTypes["personal-development"].label;
  if (/^leadership(?: (?:development )?assignment)?(?: \(optional\))?$/i.test(option)) return objectiveTypes.leadership.label;
}

/** Keep the machine-readable type unchanged while using the member's labels in prose. */
function memberFacingCoachText<T extends CoachSuggestion>(reply: T, context?: Partial<CoachCheckpoint>): T {
  const memberText = [context?.work, context?.objective, context?.action, context?.goal, context?.answer, context?.title,
    ...(context?.answers ?? []).map(answer => answer.answer), ...(context?.siblings ?? [])];
  const terms: MemberTerms = {
    development: memberText.some(own => /\bpersonal[-_]development\b/i.test(own ?? "")),
    recommendedKind: memberText.some(own => /\brecommendedKind\b/i.test(own ?? "")),
    kind: memberText.some(own => /(?:`kind`|["']kind["']|\bkind\s*[:=]|\bkind\s+(?:field|key|parameter|property|to)\b|\b(?!(?:what|which|your|the|a|this|that|any|some)\b)[\w-]+\s+kind\b)/i.test(own ?? "")),
    normal: memberText.some(own => /\bnormal\b/i.test(own ?? "")),
  };
  const optionLabels = reply.options?.map(typeOptionLabel);
  const typeChoices = /\bobjective (?:type|kind)\b/i.test(reply.question ?? "") ||
    (!!optionLabels && optionLabels.length > 1 && optionLabels.every(Boolean) && optionLabels.some(label => label !== objectiveTypes.normal.label));
  const memberWrote = (value: string) => memberText.some(own => own?.trim() && own.trim() === value.trim());
  const draft = (value: string) => memberWrote(value) ? value : memberFacingText(value, terms, false, false, true);
  const text = (value: string | undefined) => value === undefined || memberWrote(value) ? value : memberFacingText(value, terms, typeChoices, !!reply.recommendedKind);
  const option = (value: string, index: number) => {
    const label = optionLabels?.[index];
    if (typeChoices && label) return label;
    return typeChoices ? memberFacingText(value, { development: false, kind: false, normal: false, recommendedKind: false }) : draft(value);
  };
  const assessment = reply.assessment && {
    purpose: { ...reply.assessment.purpose, note: text(reply.assessment.purpose.note)! },
    people: { ...reply.assessment.people, note: text(reply.assessment.people.note)! },
    alignment: { ...reply.assessment.alignment, note: text(reply.assessment.alignment.note)! },
  };
  return {
    ...reply,
    ...(reply.question !== undefined && { question: text(reply.question) }),
    ...(reply.concern !== undefined && { concern: text(reply.concern) }),
    ...(reply.objective !== undefined && { objective: draft(reply.objective) }),
    ...(reply.goal !== undefined && { goal: draft(reply.goal) }),
    ...(reply.title !== undefined && { title: draft(reply.title) }),
    ...(reply.review !== undefined && { review: text(reply.review) }),
    ...(reply.options && { options: reply.options.map(option) }),
    ...(reply.actions && { actions: reply.actions.map(draft) }),
    ...(assessment && { assessment }),
  };
}

const text = (v: unknown, max = 4000): v is string =>
  typeof v === "string" && v.length <= max;
const texts = (v: unknown, max = 6) =>
  Array.isArray(v) && v.length <= max && v.every((x) => text(x, 1000));
// Match dates explicitly: Date.parse also accepts method phrases containing a date.
const month = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const day = "\\d{1,2}(?:st|nd|rd|th)?";
// Lantern adds the selected date itself, so a model's own deadline phrase is removed first:
// exact dates, and month, quarter or year phrases such as "By the end of March 2027" or "By mid-2027".
const part = "(?:(?:the )?(?:end|start|beginning|middle) of |mid-?|early |late )";
const period = `(?:${part}?(?:${month}|Q[1-4]),? |${part})\\d{4}`;
const deadlineDate = `(?:\\d{4}-\\d{2}-\\d{2}|${day} ${month} \\d{4}|${month} ${day},? \\d{4}|${period})`;
const modelDeadline = new RegExp(`^By ${deadlineDate},\\s*`, "i");
const numericDate = "\\d{1,4}[-/.]\\d{1,2}(?:[-/.]\\d{1,4})?";
const weekday = "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)";
const unit = "(?:day|week|month|quarter|year)";
const relativeDate = `(?:today|tomorrow|yesterday|tonight|(?:(?:this|next|last) )?${weekday}|(?:this|next|last) ${unit}|(?:the )?(?:start|end) of (?:the |this |next )?${unit})`;
const refinementDate = `(?:${deadlineDate}|${day} ${month}|${month} ${day}|${numericDate}|${relativeDate})`;
const refinementPrefix = new RegExp(`^By ${refinementDate},\\s*`, "i");
const calendarReference = new RegExp(`\\b${refinementDate}\\b`, "gi");

// "By" alone also describes grouping and method. Only compare expressions
// that indicate timing, independently of the wording surrounding a cutoff.
const eventCutoff = /\b(?:by (?:close of (?:business|play)|(?:the )?(?:end|start|close|beginning) of)|(?:before|prior to|ahead of|in time for|by the time|when|once|until) (?:the |our |this |next )?[a-z-]+)\b/gi;
const timeAnchor = new RegExp(`\\b(?:${month}|${weekday}|minutes?|hours?|days?|weeks?|fortnights?|months?|quarters?|years?|sprints?|weekends?|midnight|noon|EOD|EOB|COB|ASAP|deadline|spring|summer|autumn|winter|Q[1-4])\\b`, "gi");
const timeWindow = /\b(?:within|in|over|before|after|by|during|for) (?:[a-z\d-]+ ){0,5}(?:minutes?|hours?|days?|weeks?|fortnights?|months?|quarters?|years?|sprints?)\b/gi;
function calendarReferences(wording: string, structured: boolean): string[] {
  const text = wording.toLowerCase();
  const dates = [...text.matchAll(calendarReference)].map(match => match[0]);
  if (!structured) return dates;
  return [...dates, ...(text.match(timeWindow) ?? []), ...(text.match(timeAnchor) ?? []), ...(text.match(eventCutoff) ?? [])];
}

/**
 * Prefixes a goal with the member-selected date, replacing any deadline phrase the
 * model wrote. Returns undefined when the date is invalid or no wording remains.
 */
export function datedGoal(text: string, selected: string, refiningFrom?: string): string | undefined {
  if (!date(selected)) return undefined;
  const action = goalAction(text, refiningFrom);
  if (!action) return undefined;
  const label = new Date(selected + "T12:00:00Z").toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return 'By ' + label + ', ' + (modelDeadline.test(text.trim()) || refiningFrom !== undefined && refinementPrefix.test(text.trim()) ? action : lowerCaseOrdinaryOpening(action));
}

function goalAction(text: string, refiningFrom?: string, structured = false) {
  const original = text.trim();
  const prefix = structured || refiningFrom !== undefined ? refinementPrefix : modelDeadline;
  const action = original.replace(prefix, "");
  if (refiningFrom !== undefined) {
    // Dates within the action can define its scope. Decline a changed date rather than editing the member's meaning.
    const source = refiningFrom.trim().replace(prefix, "").toLowerCase();
    const before = calendarReferences(source, structured);
    const after = calendarReferences(action, structured);
    if (before.length !== after.length || before.some((value, index) => value !== after[index])) return undefined;
  }
  return action.trim() || undefined;
}
export function validateCheckpoint(value: unknown, maxAnswers = 3, maxCharacters = 32000): CoachCheckpoint {
  const fail = (): never => {
    throw new AccessError(
      400,
      "Check the coaching fields and dates before saving.",
    );
  };
  if (!object(value)) return fail();
  if (JSON.stringify(value).length > maxCharacters) {
    if (maxCharacters > 32000) throw new AccessError(400, "This coaching context is too long. Shorten it or continue writing manually; your draft is unchanged.");
    return fail();
  }
  const fields = [
    "work",
    "question",
    "objective",
    "action",
    "goal",
    "title",
    "concern",
  ];
  const allowed = [
    ...fields,
    "step",
    "answers",
    "options",
    "initiatives",
    "actions",
    "date",
    "targetDate",
    "start",
    "end",
    "answer",
    "other",
    "sourceVersion",
    "sectionIndex",
    "goalIndex",
    "entry",
    "kind",
    "recommendedKind",
    "adding",
    "siblings",
    "revision",
  ];
  if (
    Object.keys(value).some((k) => !allowed.includes(k)) ||
    !Number.isInteger(value.step) ||
    Number(value.step) < 0 ||
    Number(value.step) > 7 ||
    fields.some((k) => !text(value[k], k === "title" ? 200 : 10000))
  )
    return fail();
  if (
    !Array.isArray(value.answers) ||
    value.answers.length > maxAnswers ||
    value.answers.some(
      (a) =>
        !object(a) ||
        Object.keys(a).some((k) => !["question", "answer"].includes(k)) ||
        !text(a.question, 1000) ||
        !text(a.answer, 4000),
    )
  )
    return fail();
  if (
    !texts(value.options) ||
    !texts(value.actions) ||
    !texts(value.initiatives, 100) ||
    !date(value.start) ||
    !date(value.end) ||
    value.start > value.end ||
    (value.date !== "" && !date(value.date)) ||
    (value.targetDate !== undefined && (value.targetDate !== null && !date(value.targetDate) || (value.targetDate ?? "") !== value.date))
  )
    return fail();
  if (
    (value.answer !== undefined && !text(value.answer, 4000)) ||
    (value.other !== undefined && typeof value.other !== "boolean")
  )
    return fail();
  if (
    (value.entry !== undefined &&
      (typeof value.entry !== "string" || !["work", "objective", "goal", "goal-refinement"].includes(value.entry))) ||
    (value.adding !== undefined && typeof value.adding !== "boolean") ||
    (value.siblings !== undefined &&
      (!Array.isArray(value.siblings) ||
        value.siblings.length > 100 ||
        value.siblings.some((v) => !text(v, 10000)))) ||
    [value.kind, value.recommendedKind].some(
      (v) =>
        v !== undefined &&
        !["normal", "personal-development", "leadership"].includes(String(v)),
    )
  )
    return fail();
  for (const key of ["sectionIndex", "goalIndex", "sourceVersion"])
    if (
      value[key] !== undefined &&
      (!Number.isSafeInteger(value[key]) || Number(value[key]) < 0)
    )
      return fail();
  if (value.revision !== undefined && (typeof value.revision !== "string" || !/^[0-9a-f-]{36}$/.test(value.revision))) return fail();
  return value as unknown as CoachCheckpoint;
}
/**
 * A validated model reply. beneficiary is the model's quote of who the member said the work
 * serves ("" when they have not said); coachTurn checks it and never returns it to the client.
 */
export interface ModelSuggestion extends CoachSuggestion {
  beneficiary?: string;
}
export function validateSuggestion(
  stage: CoachStage,
  value: unknown,
  initiativeIds: string[],
  redesigned = false,
  context?: Pick<CoachCheckpoint, "date" | "end"> & Partial<Pick<CoachCheckpoint, "work" | "objective" | "action" | "goal" | "answer" | "title" | "answers" | "siblings" | "entry" | "targetDate">>,
): ModelSuggestion {
  const fail = (): never => {
    throw new Error("Invalid coach response");
  };
  if (!object(value)) return fail();
  // Optional empty strings carry no meaning; they are not a provider failure.
  if (redesigned) value = Object.fromEntries(Object.entries(value).filter(([key, item]) =>
    !["question", "objective", "goal", "title", "concern", "review", "suggestedDate", "recommendedKind"].includes(key) || typeof item !== "string" || item.trim()));
  if (!object(value)) return fail();
  const fields = ["question", "objective", "goal", "title", "concern", ...(redesigned ? ["review"] : [])];
  const known = [...fields, "ready", "options", "actions", "initiativeIds", "suggestedDate", "recommendedKind", ...(redesigned ? ["assessment", "beneficiary"] : [])];
  // The redesigned coach ignores echoed context fields such as kind; they are never returned.
  if (redesigned) value = Object.fromEntries(Object.entries(value).filter(([k]) => known.includes(k)));
  if (!object(value) || Object.keys(value).some((k) => !known.includes(k))) return fail();
  // An unusable beneficiary is treated as not supplied; it never discards a draft.
  if (value.beneficiary !== undefined && !text(value.beneficiary, 300)) delete value.beneficiary;
  if (value.assessment !== undefined) {
    const assessment = value.assessment;
    const valid = object(assessment) && Object.keys(assessment).length === 3 && ["purpose", "people", "alignment"].every(key => {
      const item = assessment[key];
      return object(item) && Object.keys(item).every(k => k === "status" || k === "note") &&
        ["met", "needs_attention", "uncertain"].includes(String(item.status)) && text(item.note, 500) && !!item.note.trim();
    });
    // A malformed optional assessment must never discard an otherwise usable draft.
    if (!valid) delete value.assessment;
  }
  if (
    fields.some(
      (k) =>
        value[k] !== undefined &&
        (!text(value[k], k === "title" ? 200 : 4000) ||
          !String(value[k]).trim()),
    )
  )
    return fail();
  if (value.ready !== undefined && typeof value.ready !== "boolean")
    return fail();
  for (const k of ["options", "actions", "initiativeIds"])
    if (
      value[k] !== undefined &&
      !texts(value[k], k === "initiativeIds" ? 100 : 3)
    )
      return fail();
  for (const key of ["options", "actions"] as const) {
    const choices = value[key] as string[] | undefined;
    if (choices && choices.some((choice) => !choice.trim())) return fail();
  }
  if (redesigned && context && Array.isArray(value.actions) && value.actions.length) value.suggestedDate = context.end;
  if (value.suggestedDate !== undefined && !date(value.suggestedDate))
    return fail();
  if (
    !redesigned && stage === "clarify" &&
    !(value.ready === false ? value.question : value.objective)
  )
    return fail();
  if (!redesigned && (
    (stage === "objective" && !value.objective) ||
    (stage === "actions" &&
      (!Array.isArray(value.actions) ||
        value.actions.length < 2 ||
        !date(value.suggestedDate))) ||
    (stage === "goal" && !value.goal)
  ))
    return fail();
  if (
    value.recommendedKind !== undefined &&
    !["normal", "personal-development", "leadership"].includes(
      String(value.recommendedKind),
    )
  )
    return fail();
  if (redesigned && value.ready === false && !value.question && !value.concern && !(stage === "review" && value.assessment)) return fail();
  if (redesigned && !value.question && !value.concern) {
    const output = stage === "actions" ? Array.isArray(value.actions) && value.actions.length > 0 && date(value.suggestedDate)
      : stage === "goal" ? value.goal : stage === "review" ? value.review || value.assessment : value.objective;
    if (!output) return fail();
  }
  const result = redesigned ? memberFacingCoachText(value as ModelSuggestion, context) : value as ModelSuggestion;
  // A review assesses supplied wording; it never rewrites it.
  if (redesigned && stage === "review") delete result.objective;
  if (context?.targetDate !== undefined && result.goal) {
    const action = goalAction(result.goal, context.entry === "goal-refinement" ? context.goal : context.action ?? "", true);
    if (!action) return fail();
    result.goal = action;
  } else if ((redesigned || stage === "goal") && context && result.goal && date(context.date)) {
    const source = context.entry === "goal-refinement" ? context.goal ?? "" : context.action ?? "";
    const dated = datedGoal(result.goal, context.date, source);
    if (!dated) return fail();
    result.goal = dated;
  }
  if (result.initiativeIds?.some((id) => !initiativeIds.includes(id)))
    return fail();
  return result;
}
