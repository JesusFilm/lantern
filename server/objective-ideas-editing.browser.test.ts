import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture, draft } from "./coach-test-support.js";
import type { CoachProvider } from "./coach-provider.js";
import { resolveFeatureConfig } from "./features.js";
import { fixtureYear } from "./fixture-dates.js";

const idea = "Help reviewers find their onboarding steps";
const fixtureNow = new Date("2026-12-03T12:00:00Z");

async function authoring(t: TestContext, coach: CoachProvider) {
  const features = resolveFeatureConfig({
    LANTERN_FEATURES: "objective-ideas=on,coach=on,coach-redesign=on,smart-goal-target-date=on",
  }, "local");
  const f = await coachingFixture(coach, features, { now: () => fixtureNow });
  t.after(() => f.close());
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "spa" });
  t.after(() => vite.close());
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: "UTC" });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(fixtureNow);
  await page.context().addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  return { ...f, page, button };
}

async function pickGuidedIdea(f: Awaited<ReturnType<typeof authoring>>) {
  const weekly = await f.request("member", "/api/weeks/2026-11-30/plans", "POST", {
    version: 0, goals: [{ text: "Prepare reviewer training", links: [] }],
  });
  assert.equal(weekly.status, 201);
  const created = await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] });
  assert.equal(created.status, 201);
  const focus = await created.json();
  await f.page.goto(f.origin + "/?focus=" + focus.id);
  await f.button("Add objective").click();
  await f.button("Guide with AI").click();
  await f.button("Suggest objectives").click();
  await f.button(idea).click();
  return focus.id as string;
}

test("Back from an edited weekly idea lets the member return and save without re-generating it", async t => {
  const f = await authoring(t, { async suggest(_system, payload, validate) {
    const { goals } = JSON.parse(payload);
    return validate({ directions: [{ wording: idea, why: "You planned reviewer training.", sources: [goals[0].id] }] });
  } });
  const id = await pickGuidedIdea(f);
  const objective = f.page.getByLabel("Objective", { exact: true });
  const edited = "Help the first two reviewers lead their own onboarding";
  await objective.fill(edited);
  await f.page.getByRole("radio", { name: "Leadership", exact: true }).check();
  const other = f.page.getByLabel("Other — none of these apply");
  await other.check();
  await f.button("Back").click();
  await expect(f.page.getByLabel("Your work", { exact: true })).toHaveValue("");
  await f.button("Return to draft").click();
  await expect(objective).toHaveValue(edited);
  await expect(other).toBeChecked();
  await expect(f.page.getByRole("radio", { name: "Leadership", exact: true })).toBeChecked();
  await objective.fill("");
  await f.button("Back").click();
  await f.button("Return to draft").click();
  await expect(objective).toHaveValue("");
  await objective.fill(edited);
  await f.button("Save objective").click();
  await expect(f.button("Edit objective")).toBeVisible();
  const saved = await (await f.request("member", "/api/focuses/" + id)).json();
  assert.equal(saved.sections[0].objective, edited);
});

test("editing a drafted goal keeps its feedback for refining that goal alone", async t => {
  const action = "Walk through the checklist with one reviewer";
  const feedback = "Ask which instructions were unclear.";
  const f = await authoring(t, { async suggest(_system, payload, validate) {
    const input = JSON.parse(payload);
    if (input.goals) return validate({
      directions: [{ wording: idea, why: "You planned reviewer training.", sources: [input.goals[0].id] }],
    });
    if (input.stage === "actions") return validate({ actions: [action] });
    if (input.context.entry === "goal-refinement") return validate({ goal: "Ask the reviewer which instructions need examples" });
    return validate({ goal: action, concern: feedback });
  } });
  await pickGuidedIdea(f);
  await f.page.getByLabel("Other — none of these apply").check();
  await f.button("Next").click();
  await f.button(action).click();
  await f.page.getByLabel("No target date",{exact:true}).check();
  await f.button("Draft goal").click();
  await expect(f.page.getByText(feedback, { exact: true })).toBeVisible();
  const field = f.page.getByLabel("SMART goal 1", { exact: true });
  const edited = (await field.inputValue()) + " Include the intake form.";
  await field.click();
  await field.fill(edited);
  await expect(f.page.getByText(feedback, { exact: true })).toBeVisible();
  await f.button("Write my own goal").click();
  const sibling = "Read the field notes";
  await f.page.getByLabel("SMART goal 2", { exact: true }).fill(sibling);
  const coaching = f.page.getByRole("region", { name: "Goal coaching" });
  await expect(coaching.nth(1)).not.toContainText(feedback);
  const sent = f.page.waitForRequest(req => req.url().endsWith("/api/coach/suggest") && req.method() === "POST");
  await coaching.first().getByRole("button", { name: "Refine this goal with AI" }).click();
  const { context } = (await sent).postDataJSON();
  assert.equal(context.goal, edited);
  assert.equal(context.concern, feedback);
  assert.deepEqual(context.siblings, [sibling]);
  await expect(f.button("Use this wording")).toBeVisible();
  await expect(field).toHaveValue(edited);
});

