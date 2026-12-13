import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyGoalDate, lowerCaseOrdinaryOpening } from "../shared/goal-wording.js";
import { datedGoal, validateSuggestion } from "./coach-contract.js";

test("only an ordinary capitalised opening word is lower-cased after the date", () => {
  for (const [action, expected] of [
    ["A short video", "a short video"],
    ["Build a working prototype", "build a working prototype"],
    ["Don’t wait for approval", "don’t wait for approval"],
    ["Don't wait for approval", "don't wait for approval"],
    ["Review logs", "review logs"],
    ["I", "I"],
    ["QA", "QA"],
    ["GitHub", "GitHub"],
    ["I will review the logs", "I will review the logs"],
    ["I'm reviewing the logs", "I'm reviewing the logs"],
    ["I’ll review the logs", "I’ll review the logs"],
    ["QA the release", "QA the release"],
    ["API changes reviewed", "API changes reviewed"],
    ["GitHub issues triaged", "GitHub issues triaged"],
    ["iOS build verified", "iOS build verified"],
    ["Q3 plan agreed", "Q3 plan agreed"],
    ["3 reviews completed", "3 reviews completed"],
    ["build already lower case", "build already lower case"],
    ["", ""],
  ] as const) assert.equal(lowerCaseOrdinaryOpening(action), expected, action);
});

test("a goal gets the selected date while preserving casing after a model deadline", () => {
  assert.equal(
    datedGoal("By 31 March 2027, Build a working prototype that generates a single gospel video.", "2027-03-31"),
    "By 31 March 2027, Build a working prototype that generates a single gospel video.",
  );
  assert.equal(datedGoal("By 31 March 2027, Jesus Film Project volunteers review captions.", "2027-03-31"), "By 31 March 2027, Jesus Film Project volunteers review captions.");
  assert.equal(datedGoal(" Build", "2027-03-31"), "By 31 March 2027, build");
  assert.equal(datedGoal("Review logs", "2027-03-31"), "By 31 March 2027, review logs");
  assert.equal(datedGoal("QA the release", "2027-03-31"), "By 31 March 2027, QA the release");
  assert.equal(datedGoal("I will ship it", "2027-03-31"), "By 31 March 2027, I will ship it");
});

test("a refinement with a leading date shows the member's chosen deadline once", () => {
  const reply = validateSuggestion("goal", {goal:"By May 24, 2027, document the onboarding step and record what helped."}, [], true,
    {entry:"goal-refinement",date:"2027-05-24",end:"2027-05-24"});
  assert.equal(reply.goal, "By 24 May 2027, document the onboarding step and record what helped.");
});

test("a refinement that introduces another inline deadline is rejected before it can replace the draft", () => {
  for (const deadline of ["May 31, 2027", "31 May 2027", "2027-05-31", "the end of May 2027", "May 31", "31 May"]) {
    assert.throws(() => validateSuggestion("goal", { goal: "Record feedback from the May 8 workshop by " + deadline + "." },
      [], true, { entry: "goal-refinement", date: "2027-05-24", end: "2027-05-24", goal: "Record feedback from the May 8 workshop." }));
  }
});

test("refinement preserves the member's comparison cutoffs and strips a yearless leading deadline", () => {
  const original = "Compare applications received by May 8 with applications received by May 15.";
  const reply = validateSuggestion("goal", { goal: "By May 31, " + original + " Record the difference." }, [], true,
    { entry: "goal-refinement", date: "2027-05-24", end: "2027-05-24", goal: original });
  assert.equal(reply.goal, "By 24 May 2027, " + original + " Record the difference.");
});

test("a rewrite declines added or omitted cutoff dates even when they match the saved deadline", () => {
  const source = "Count applications received by May 8 and compare with May 15.";
  const ctx = { entry: "goal-refinement" as const, date: "2027-05-24", end: "2027-05-24", goal: source };
  for (const goal of [
    "Count applications received by May 8 and compare with all applications.",
    source + " Count applications received by 24 May 2027 separately.",
    source + " Record the results by 31/05/2027.",
    source + " Circulate the results by next Friday.",
    source + " Publish the totals by the end of the month.",
  ]) {
    assert.throws(() => validateSuggestion("goal", { goal }, [], true, ctx));
  }
});

test("an explicit opt-out removes a generated weekday deadline", () => {
  const reply = validateSuggestion("goal", { goal: "By Friday, publish the checklist." }, [], true,
    { entry: "goal", targetDate: null, date: "", end: "2027-05-24" });
  assert.equal(reply.goal, "publish the checklist.");
});

