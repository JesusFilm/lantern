import assert from "node:assert/strict";
import { test } from "node:test";
import type { CoachCheckpoint, CoachSuggestion } from "../../shared/coach.js";
import { runCurrentFlow } from "./flow.js";
import type { Scenario } from "./scenarios.js";
import type { CoachCall, CoachStage } from "./types.js";

const base: Scenario = {
  id: "fixture",
  issues: [],
  summary: "fixture",
  role: "QA engineer",
  focus: { title: "Focus", start: "2026-11-01", end: "2027-04-30" },
  work: "testing",
  member: { answers: ["first", "second", "third"] },
  typeChoice: "keep",
  goals: [{ action: 1, date: "2027-02-01" }],
  expect: { criteria: [] },
};

function scripted(replies: Partial<Record<CoachStage, CoachSuggestion[]>>) {
  const calls: Array<{ stage: CoachStage; context: CoachCheckpoint }> = [];
  const coach: CoachCall = async (stage, context) => {
    calls.push({ stage, context });
    const suggestion = replies[stage]?.shift();
    return suggestion
      ? { ok: true, suggestion, elapsedMs: 1, attempts: [] }
      : { ok: false, error: "unavailable", elapsedMs: 1, attempts: [] };
  };
  return { coach, calls };
}
const member = { answer: async () => "" };

test("a new objective follows the editor: three answers force the objective stage", async () => {
  const question = { ready: false, question: "Who benefits?", options: ["Staff"] };
  const { coach, calls } = scripted({
    clarify: [question, question, question],
    objective: [{ objective: "Help staff", recommendedKind: "personal-development", initiativeIds: ["i1"] }],
    actions: [{ actions: ["Plan", "Test"], suggestedDate: "2027-03-01" }],
    goal: [{ goal: "By 1 February 2027, test." }],
  });
  const answers = ["first", "second", "third"];
  const { outcome } = await runCurrentFlow(base, coach, { answer: async () => answers.shift()! });
  assert.deepEqual(calls.map((c) => c.stage), ["clarify", "clarify", "clarify", "objective", "actions", "goal"]);
  assert.deepEqual(calls[3]!.context.answers.map((a) => a.answer), ["first", "second", "third"]);
  assert.equal(calls[0]!.context.kind, "normal");
  // The member kept the default type and accepted the recommended initiative.
  assert.equal(outcome.kind, "normal");
  assert.deepEqual(outcome.initiatives, ["i1"]);
  // Goal planning sends the chosen action and date, with no generated goal yet.
  assert.equal(calls[4]!.context.entry, "goal");
  assert.equal(calls[5]!.context.action, "Test");
  assert.equal(calls[5]!.context.date, "2027-02-01");
  assert.equal(calls[5]!.context.goal, "");
  assert.deepEqual(outcome.goals, ["By 1 February 2027, test."]);
  assert.equal(outcome.completed, true);
});

test("a ready clarification skips remaining questions and the type can follow the recommendation", async () => {
  const { coach, calls } = scripted({
    clarify: [{ ready: true, objective: "Help staff", recommendedKind: "leadership" }],
  });
  const { outcome } = await runCurrentFlow({ ...base, typeChoice: "recommended", goals: [] }, coach, member);
  assert.deepEqual(calls.map((c) => c.stage), ["clarify"]);
  assert.equal(outcome.kind, "leadership");
  assert.equal(outcome.other, true);
});

test("refining an existing objective sends the improvement and keeps its type", async () => {
  const existing = { ...base, work: undefined, existing: { objective: "learn ai testing", kind: "normal" as const } };
  const { coach, calls } = scripted({ objective: [{ objective: "Learn AI testing", recommendedKind: "personal-development" }] });
  const { outcome } = await runCurrentFlow({ ...existing, improvement: "no idea", goals: [] }, coach, member);
  assert.equal(calls[0]!.context.entry, "objective");
  assert.equal(calls[0]!.context.concern, "no idea");
  assert.equal(outcome.objective, "Learn AI testing");
  assert.equal(outcome.kind, "normal");
  const skipped = scripted({});
  await runCurrentFlow({ ...existing, improvement: "", goals: [] }, skipped.coach, member);
  assert.equal(skipped.calls.length, 0);
});

