import assert from "node:assert/strict";
import { test } from "node:test";
import { lowerCaseOrdinaryOpening } from "../shared/goal-wording.js";
import { datedGoal } from "./coach-contract.js";

test("only an ordinary capitalised opening word is lower-cased after the date", () => {
  for (const [action, expected] of [
    ["Build a working prototype", "build a working prototype"],
    ["Don’t wait for approval", "don’t wait for approval"],
    ["Don't wait for approval", "don't wait for approval"],
    ["Review logs", "review logs"],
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

test("a model-written goal gets the selected date and a lower-case action", () => {
  assert.equal(
    datedGoal("By 31 March 2027, Build a working prototype that generates a single gospel video.", "2027-03-31"),
    "By 31 March 2027, build a working prototype that generates a single gospel video.",
  );
  assert.equal(datedGoal("Review logs", "2027-03-31"), "By 31 March 2027, review logs");
  assert.equal(datedGoal("QA the release", "2027-03-31"), "By 31 March 2027, QA the release");
  assert.equal(datedGoal("I will ship it", "2027-03-31"), "By 31 March 2027, I will ship it");
});
