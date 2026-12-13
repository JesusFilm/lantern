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

async function authoring(t: TestContext, coach: CoachProvider, touchWidth?: number) {
  const features = resolveFeatureConfig({
    LANTERN_FEATURES: "objective-ideas=on,coach=on,coach-redesign=on,smart-goal-target-date=on,weekly-goal-privacy=on",
  }, "local");
  const states = new Map(features.states);
  const f = await coachingFixture(coach, { ...features, states }, { now: () => fixtureNow });
  t.after(() => f.close());
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "spa" });
  t.after(() => vite.close());
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: "UTC", ...(touchWidth && { viewport: { width: touchWidth, height: 844 }, hasTouch: true, isMobile: true }) });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(fixtureNow);
  await page.context().addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  return { ...f, page, button, states };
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
  await f.page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true }).check();
  const other = f.page.getByLabel("Other — none of these apply");
  await other.check();
  await f.button("Back").click();
  await expect(f.page.getByLabel("Your work", { exact: true })).toHaveValue("");
  await f.button("Return to draft").click();
  await expect(objective).toHaveValue(edited);
  await expect(other).toBeChecked();
  await expect(f.page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true })).toBeChecked();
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

const unavailableReason = "Suggestions use your weekly goals from the last four weeks. Add a goal in My week to get started.";

for (const touchWidth of [undefined, 390, 768]) {
  test(`empty history explains the disabled suggestion on both drafting screens on ${touchWidth ? touchWidth + "px touch screen" : "desktop"}`, async t => {
    const f = await authoring(t, { async suggest() { throw Error("Unexpected inference"); } }, touchWidth);
    let requests = 0;
    f.page.on("request", request => { if (request.url().endsWith("/weekly-lookback/directions")) requests++; });
    const created = await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] });
    await f.page.goto(f.origin + "/?focus=" + (await created.json()).id);
    await f.button("Add objective").click();
    for (const mode of ["Add objective", "Guide with AI"]) {
      if (mode === "Guide with AI") await f.button(mode).click();
      const trigger = f.button("Suggest objectives");
      const info = f.button("Why are objective suggestions unavailable?");
      await expect(info).toBeVisible();
      await expect(trigger).toBeDisabled();
      await trigger.click({ force: true });
      await expect(f.page.getByRole("dialog")).toHaveCount(0);
      if (touchWidth) {
        const explanation = f.page.getByText(unavailableReason, { exact: true });
        await expect(info).toHaveAttribute("aria-expanded", "false");
        await expect(explanation).toBeHidden();
        const nextControl = mode === "Guide with AI" ? f.page.getByLabel("Your work", { exact: true }) : f.button("Write myself");
        const before = await nextControl.evaluate(el => el.getBoundingClientRect().top + el.ownerDocument.defaultView!.scrollY);
        await info.tap();
        await expect(info).toHaveAttribute("aria-expanded", "true");
        assert.ok(await nextControl.evaluate(el => el.getBoundingClientRect().top + el.ownerDocument.defaultView!.scrollY) > before);
        await expect(explanation).toBeVisible();
        await info.tap();
        await expect(explanation).toBeHidden();
      } else {
        const tooltip = f.page.getByRole("tooltip");
        await info.hover();
        await expect(tooltip).toHaveText(unavailableReason);
        await f.page.keyboard.press("Escape");
        await expect(tooltip).toBeHidden();
        await f.page.mouse.move(0, 0);
        await expect(tooltip).toBeHidden();
        await info.focus();
        await expect(tooltip).toBeVisible();
        await info.press("Escape");
        await expect(tooltip).toBeHidden();
        await expect(info).toBeFocused();
      }
    }
    await f.page.getByLabel("Your work", { exact: true }).fill("Prepare an objective from scratch");
    assert.equal(requests, 0);
  });
}

test("returning to a draft after saving the first weekly goal enables suggestions and preserves writing", async t => {
  const f = await authoring(t, { async suggest() { throw Error("Unexpected inference"); } });
  const created = await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] });
  await f.page.goto(f.origin + "/?focus=" + (await created.json()).id);
  await f.button("Add objective").click();
  await f.button("Write myself").click();
  const objective = f.page.getByLabel("Objective", { exact: true });
  await objective.fill("Keep my writing");
  await expect(f.button("Why are objective suggestions unavailable?")).toBeVisible();
  assert.equal((await f.request("member", "/api/weeks/2026-11-30/plans", "POST", {
    version: 0, goals: [{ text: "Review onboarding", links: [] }],
  })).status, 201);
  await objective.evaluate(el => el.ownerDocument.defaultView!.dispatchEvent(new Event("focus")));
  await expect(f.button("Suggest objectives")).toBeEnabled();
  await expect(f.button("Why are objective suggestions unavailable?")).toHaveCount(0);
  await expect(objective).toHaveValue("Keep my writing");
});

test("an unavailable history check can be retried without treating a failure as empty history", async t => {
  const f = await authoring(t, { async suggest() { throw Error("Unexpected inference"); } });
  await f.page.route("**/api/weekly-lookback/availability", route => route.fulfill({ status: 503 }));
  const created = await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] });
  await f.page.goto(f.origin + "/?focus=" + (await created.json()).id);
  await f.button("Add objective").click();
  await expect(f.page.getByText("Couldn’t check your weekly goals.")).toBeVisible();
  await expect(f.button("Suggest objectives")).toBeDisabled();
  await expect(f.button("Why are objective suggestions unavailable?")).toHaveCount(0);
  await f.page.unroute("**/api/weekly-lookback/availability");
  await f.button("Try again").click();
  await expect(f.button("Why are objective suggestions unavailable?")).toBeVisible();
});