test("an unavailable coach is retried once and ends the session", async () => {
  const { coach, calls } = scripted({});
  const { outcome, turns } = await runCurrentFlow(base, coach, member);
  assert.equal(calls.length, 2);
  assert.equal(turns.length, 2);
  assert.equal(outcome.completed, false);
});

test("redesigned replay falls back to member wording after one follow-up and skips model review", async () => {
  const { coach, calls } = scripted({
    clarify: [{ question: "Who benefits?", ready: false }, { question: "What changes?", ready: false }],
    actions: [{ actions: ["Try captions"], suggestedDate: "2027-02-01" }],
    goal: [{ goal: "By 1 February 2027, try captions." }],
  });
  const { outcome } = await runCurrentFlow({ ...base, goals: [{ action: 0 }] }, coach, { answer: async () => "Trainers" }, { redesigned: true });
  assert.deepEqual(calls.map(c => c.stage), ["clarify", "clarify", "actions", "goal"]);
  assert.equal(outcome.objective, "testing");
  assert.equal(outcome.completed, true);
});

test("replay preserves historical request context and keeps the member objective when refinement only raises a concern", async () => {
  const { coach } = scripted({
    clarify: [{ ready: true, objective: "Help staff" }],
    actions: [{ actions: ["Try captions"], suggestedDate: "2027-02-01" }],
    goal: [{ goal: "By 1 February 2027, try captions." }],
    review: [{ review: "Useful goal." }],
  });
  const { turns } = await runCurrentFlow({ ...base, goals: [{ action: 0 }] }, coach, member, { redesigned: true });
  const requests = turns.filter(t => t.type === "coach");
  assert.deepEqual(requests[0]!.context.siblings, []);
  assert.deepEqual(requests.find(t => t.stage === "goal")!.context.siblings, []);
  assert.equal(requests.length, 3);
  const paused = scripted({ objective: [{ concern: "Please clarify the intended beneficiary." }] });
  const { outcome } = await runCurrentFlow({ ...base, existing: { objective: "Help staff", kind: "normal" }, improvement: "Clearer", goals: [], endAtObjective: true }, paused.coach, member, { redesigned: true });
  assert.equal(outcome.completed, true);
  assert.equal(outcome.objective, "Help staff");
  assert.match(outcome.screens?.[0]?.concern ?? "", /Please clarify the intended beneficiary/);
  assert.match(outcome.screens?.[0]?.concern ?? "", /could not improve/);
  assert.deepEqual(paused.calls.map(c => c.stage), ["objective"]);
});

test("redesigned flow improves an existing objective using the Guide without asking for instructions", async () => {
  const { coach, calls } = scripted({ objective: [{ objective: "Help trainers run accessible workshops." }], actions: [{ actions: ["Review workshop materials"], suggestedDate: "2027-04-30" }] });
  const { outcome } = await runCurrentFlow({ ...base, existing: { objective: "Accessible workshops", kind: "normal" }, improvement: "Make it shorter", goals: [] }, coach, member, { redesigned: true });
  assert.equal(calls[0]!.stage, "objective");
  assert.equal(calls[0]!.context.concern, "");
  assert.equal(outcome.objective, "Help trainers run accessible workshops.");
});

test("a clear existing objective remains quiet when its wording is unchanged", async () => {
  const met = { status: "met" as const, note: "Clear." };
  const { coach } = scripted({ objective: [{ objective: "Help trainers run accessible workshops.", assessment: { purpose: met, people: met, alignment: met } }] });
  const { outcome } = await runCurrentFlow({ ...base, existing: { objective: "Help trainers run accessible workshops.", kind: "normal" }, goals: [], endAtObjective: true }, coach, member, { redesigned: true });
  assert.equal(outcome.screens?.[0]?.concern, "");
});

test("redesigned replay can answer draft feedback and revise the objective", async () => {
  const { coach, calls } = scripted({
    clarify: [{ objective: "Build a video app.", concern: "Who will use it?" }],
    objective: [{ objective: "Build a video app for online seekers." }],
    actions: [{ actions: ["Test the app"] }],
  });
  const { outcome } = await runCurrentFlow({ ...base, goals: [], respondToFeedback: true }, coach, { answer: async () => "online seekers" }, { redesigned: true });
  const revision = calls.find(call => call.stage === "objective");
  assert.equal(revision?.context.objective, "Build a video app.");
  assert.deepEqual(revision?.context.answers.at(-1), { question: "Who will use it?", answer: "online seekers" });
  assert.equal(outcome.objective, "Build a video app for online seekers.");
});