test("dismissing objective ideas by Escape or Close restores focus to the invoking button", async t => {
  const f = await authoring(t, { async suggest() { throw Error("Empty history should skip inference"); } });
  const created = await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] });
  assert.equal(created.status, 201);
  await f.page.goto(f.origin + "/?focus=" + (await created.json()).id);
  await f.button("Add objective").click();
  await f.button("Write myself").click();
  const trigger = f.button("Suggest objectives");
  for (const key of ["Escape", "Enter"]) {
    await trigger.press("Enter");
    const close = f.button("Close suggestions");
    await expect(close).toBeFocused();
    await close.press(key);
    await expect(f.page.getByRole("dialog")).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});

async function editSavedGoals(f: Awaited<ReturnType<typeof authoring>>, focusId: string) {
  await f.page.goto(f.origin + "/?focus=" + focusId);
  await f.button("Edit objective").click();
  await f.button("Switch to Guide with AI").click();
  await f.button("Continue without changes").click();
}

test("resolving a refinement with the keyboard returns focus to the selected goal", async t => {
  const f = await authoring(t, { async suggest(_system, _payload, validate) {
    return validate({ goal: "Record each reviewer's question" });
  } });
  const original = `By 31 December ${fixtureYear}, discuss the guide with one reviewer`;
  const created = await f.request("member", "/api/focuses", "POST", {
    ...draft, goalDateChanges:[{section:0,goal:0,targetDate:null},{section:0,goal:1,targetDate:draft.end}], sections: [{ ...draft.sections[0], goals: ["Publish the checklist", original] }],
  });
  assert.equal(created.status, 201);
  await editSavedGoals(f, (await created.json()).id);
  const goal = f.page.getByLabel("SMART goal 2", { exact: true });
  const refine = f.page.getByRole("region", { name: "Goal coaching" }).nth(1)
    .getByRole("button", { name: "Refine this goal with AI" });
  for (const choice of ["Keep original", "Use this wording"]) {
    await refine.press("Enter");
    await expect(f.button("Use this wording")).toBeVisible();
    await f.button(choice).press("Enter");
    if (choice === "Keep original") {
      await expect(refine).toBeFocused();
      await expect(goal).toHaveValue(original);
    } else {
      await expect(goal).toBeFocused();
      await expect(goal).toHaveValue(/record each reviewer's question/i);
    }
  }
});

test("refining a dated goal keeps its saved past deadline in the proposal, review and saved focus", async t => {
  const f = await authoring(t, { async suggest(_system, _payload, validate) {
    return validate({ goal: "Record the reviewer's feedback" });
  } });
  const sibling = "Publish the checklist";
  const targetDate = "2026-11-15";
  const original = `By 31 December ${fixtureYear}, discuss the guide`;
  const created = await f.request("member", "/api/focuses", "POST", {...draft, sections:[]});
  assert.equal(created.status, 201);
  const focus = await created.json();
  const path = "/api/focuses/" + focus.id;
  // The member picked this date before it passed.
  await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [focus.id, JSON.stringify([{
    kind:"normal",objective:idea,goals:[sibling,original],alignment:{other:true,initiatives:[]},goalTargetDates:[{goal:1,targetDate}],
  }])]);
  await editSavedGoals(f, focus.id);
  await f.page.getByRole("region", { name: "Goal coaching" }).nth(1)
    .getByRole("button", { name: "Refine this goal with AI" }).click();
  const proposal = "Record the reviewer's feedback";
  await expect(f.page.getByText(proposal, { exact: true })).toBeVisible();
  await expect(f.page.getByLabel("Target date for this goal")).toHaveCount(0);
  await expect(f.page.getByLabel("SMART goal 2", { exact: true })).toHaveValue(original);
  await f.button("Use this wording").click();
  await f.button("Review draft").click();
  await expect(f.page.getByText(proposal, { exact: true })).toBeVisible();
  await expect(f.page.locator('time[datetime="2026-11-15"]')).toBeVisible();
  await f.button("Save draft").click();
  await expect(f.button("Edit objective")).toBeVisible();
  await f.page.reload();
  await expect(f.page.getByText(proposal, { exact: true })).toBeVisible();
  const saved = await (await f.request("member", path)).json();
  assert.deepEqual(saved.sections[0].goals, [sibling, proposal]);
  assert.deepEqual(saved.sections[0].goalTargetDates, [{ goal: 1, targetDate }]);
});