test("dismissing objective ideas by Escape or Close restores focus to the invoking button", async t => {
  const f = await authoring(t, { async suggest(_system, _text, validate) { return validate({ directions: [] }); } });
  assert.equal((await f.request("member", "/api/weeks/2026-11-30/plans", "POST", {
    version: 0, goals: [{ text: "Review onboarding", links: [], visibility: "private" }],
  })).status, 201);
  const created = await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] });
  assert.equal(created.status, 201);
  await f.page.goto(f.origin + "/?focus=" + (await created.json()).id);
  await f.button("Add objective").click();
  await f.button("Write myself").click();
  const trigger = f.button("Suggest objectives");
  await expect(trigger).toBeEnabled();
  await expect(f.button("Why are objective suggestions unavailable?")).toHaveCount(0);
  for (const key of ["Escape", "Enter"]) {
    await trigger.press("Enter");
    const close = f.button("Close suggestions");
    await expect(f.page.getByText("No distinct new objective stood out in your recent goals.")).toBeVisible();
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

test("a guided goal after the focus end keeps its date through refinement, review and save", async t => {
  const action = "Test the setup guide with new reviewers";
  const proposal = "Ask new reviewers to record unclear steps in the setup guide";
  const targetDate = `${fixtureYear + 1}-01-15`;
  const dates: string[] = [];
  const f = await authoring(t, { async suggest(_system, payload, validate) {
    const input = JSON.parse(payload);
    if (input.goals) return validate({
      directions: [{ wording: idea, why: "You planned reviewer training.", sources: [input.goals[0].id] }],
    });
    if (input.stage === "actions") return validate({ actions: [action] });
    dates.push(input.context.targetDate);
    return validate({ goal: input.context.entry === "goal-refinement" ? proposal : action });
  } });
  const id = await pickGuidedIdea(f);
  await f.page.getByLabel("Other — none of these apply").check();
  await f.button("Next").click();
  await f.button(action).click();
  const date = f.page.getByLabel("Target date", { exact: true });
  await date.fill("2026-12-02");
  await f.button("Draft goal").click();
  await expect(f.page.getByRole("alert")).toContainText("today or later");
  assert.deepEqual(dates, []);
  await date.fill(targetDate);
  await f.button("Draft goal").click();
  await f.button("Refine this goal with AI").click();
  await f.button("Use this wording").click();
  assert.deepEqual(dates, [targetDate, targetDate]);
  await f.button("Review draft").click();
  await expect(f.page.locator(`time[datetime="${targetDate}"]`)).toBeVisible();
  await f.button("Save draft").click();
  await expect(f.button("Edit objective")).toBeVisible();
  await f.page.reload();
  await expect(f.page.getByText(proposal, { exact: true })).toBeVisible();
  const saved = await (await f.request("member", "/api/focuses/" + id)).json();
  assert.deepEqual(saved.sections[0].goalTargetDates, [{ goal: 0, targetDate }]);
});

test("refinement preserves saved opt-outs after target date editing is hidden", async t => {
  const f = await authoring(t, { async suggest(_system, _payload, validate) {
    return validate({ goal: "By 30 June 2027, record reviewer feedback." });
  } });
  const created = await f.request("member", "/api/focuses", "POST", {
    ...draft, sections: [{ kind: "normal", objective: idea, goals: ["Test the guide"], alignment: { other: true, initiatives: [] } }],
    goalDateChanges: [{ section: 0, goal: 0, targetDate: null }],
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  f.states.set("smart-goal-target-date", "off");
  await editSavedGoals(f, id);
  await f.button("Refine this goal with AI").click();
  await expect(f.page.getByLabel("Target date for this goal")).toHaveCount(0);
  await f.button("Use this wording").click();
  await f.button("Review draft").click();
  await f.button("Save draft").click();
  await expect(f.button("Edit objective")).toBeVisible();
  const saved = await (await f.request("member", "/api/focuses/" + id)).json();
  assert.deepEqual(saved.sections[0].goals, ["record reviewer feedback."]);
  assert.deepEqual(saved.sections[0].goalTargetDates, [{ goal: 0, targetDate: null }]);
});

test("discarding a suggested goal clears both its deadline and its opt-out", async t => {
  const actions = ["Test the guide", "Interview a new reviewer"];
  const f = await authoring(t, { async suggest(_system, payload, validate) {
    const { goals } = JSON.parse(payload);
    if (goals) return validate({
      directions: [{ wording: idea, why: "You planned reviewer training.", sources: [goals[0].id] }],
    });
    return validate({ actions });
  } });
  await pickGuidedIdea(f);
  await f.page.getByLabel("Other — none of these apply").check();
  await f.button("Next").click();
  await f.button(actions[0]!).click();
  const date = f.page.getByLabel("Target date", { exact: true });
  const optOut = f.page.getByLabel("No target date", { exact: true });
  for (const next of [actions[1]!, actions[0]!]) {
    if (next === actions[1]) await date.fill("2028-03-01");
    else await optOut.check();
    f.page.once("dialog", dialog => dialog.accept());
    await f.button("Back").click();
    await f.button(next).click();
    await expect(optOut).not.toBeChecked();
    await expect(date).toHaveValue("");
  }
});