test("opted-out coaching preserves member cutoffs and rejects invented deadlines inside the action", () => {
  const context = { entry:"goal" as const, targetDate:null, date:"", end:"2027-05-24", action:"Compare requests received by May 8." };
  const rewrite = (goal: string) => validateSuggestion("goal", {goal}, [], true, context);
  assert.throws(() => rewrite("Compare requests received by May 8 and publish the results by Friday."));
  for (const deadline of ["within two weeks", "in 14 business days", "within the next month", "two weeks from now", "by close of business", "by March", "before the launch"]) {
    assert.throws(() => rewrite("Compare requests received by May 8 and share the findings " + deadline + "."));
  }
  assert.equal(rewrite("Compare requests received by May 8 and share the findings.").goal, "Compare requests received by May 8 and share the findings.");
});

test("grouping by an attribute and rephrasing after a cutoff preserve the member's timing", () => {
  for (const [action, goal] of [
    ["Group requests for each team.", "Group requests by team."],
    ["Sort issues according to priority.", "Sort issues by priority."],
    ["Use the approved list to compare requests received by May 8.", "Compare requests received by May 8 with the approved list."],
  ] as const) {
    const result = validateSuggestion("goal", {goal}, [], true, {entry:"goal",targetDate:null,date:"",end:"2027-05-24",action});
    assert.equal(result.goal, goal);
  }
});

test("both coaching modes keep the selected deadline without adding a second one", () => {
  for (const redesigned of [false, true]) {
    const draft = (goal: string, action = "Publish the setup guide.") =>
      validateSuggestion("goal", { goal }, [], redesigned, {
        entry: "goal", date: "2027-12-31", end: "2027-06-30", action,
      }).goal;
    assert.throws(() => draft("Publish the setup guide by 30 June 2027."));
    assert.equal(draft("By 30 June, publish the setup guide."), "By 31 December 2027, publish the setup guide.");
    const action = "Compare applications received by 30 June with those received by 31 July.";
    assert.equal(draft(action, action), "By 31 December 2027, compare applications received by 30 June with those received by 31 July.");
  }
});

test("dated coaching replaces yearless prefixes and rejects new timing inside a goal", () => {
  for (const redesigned of [false, true]) {
    for (const entry of ["goal", "goal-refinement"] as const) {
      const draft = (goal: string, source = "Publish the setup guide.") =>
        validateSuggestion("goal", { goal }, [], redesigned, {
          entry, date: "2027-12-31", end: "2027-06-30",
          ...(entry === "goal" ? { action: source } : { goal: source }),
        }).goal;
      for (const period of ["the end of June", "June", "the end of Q2", "Q2"]) {
        assert.throws(() => draft("Publish the setup guide by " + period + "."));
        assert.equal(draft("By " + period + ", publish the setup guide."), "By 31 December 2027, publish the setup guide.");
      }
      for (const added of ["within two weeks", "by close of business", "before the launch"]) {
        assert.throws(() => draft("Publish the setup guide " + added + "."));
      }
      const source = "Count applications received by the end of June.";
      assert.equal(draft(source, source), "By 31 December 2027, count applications received by the end of June.");
    }
  }
});

test("a model cannot add a September or bare-year deadline to a goal", () => {
  for (const redesigned of [false, true]) {
    for (const targetDate of [undefined, "2027-12-31", null]) {
      const draft = (goal: string) => validateSuggestion("goal", { goal }, [], redesigned, {
        entry: "goal", date: targetDate === null ? "" : "2027-12-31", end: "2027-06-30",
        action: "Publish the setup guide.", ...(targetDate !== undefined && { targetDate }),
      }).goal;
      for (const deadline of ["30 Sept 2027", "Sept. 30, 2027", "2028"]) {
        assert.throws(() => draft("Publish the setup guide by " + deadline + "."));
        assert.equal(draft("By " + deadline + ", publish the setup guide."),
          targetDate === undefined ? "By 31 December 2027, publish the setup guide." : "publish the setup guide.");
      }
    }
  }
});

test("legacy date prefixes accept September abbreviations without accepting partial month names", () => {
  for (const month of ["Sep", "Sept", "Sept.", "September"]) {
    assert.equal(legacyGoalDate("By 30 " + month + " 2027, publish the setup guide."), "2027-09-30");
  }
  assert.equal(legacyGoalDate("By 30 Septem 2027, publish the setup guide."), undefined);
});