test("redesigned replay can answer a checklist gap without a separate concern", async () => {
  const { coach, calls } = scripted({
    clarify: [{ objective: "Build a video app.", assessment: {
      purpose: { status: "met", note: "Build the app." },
      people: { status: "needs_attention", note: "Who will use it?" },
      alignment: { status: "uncertain", note: "More context is needed." },
    } }],
    objective: [{ objective: "Build a video app for seekers." }],
    actions: [{ actions: ["Test the app"] }],
  });
  const { outcome } = await runCurrentFlow({ ...base, goals: [], respondToFeedback: true }, coach, { answer: async () => "seekers" }, { redesigned: true });
  assert.equal(calls[1]?.stage, "objective");
  assert.deepEqual(calls[1]?.context.answers.at(-1), { question: "Who will use it?", answer: "seekers" });
  assert.equal(outcome.objective, "Build a video app for seekers.");
});

test("redesigned replay records each objective screen and answers feedback the member can address", async () => {
  const checks = (people: "met" | "needs_attention") => ({
    purpose: { status: "met" as const, note: "Building the app is clear." },
    people: { status: people, note: people === "met" ? "Seekers benefit." : "Who will watch the videos?" },
    alignment: { status: "met" as const, note: "Supports the mission." },
  });
  const { coach, calls } = scripted({
    clarify: [{ objective: "Build a gospel video app.", assessment: checks("needs_attention") }],
    objective: [{ objective: "Build a gospel video app for seekers.", assessment: checks("met") }],
    actions: [{ actions: ["Test the app"] }],
  });
  const member = {
    answer: async () => "unused",
    respond: async (feedback: string) => /who/i.test(feedback) ? "People who don't yet know Jesus." : undefined,
  };
  const { outcome } = await runCurrentFlow({ ...base, goals: [] }, coach, member, { redesigned: true });
  assert.deepEqual(outcome.screens?.map(s => [s.objective, s.assessment?.people.status]), [
    ["Build a gospel video app.", "needs_attention"],
    ["Build a gospel video app for seekers.", "met"],
  ]);
  assert.deepEqual(calls[1]?.context.answers.at(-1), { question: "Who will watch the videos?", answer: "People who don't yet know Jesus." });
  assert.equal(calls.filter(c => c.stage === "objective").length, 1, "The member stops once every check is met.");
});

test("redesigned replay applies Not sure recommendations and requires a choice when absent", async () => {
  const withType = scripted({ clarify: [{ objective: "Develop testing skills.", recommendedKind: "personal-development" }] });
  const scenario = { ...base, typeChoice: "recommended" as const, goals: [], endAtObjective: true };
  const selected = await runCurrentFlow(scenario, withType.coach, member, { redesigned: true });
  assert.equal(selected.outcome.screens?.[0]?.kind, "personal-development");
  const withoutType = scripted({ clarify: [{ objective: "Develop testing skills." }] });
  const unresolved = await runCurrentFlow(scenario, withoutType.coach, member, { redesigned: true });
  assert.equal(unresolved.outcome.completed, false);
  assert.match(unresolved.outcome.failure ?? "", /type needs a member choice/);
});

test("redesigned replay rejects a past target before requesting a goal", async () => {
  const { coach, calls } = scripted({
    clarify: [{ objective: "Help staff." }],
    actions: [{ actions: ["Try captions"], suggestedDate: "2026-11-25" }],
  });
  const { outcome } = await runCurrentFlow({ ...base, goals: [{ action: 0, date: "2026-11-19" }] }, coach, member, { redesigned: true, today: "2026-11-20" });
  assert.equal(outcome.completed, false);
  assert.match(outcome.failure ?? "", /target date/);
  assert.equal(calls.some(call => call.stage === "goal"), false);
});

test("a later coach recommendation does not silently change an already selected type", async () => {
  const { coach } = scripted({
    clarify: [{ objective: "Develop testing skills.", recommendedKind: "personal-development", concern: "How will you learn?" }],
    objective: [{ objective: "Develop testing skills through practice.", recommendedKind: "leadership" }],
  });
  const scenario = { ...base, typeChoice: "recommended" as const, respondToFeedback: true, goals: [], endAtObjective: true };
  const { outcome } = await runCurrentFlow(scenario, coach, { answer: async () => "Through practice" }, { redesigned: true });
  assert.equal(outcome.kind, "personal-development");
  assert.equal(outcome.recommendedKind, "leadership");
});

test("feedback without a revised objective does not resolve an unchosen type", async () => {
  const { coach } = scripted({
    clarify: [{ objective: "Develop testing skills.", concern: "How will you learn?" }],
    objective: [{ concern: "More detail is needed.", recommendedKind: "leadership" }],
  });
  const scenario = { ...base, typeChoice: "recommended" as const, respondToFeedback: true, goals: [], endAtObjective: true };
  const { outcome } = await runCurrentFlow(scenario, coach, { answer: async () => "Through practice" }, { redesigned: true });
  assert.equal(outcome.completed, false);
  assert.match(outcome.failure ?? "", /type needs a member choice/);
});

test("replay uses a stable fixture date unless a member date is supplied", async () => {
  const { coach } = scripted({ clarify: [{ objective: "Help staff." }], actions: [{ actions: ["Try captions"], suggestedDate: "2026-11-10" }], goal: [{ goal: "By 10 November 2026, try captions." }] });
  const { outcome } = await runCurrentFlow({ ...base, goals: [{ action: 0, date: "2026-11-10" }] }, coach, member, { redesigned: true });
  assert.equal(outcome.completed, true);
});


test("a member may explicitly clear details after an unchanged revision", async () => {
  const { coach } = scripted({ clarify: [{ objective: "Help staff.", concern: "Who benefits?" }], objective: [{ objective: "Help staff.", concern: "More detail is needed." }] });
  const scenario = { ...base, respondToFeedback: true, goals: [], endAtObjective: true };
  const { outcome, turns } = await runCurrentFlow(scenario, coach, { answer: async () => "Trainers" }, { redesigned: true });
  assert.equal(outcome.completed, true);
  assert.equal(outcome.objective, "Help staff.");
  assert.ok(turns.some(turn => turn.type === "member" && turn.step === "objective" && turn.text === "Clear details"));
});

test("cleared feedback is omitted from subsequent goal requests", async () => {
  const { coach, calls } = scripted({
    clarify: [{ objective: "Help staff.", concern: "Who benefits?" }],
    objective: [{ objective: "Help staff.", concern: "More detail is needed." }],
    actions: [{ actions: ["Try captions"], suggestedDate: "2027-02-01" }],
    goal: [{ goal: "By 1 February 2027, try captions." }],
  });
  const scenario = { ...base, respondToFeedback: true, goals: [{ action: 0, date: "2027-02-01" }] };
  const { outcome } = await runCurrentFlow(scenario, coach, { answer: async () => "online seekers" }, { redesigned: true });
  assert.equal(outcome.completed, true);
  assert.equal(calls.find(call => call.stage === "actions")?.context.answers.some(answer => answer.answer === "online seekers"), false);
});

test("structured goal planning waits for an explicit date choice", async () => {
  const { coach, calls } = scripted({
    clarify: [{ ready:true, objective:"Help staff" }],
    actions: [{ actions:["Publish the guide"], suggestedDate:base.focus.end }],
    goal: [{ goal:"Publish the guide" }],
  });
  const { outcome } = await runCurrentFlow({...base,goals:[{action:0}]}, coach, member, {redesigned:true, structuredDates:true, today:base.focus.start});
  assert.equal(outcome.completed, false);
  assert.equal(calls.some(call => call.stage === "goal"), false);
});

test("a structured target can outlast the focus and stays separate from the goal wording", async () => {
  const { coach, calls } = scripted({
    clarify: [{ ready: true, objective: "Help staff" }],
    actions: [{ actions: ["Publish the guide"], suggestedDate: base.focus.end }],
    goal: [{ goal: "Publish the guide" }],
  });
  const date = "2027-12-31";
  const { outcome } = await runCurrentFlow({ ...base, goals: [{ action: 0, date }] }, coach, member,
    { redesigned: true, structuredDates: true, today: base.focus.start });
  assert.equal(outcome.completed, true);
  assert.equal(calls.find(call => call.stage === "goal")?.context.targetDate, date);
  assert.equal(outcome.plans[0]?.targetDate, date);
});
