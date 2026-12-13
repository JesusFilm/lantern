import { historicalFocus } from "./coach-test-support.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture, draft } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";

async function browserFixture(coach?: Parameters<typeof coachingFixture>[0], features?: Parameters<typeof coachingFixture>[1], hasTouch = false) {
  const f = await coachingFixture(coach, features, {now: () => new Date("2026-11-01T12:00:00Z")}),
    vite = await createServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch(),
    context = await browser.newContext({ hasTouch, timezoneId: "UTC" });
  await context.addCookies([
    { name: "lantern-session", value: "member", url: f.origin },
  ]);
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  page.setDefaultTimeout(3000);
  return {
    ...f,
    page,
    async close() {
      await browser.close();
      await vite.close();
      await f.close();
    },
  };
}
test("undated quick add and edit retain duplicate wording for correction", async () => {
  const features = resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=off,coach=off" }, "local");
  const f = await browserFixture(undefined, features);
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    const path = "/api/focuses/" + saved.id;
    const page = f.page;
    await page.goto(f.origin + "/?focus=" + saved.id);
    await page.getByRole("button", { name: "+ Add SMART goal" }).click();
    const text = page.getByLabel("SMART goal", { exact: true });
    const duplicate = draft.sections[0]!.goals[0]!.toUpperCase();
    const save = page.getByRole("button", { name: "Save changes" });
    await expect(page.getByLabel("Target date")).toHaveCount(0);
    await text.fill(duplicate);
    await save.click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/goal 1/i);
    await expect(text).toHaveValue(duplicate);
    assert.deepEqual(await (await f.request("member", path)).json(), saved);

    await text.fill("Publish findings");
    await save.click();
    const row = page.locator(".read-goal").filter({ hasText: "Publish findings" });
    await row.getByRole("button", { name: "Edit" }).click();
    await text.fill(duplicate);
    await save.click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/goal 1/i);
    await expect(text).toHaveValue(duplicate);
    const current = await (await f.request("member", path)).json();
    assert.equal(current.version, saved.version + 1);
    assert.deepEqual(current.sections[0].goals, [...draft.sections[0]!.goals, "Publish findings"]);
  } finally { await f.close(); }
});

test("manual and guided objective editors retain a repeated goal for correction without calling the coach", async () => {
  let calls = 0;
  const f = await browserFixture({ async suggest() { calls++; throw new Error("Unexpected suggestion"); } },
    resolveFeatureConfig({ LANTERN_FEATURES: "coach=on,coach-redesign=on,smart-goal-target-date=off" }, "local"));
  try {
    const section = { ...draft.sections[0]!, alignment: { other: true, initiatives: [] } };
    const saved = await (await f.request("member", "/api/focuses", "POST", { ...draft, sections: [section] })).json();
    const path = "/api/focuses/" + saved.id;
    const page = f.page;
    await page.goto(f.origin + "/?focus=" + saved.id);
    await page.getByRole("button", { name: "Edit objective", exact: true }).click();
    await page.getByRole("button", { name: "Add SMART goal", exact: true }).click();
    const second = page.getByLabel("SMART goal 2", { exact: true });
    const duplicate = section.goals[0]!.toUpperCase();
    await second.fill(duplicate);
    const save = page.getByRole("button", { name: "Save objective" });
    await save.click();
    await expect(page.getByRole("alert")).toContainText(/goal 1/i);
    await expect(second).toHaveValue(duplicate);
    await page.getByRole("button", { name: "Switch to Guide with AI", exact: true }).click();
    await page.getByRole("button", { name: "Continue without changes" }).click();
    await save.click();
    await expect(page.getByRole("alert")).toContainText(/goal 1/i);
    assert.deepEqual(await (await f.request("member", path)).json(), saved);
    await page.getByRole("button", { name: "Switch to Write myself", exact: true }).click();
    await expect(second).toHaveValue(duplicate);
    await second.fill("Publish the deployment checklist");
    await save.click();
    await expect(page.getByRole("button", { name: "Edit objective", exact: true })).toBeVisible();
    const current = await (await f.request("member", path)).json();
    assert.deepEqual(current.sections[0].goals, [...section.goals, "Publish the deployment checklist"]);
    assert.equal(current.version, saved.version + 1);
    assert.equal(calls, 0);
  } finally { await f.close(); }
});

test("identical goals retain their own dates through removal and authoring method switches", async () => {
  let calls = 0;
  const f = await browserFixture({ async suggest() { calls++; throw new Error("Unexpected suggestion"); } }, resolveFeatureConfig({LANTERN_FEATURES:"smart-goal-target-date=on,coach-redesign=off"}, "local"));
  try {
    const saved = await historicalFocus(f);
    const path = "/api/focuses/" + saved.id;
    const text = "By 1 November, review the deployment log";
    const historical = { ...saved.sections[0], goals: [...saved.sections[0].goals, text, text],
      goalTargetDates: [{ goal: 1, targetDate: "2026-12-01" }, { goal: 2, targetDate: "2026-12-06" }] };
    await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify([historical])]);
    const page = f.page;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(f.origin + "/?focus=" + saved.id);
    const row = page.locator(".read-goal").last();
    await row.getByRole("button", { name: "Edit" }).click();
    const wording = page.getByLabel("SMART goal", { exact: true });
    const date = page.getByLabel("Target date", { exact: true });
    await wording.fill("Discard this wording");
    await date.fill("2026-12-05");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(wording).toHaveValue(text);
    await expect(date).toHaveValue("2026-12-06");
    await wording.fill(text + " twice");
    const patched = page.waitForResponse(response =>
      response.request().method() === "PATCH" && response.url().endsWith(path + "/sections/0/goals/2"));
    await page.getByRole("button", { name: "Save changes" }).click();
    assert.equal((await patched).status(), 200);
    await expect(row).toContainText("Target date · 6 December 2026");

    await page.getByRole("button", { name: "Edit objective", exact: true }).click();
    await page.getByRole("button", { name: "Remove goal 2", exact: true }).click();
    await page.getByLabel("SMART goal 2", { exact: true }).fill(text);
    await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await page.getByRole("button", { name: "Write myself", exact: true }).click();
    await page.getByRole("checkbox", { name: "Other — none of these apply" }).check();
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("button", { name: "Edit objective", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator(".read-goal")).toHaveCount(2);
    await expect(row).toContainText("Target date · 6 December 2026");
    const result = await (await f.request("member", path)).json();
    assert.deepEqual(result.sections[0].goals, [...draft.sections[0]!.goals, text]);
    assert.deepEqual(result.sections[0].goalTargetDates, [{ goal: 1, targetDate: "2026-12-06" }]);
    assert.equal(calls, 0);
  } finally { await f.close(); }
});

test("lead can compare two requested versions that differ only in a goal target date", async () => {
  const f = await browserFixture(undefined, resolveFeatureConfig({LANTERN_FEATURES:"smart-goal-target-date=on,coach-redesign=off"}, "local"));
  try {
    const saved = await historicalFocus(f, {
      ...draft, sections: draft.sections.map(section => ({ ...section, alignment: { other: true, initiatives: [] } })),
    });
    const goals = "/api/focuses/" + saved.id + "/sections/0/goals";
    const request = "/api/coach/focuses/" + saved.id + "/request";
    const added = await f.request("member", goals, "POST", {
      version: saved.version, text: "Review the deployment log", targetDate: "2026-12-01",
    });
    assert.equal(added.status, 201);
    const version = (await added.json()).version;
    assert.equal((await f.request("member", request, "POST", { version })).status, 200);
    const edited = await f.request("member", goals + "/1", "PATCH", { version, targetDate: "2026-12-06" });
    assert.equal(edited.status, 200);
    assert.equal((await f.request("member", request, "POST", { version: (await edited.json()).version })).status, 200);

    await f.page.context().addCookies([{ name: "lantern-session", value: "lead", url: f.origin }]);
    await f.page.goto(f.origin + "/?page=reviews");
    await f.page.getByRole("button", { name: "Review focus" }).click();
    const comparison = f.page.locator(".cp-changes");
    await expect(comparison.getByRole("heading", { name: "Goal 2" })).toBeVisible();
    await expect(comparison.locator("del")).toHaveText("1 December 2026");
    await expect(comparison.locator("ins")).toHaveText("6 December 2026");
    await comparison.getByText(/Previous request · Draft/).click();
    await expect(comparison.locator(".read-goal").last()).toContainText("Target date · 1 December 2026");
  } finally { await f.close(); }
});

test("touch help opens beside badges and choices without changing the draft", async () => {
  const f = await browserFixture(undefined, undefined, true);
  try {
    const page = f.page;
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(f.origin + "/?focus=" + saved.id);
    const badgeHelp = page.getByRole("button", { name: "About Contribution", exact: true });
    await badgeHelp.tap();
    const tip = page.getByRole("tooltip");
    await expect(tip).toHaveText("Choose this for an outcome your work will deliver for the mission.");
    await tip.tap();
    await expect(tip).toBeVisible();
    await badgeHelp.hover();
    await page.mouse.move(0, 0);
    await expect(tip).toBeVisible();
    await badgeHelp.tap();
    await expect(tip).toBeHidden();
    await page.getByRole("button", { name: "Edit objective", exact: true }).tap();
    await expect(page.getByText(/Your career lead can see all saved objectives/)).toBeVisible();
    const info = page.getByRole("button", { name: "About Leadership assignment (optional)", exact: true });
    const label = await page.getByText("Leadership assignment (optional)", { exact: true }).boundingBox();
    const trigger = await info.boundingBox();
    assert.ok(label && trigger && trigger.x >= label.x + label.width && trigger.y < label.y + label.height);
    await info.tap();
    await expect(tip).toHaveText("Choose this for a leadership development assignment your manager has asked you to take on.");
    await page.getByRole("button", { name: "About Contribution", exact: true }).hover();
    await expect(tip).toHaveText("Choose this for a leadership development assignment your manager has asked you to take on.");
    const bounds = await tip.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y >= 0 && bounds.y + bounds.height <= 740);
    await page.getByRole("heading", { name: "Edit objective", exact: true }).tap();
    await expect(tip).toBeHidden();
    await expect(page.getByRole("radio", { name: "Contribution", exact: true })).toBeChecked();
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
  } finally { await f.close(); }
});
for (const choice of ["Other — none of these apply", "Build confidence"]) {
  test(`guided Objective Next requires alignment and clears the error on choosing ${choice}`, async () => {
    const f = await browserFixture({
      async suggest(_system, input, validate) {
        const { context } = JSON.parse(input);
        return validate(context.answers.length
          ? { ready: true, objective: "Help engineers diagnose failures", initiativeIds: [] }
          : { ready: false, question: "Who benefits?", options: ["Engineers", "Support"] });
      },
    });
    try {
      await f.request("lead", "/api/department/direction", "PUT", {
        mission: "", version: 0, initiatives: [{ name: "Build confidence", archived: false }],
      });
      const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
      await f.page.goto(f.origin + "/?focus=" + saved.id, { timeout: 15000 });
      await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
      await f.page.getByRole("button", { name: "Guide with AI", exact: true }).click();
      await f.page.getByLabel("Your work", { exact: true }).fill("I maintain build diagnostics for engineers.");
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(f.page.getByRole("dialog")).toBeHidden();
      await f.page.getByLabel("Your answer", { exact: true }).fill("Engineers investigating failed builds");
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(f.page.getByRole("dialog")).toBeHidden();
      const objective = f.page.getByLabel("Objective", { exact: true });
      await objective.fill("Help engineers diagnose build failures confidently");
      await f.page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true }).check();
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(f.page.getByRole("alert")).toHaveText("Select an initiative or Other before saving this objective.");
      await expect(objective).toHaveValue("Help engineers diagnose build failures confidently");
      assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
      const selection = f.page.getByRole("checkbox", { name: choice, exact: true });
      await selection.check();
      await expect(f.page.getByRole("alert")).toHaveCount(0);
      await selection.uncheck();
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(f.page.getByRole("alert")).toContainText("Select an initiative or Other");
      await selection.check();
      await expect(f.page.getByRole("alert")).toHaveCount(0);
      await f.page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(f.page.getByLabel("Your answer", { exact: true })).toHaveValue("Engineers investigating failed builds");
      await f.page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(f.page.getByLabel("Your work", { exact: true })).toHaveValue("I maintain build diagnostics for engineers.");
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(objective).toHaveValue("Help engineers diagnose build failures confidently");
      await expect(f.page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true })).toBeChecked();
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await f.page.getByRole("button", { name: "Write myself", exact: true }).click();
      await f.page.getByRole("button", { name: "Add SMART goal", exact: true }).click();
      await f.page.getByLabel("SMART goal 1", { exact: true }).fill("Review two failed builds by 30 November 2026.");
      await f.page.getByRole("button", { name: "Guide with AI", exact: true }).click();
      await f.page.getByRole("button", { name: "Back", exact: true }).click();
      await selection.uncheck();
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(f.page.getByRole("alert")).toContainText("Select an initiative or Other");
      await selection.check();
      await expect(f.page.getByRole("alert")).toHaveCount(0);
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(f.page.getByText("Review two failed builds by 30 November 2026.", { exact: true })).toBeVisible();
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
      await expect(f.page.getByRole("heading", { name: draft.title, exact: true })).toBeVisible();
      await f.page.reload();
      await expect(f.page.getByText("Review two failed builds by 30 November 2026.", { exact: true })).toBeVisible();
      const actual = await (await f.request("member", "/api/focuses/" + saved.id)).json();
      assert.equal(actual.version, saved.version + 1);
      assert.deepEqual(actual.sections[0], saved.sections[0]);
      assert.equal(actual.sections[1].objective, "Help engineers diagnose build failures confidently");
      assert.equal(actual.sections[1].kind, "leadership");
      assert.deepEqual(actual.sections[1].goals, ["Review two failed builds by 30 November 2026."]);
      assert.equal(actual.sections[1].alignment.other, choice.startsWith("Other"));
      assert.deepEqual(actual.sections[1].alignment.initiatives.map((i: { name: string }) => i.name), choice.startsWith("Other") ? [] : [choice]);
      assert.equal((await f.request("peer", "/api/focuses/" + saved.id)).status, 404);
      assert.equal((await f.request("outsider", "/api/focuses/" + saved.id)).status, 404);
    } finally { await f.close(); }
  });
}
test("manual editing requires an initiative or Other only for the edited objective", async () => {
  const f = await browserFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", {
      ...draft,
      sections: [draft.sections[0], { ...draft.sections[0], objective: "Another legacy objective" }],
    })).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page.getByRole("button", { name: "Edit objective", exact: true }).first().click();
    await expect(f.page.getByRole("checkbox", { name: "Other — none of these apply" })).toBeVisible();
    await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(f.page.getByRole("alert")).toContainText("Select an initiative or Other");
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
    await f.page.getByRole("checkbox", { name: "Other — none of these apply" }).check();
    await expect(f.page.getByRole("alert")).toHaveCount(0);
    await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(f.page.getByRole("heading", { name: draft.title, exact: true })).toBeVisible();
    const actual = await (await f.request("member", "/api/focuses/" + saved.id)).json();
    assert.equal(actual.sections[0].alignment.other, true);
    assert.deepEqual(actual.sections[1], saved.sections[1]);
  } finally { await f.close(); }
});
test("guided refinement displays initiative recommendations without replacing the member's choice", async () => {
  let recommendedId = "";
  const f = await browserFixture({
    async suggest(_system, _input, validate) {
      return validate({ objective: "Help engineers diagnose failures", initiativeIds: [recommendedId] });
    },
  });
  try {
    const direction = await (await f.request("lead", "/api/department/direction", "PUT", {
      mission: "", version: 0, initiatives: [{ name: "Build confidence", archived: false }],
    })).json();
    recommendedId = direction.initiatives[0].id;
    const saved = await (await f.request("member", "/api/focuses", "POST", {
      ...draft, sections: [{ ...draft.sections[0], alignment: { other: true, initiatives: [] } }, draft.sections[0]],
    })).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page.getByRole("button", { name: "Guide with AI", exact: true }).first().click();
    await f.page.getByLabel("What would you like to improve about this objective?").fill("Clarify the benefit");
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    const option = f.page.locator(".initiative-option").filter({ hasText: "Build confidence" });
    await expect(option).toContainText("AI recommended");
    await expect(option.getByRole("checkbox")).not.toBeChecked();
    await expect(f.page.getByRole("checkbox", { name: "Other — none of these apply" })).toBeChecked();
    await option.getByRole("checkbox").check();
    await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(f.page.getByRole("heading", { name: draft.title, exact: true })).toBeVisible();
    const actual = await (await f.request("member", "/api/focuses/" + saved.id)).json();
    assert.equal(actual.sections[0].alignment.initiatives[0].id, recommendedId);
    assert.equal(actual.sections[0].alignment.other, false);
    assert.deepEqual(actual.sections[1], saved.sections[1]);
  } finally { await f.close(); }
});
test("new guided recommendations leave a previously chosen Other unchanged", async () => {
  let recommendedId = "";
  const f = await browserFixture({
    async suggest(_system, _input, validate) {
      return validate({ ready: true, objective: "Help engineers", initiativeIds: [recommendedId] });
    },
  });
  try {
    const direction = await (await f.request("lead", "/api/department/direction", "PUT", {
      mission: "", version: 0, initiatives: [{ name: "Build confidence", archived: false }],
    })).json();
    recommendedId = direction.initiatives[0].id;
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
    await f.page.getByRole("button", { name: "Write myself", exact: true }).click();
    await f.page.getByRole("checkbox", { name: "Other — none of these apply" }).check();
    await f.page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await f.page.getByLabel("Your work").fill("Help engineers with builds");
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    const option = f.page.locator(".initiative-option").filter({ hasText: "Build confidence" });
    await expect(option).toContainText("AI recommended");
    await expect(option.getByRole("checkbox")).not.toBeChecked();
    await expect(f.page.getByRole("checkbox", { name: "Other — none of these apply" })).toBeChecked();
    await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(f.page.getByRole("heading", { name: draft.title, exact: true })).toBeVisible();
    const actual = await (await f.request("member", "/api/focuses/" + saved.id)).json();
    assert.equal(actual.sections[1].alignment.other, true);
    assert.deepEqual(actual.sections[1].alignment.initiatives, []);
  } finally { await f.close(); }
});
test("manual goal editing is a compact form without competing writing or coaching controls", async () => {
  const f = await browserFixture();
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", draft)
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .locator(".read-goal")
      .first()
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    await expect(
      f.page.getByRole("button", { name: /writing help/i }),
    ).toHaveCount(0);
    await expect(
      f.page.getByText(
        "What will you do, what evidence will show progress, and by when?",
        { exact: true },
      ),
    ).toHaveCount(0);
    await f.page
      .getByLabel("SMART goal", { exact: true })
      .fill("Review two build failures with engineers.");
    await f.page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(f.page.getByRole("dialog")).toHaveCount(0);
    const actual = await (
      await f.request("member", "/api/focuses/" + saved.id)
    ).json();
    assert.equal(
      actual.sections[0].goals[0],
      "Review two build failures with engineers.",
    );
    assert.equal(actual.sections[0].objective, draft.sections[0]!.objective);
  } finally {
    await f.close();
  }
});

test("manual objective authoring saves its goals once and preserves the rest of the focus", async () => {
  const f = await browserFixture({
    async suggest() {
      throw new Error("Manual authoring must not call AI");
    },
  });
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", draft)
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .getByRole("button", { name: "+ Add objective", exact: true })
      .click();
    await f.page
      .getByRole("button", { name: "Write myself", exact: true })
      .click();
    await f.page
      .getByLabel("Objective", { exact: true })
      .fill("Build confidence in interviews");
    await f.page
      .getByRole("radio", { name: "Personal development (optional)", exact: true })
      .check();
    await f.page
      .getByRole("button", { name: "Add SMART goal", exact: true })
      .click();
    await f.page
      .getByLabel("SMART goal 1", { exact: true })
      .fill("Practise two interviews with a colleague.");
    await f.page
      .getByRole("button", { name: "Add SMART goal", exact: true })
      .click();
    await f.page
      .getByLabel("SMART goal 2", { exact: true })
      .fill("Review feedback after each interview.");
    await f.page.getByRole("checkbox", { name: "Other — none of these apply" }).check();
    await f.page
      .getByRole("button", { name: "Save objective", exact: true })
      .click();
    await expect(
      f.page.getByRole("heading", { name: draft.title, exact: true }),
    ).toBeVisible();
    const actual = await (
      await f.request("member", "/api/focuses/" + saved.id)
    ).json();
    assert.equal(actual.version, saved.version + 1);
    assert.deepEqual(actual.sections[0], saved.sections[0]);
    assert.equal(actual.sections[1].kind, "personal-development");
    assert.deepEqual(actual.sections[1].goals, [
      "Practise two interviews with a colleague.",
      "Review feedback after each interview.",
    ]);
  } finally {
    await f.close();
  }
});

test("AI guides one objective with several goals and saves it once without suggestion or progress states", async () => {
  const calls: string[] = [];
  const f = await browserFixture({
    async suggest(_system, context, validate) {
      const { stage, context: c } = JSON.parse(context);
      calls.push(stage);
      if (stage === "clarify")
        return validate({
          ready: true,
          objective: "Help colleagues diagnose build failures",
          recommendedKind: "normal",
          initiativeIds: [],
        });
      if (stage === "actions")
        return validate({
          actions: ["Review two failed builds", "Test clearer messages"],
          suggestedDate: "2026-11-30",
        });
      if (stage === "goal")
        return validate({
          goal: `By 30 November 2026, ${c.action.toLowerCase()} and record what helped.`,
        });
      throw new Error(stage);
    },
  });
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", draft)
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .getByRole("button", { name: "+ Add objective", exact: true })
      .click();
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await f.page
      .getByLabel("Your work", { exact: true })
      .fill(
        "I maintain build diagnostics and help engineers find failed builds.",
      );
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(f.page.getByRole("dialog")).toBeHidden();
    await expect(f.page.getByLabel("Objective", { exact: true })).toHaveValue(
      "Help colleagues diagnose build failures",
    );
    await expect(
      f.page.getByText("(recommended)", { exact: true }),
    ).toBeVisible();
    await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(f.page.getByRole("alert")).toContainText("Select an initiative or Other");
    await f.page.getByRole("checkbox", { name: "Other — none of these apply" }).check();
    await expect(
      f.page.getByRole("button", {
        name: /Suggest wording|Use suggestion|Save progress|Resume coaching|Discard saved coaching/,
      }),
    ).toHaveCount(0);
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    for (const action of [
      "Review two failed builds",
      "Test clearer messages",
    ]) {
      await f.page
        .getByRole("button", { name: "Add SMART goal", exact: true })
        .click();
      await expect(f.page.getByRole("dialog")).toBeHidden();
      await f.page.getByRole("radio", { name: action, exact: true }).check();
      await f.page
        .getByLabel("Target date", { exact: true })
        .fill("2026-11-30");
      await f.page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(f.page.getByRole("dialog")).toBeHidden();
      await expect(
        f.page.getByLabel("SMART goal", { exact: true }),
      ).toContainText("By 30 November");
      await expect(f.page.locator(".goal-parent")).toContainText(
        "Help colleagues diagnose build failures",
      );
      await expect(f.page.locator(".goal-parent .badge")).toHaveText(
        "Contribution",
      );
      await f.page
        .getByRole("button", { name: "Add to objective", exact: true })
        .click();
    }
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      f.page.getByRole("heading", { name: "Check objective", exact: true }),
    ).toBeVisible();
    assert.equal(
      (await (await f.request("member", "/api/focuses/" + saved.id)).json())
        .version,
      saved.version,
    );
    await f.page
      .getByRole("button", { name: "Save objective", exact: true })
      .click();
    await expect(
      f.page.getByRole("heading", { name: draft.title, exact: true }),
    ).toBeVisible();
    const actual = await (
      await f.request("member", "/api/focuses/" + saved.id)
    ).json();
    assert.equal(actual.version, saved.version + 1);
    assert.equal(actual.sections[1].goals.length, 2);
    assert.deepEqual(actual.sections[0], saved.sections[0]);
    assert.deepEqual(calls, ["clarify", "actions", "goal", "actions", "goal"]);
    assert.equal(
      (
        await (
          await f.request("member", "/api/coach/focuses/" + saved.id)
        ).json()
      ).checkpoint,
      null,
    );
  } finally {
    await f.close();
  }
});

test("switching between manual and guided keeps existing wording, goals, type and alignment; cancel saves nothing", async () => {
  const calls: string[] = [];
  const f = await browserFixture({
    async suggest(_system, context, validate) {
      const { stage } = JSON.parse(context);
      calls.push(stage);
      return validate({
        actions: ["Ask a colleague for feedback", "Practise an interview"],
        suggestedDate: "2026-12-01",
      });
    },
  });
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", {
        ...draft,
        sections: [
          {
            ...draft.sections[0],
            kind: "leadership",
            alignment: { initiatives: [], other: true },
            goals: ["Pair on two workshops", "Review facilitator feedback"],
          },
        ],
      })
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await expect(
      f.page.getByText(saved.sections[0].objective, { exact: true }),
    ).toBeVisible();
    await f.page
      .getByRole("button", { name: "Write myself", exact: true })
      .click();
    await expect(
      f.page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true }),
    ).toBeChecked();
    await expect(
      f.page.getByRole("checkbox", {
        name: "Other — none of these apply",
        exact: true,
      }),
    ).toBeChecked();
    await expect(
      f.page.getByLabel("SMART goal 2", { exact: true }),
    ).toHaveValue("Review facilitator feedback");
    await f.page
      .getByRole("checkbox", {
        name: "Other — none of these apply",
        exact: true,
      })
      .uncheck();
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await expect(
      f.page.getByText("Other — none of these apply", { exact: true }),
    ).toHaveCount(0);
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await f.page
      .getByRole("button", { name: "Add SMART goal", exact: true })
      .click();
    await expect(f.page.getByRole("dialog")).toBeHidden();
    await f.page
      .getByRole("radio", { name: "Ask a colleague for feedback", exact: true })
      .check();
    await f.page
      .getByRole("button", { name: "Write myself", exact: true })
      .click();
    await expect(
      f.page.getByLabel("SMART goal 3", { exact: true }),
    ).toHaveValue(/ask a colleague for feedback/);
    f.page.once("dialog", (d) => void d.accept());
    await f.page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(
      f.page.getByRole("heading", { name: draft.title, exact: true }),
    ).toBeVisible();
    assert.deepEqual(
      await (await f.request("member", "/api/focuses/" + saved.id)).json(),
      saved,
    );
    assert.deepEqual(calls, ["actions"]);
  } finally {
    await f.close();
  }
});

test("guided Back and method switching retain an unfinished answer and current step", async () => {
  let requests = 0;
  const f = await browserFixture({
    async suggest(_s, input, validate) {
      requests++;
      const { context } = JSON.parse(input);
      return validate(
        context.answers.length
          ? {
              ready: true,
              objective: "Help engineers understand builds",
              initiativeIds: [],
            }
          : {
              ready: false,
              question: "Who benefits from this work?",
              options: ["Engineers", "Support"],
            },
      );
    },
  });
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", draft)
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .getByRole("button", { name: "+ Add objective", exact: true })
      .click();
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await f.page
      .getByLabel("Your work", { exact: true })
      .fill("I maintain builds");
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(f.page.getByRole("dialog")).toBeHidden();
    await f.page
      .getByLabel("Your answer", { exact: true })
      .fill("Engineers who encounter failed builds");
    await f.page.getByRole("button", { name: "Back", exact: true }).click();
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(f.page.getByLabel("Your answer", { exact: true })).toHaveValue(
      "Engineers who encounter failed builds",
    );
    await f.page
      .getByRole("button", { name: "Write myself", exact: true })
      .click();
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await expect(f.page.getByLabel("Your answer", { exact: true })).toHaveValue(
      "Engineers who encounter failed builds",
    );
    assert.equal(requests, 1);
  } finally {
    await f.close();
  }
});

test("existing objective guidance asks for a focused improvement and preserves its type, alignment and goals", async () => {
  const calls: any[] = [];
  const f = await browserFixture({
    async suggest(_s, input, validate) {
      const data = JSON.parse(input);
      calls.push(data);
      return validate({
        objective: "Help engineers diagnose build failures confidently",
        recommendedKind: "leadership",
        initiativeIds: [],
      });
    },
  });
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", {
        ...draft,
        sections: [
          { ...draft.sections[0], alignment: { other: true, initiatives: [] } },
        ],
      })
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await f.page
      .getByLabel("What would you like to improve about this objective?")
      .fill("Make the benefit to engineers clearer");
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(f.page.getByLabel("Objective", { exact: true })).toHaveValue(
      "Help engineers diagnose build failures confidently",
    );
    await expect(
      f.page.getByRole("radio", { name: "Contribution", exact: true }),
    ).toBeChecked();
    await expect(
      f.page.getByRole("checkbox", {
        name: "Other — none of these apply",
        exact: true,
      }),
    ).toBeChecked();
    assert.equal(calls[0].stage, "objective");
    assert.equal(
      calls[0].context.concern,
      "Make the benefit to engineers clearer",
    );
    await f.page
      .getByRole("button", { name: "Save objective", exact: true })
      .click();
    await expect(
      f.page.getByRole("heading", { name: draft.title, exact: true }),
    ).toBeVisible();
    const actual = await (
      await f.request("member", "/api/focuses/" + saved.id)
    ).json();
    assert.deepEqual(actual.sections[0].goals, saved.sections[0].goals);
    assert.deepEqual(actual.sections[0].alignment, saved.sections[0].alignment);
  } finally {
    await f.close();
  }
});

test("changing a plan uses the current action and date, never stale generated wording", async () => {
  const f = await browserFixture({
    async suggest(_s, input, validate) {
      const { stage, context: c } = JSON.parse(input);
      return validate(
        stage === "actions"
          ? {
              actions: ["Review build failures", "Interview engineers"],
              suggestedDate: "2026-11-30",
            }
          : {
              goal: `By ${c.date === "2026-12-15" ? "15 December" : "30 November"} 2026, ${c.action}.`,
            },
      );
    },
  });
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", draft)
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await f.page
      .getByRole("button", { name: "Add SMART goal", exact: true })
      .click();
    await f.page
      .getByRole("radio", { name: "Review build failures", exact: true })
      .check();
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await f.page
      .getByLabel("SMART goal", { exact: true })
      .fill("Review build failures by 30 November 2026, with a colleague.");
    await expect(f.page.getByLabel("Target date", { exact: true })).toHaveCount(
      0,
    );
    await f.page.getByRole("button", { name: "Back", exact: true }).click();
    await f.page.getByLabel("Target date", { exact: true }).fill("2026-12-15");
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(f.page.getByLabel("SMART goal", { exact: true })).toHaveValue(
      "By 15 December 2026, Review build failures.",
    );
    await f.page.getByRole("button", { name: "Back", exact: true }).click();
    await f.page
      .getByLabel("Action", { exact: true })
      .fill("Interview two engineers");
    await f.page
      .getByRole("button", { name: "Write myself", exact: true })
      .click();
    await expect(
      f.page.getByLabel("SMART goal 2", { exact: true }),
    ).toHaveValue("By 15 December 2026, interview two engineers");
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await expect(
      f.page.getByLabel("SMART goal 2", { exact: true }),
    ).toHaveValue("By 15 December 2026, interview two engineers");
  } finally {
    await f.close();
  }
});

test("switching after changing a plan explicitly preserves or replaces member-edited goal wording", async () => {
  const f = await browserFixture({
    async suggest(_s, input, validate) {
      const { stage } = JSON.parse(input);
      return validate(
        stage === "actions"
          ? {
              actions: ["Review failed builds", "Interview engineers"],
              suggestedDate: "2026-11-30",
            }
          : { goal: "By 30 November 2026, review failed builds." },
      );
    },
  });
  try {
    const saved = await (
      await f.request("member", "/api/focuses", "POST", draft)
    ).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page
      .getByRole("button", { name: "Guide with AI", exact: true })
      .click();
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await f.page
      .getByRole("button", { name: "Add SMART goal", exact: true })
      .click();
    await expect(f.page.getByRole("dialog")).toBeHidden();
    await f.page
      .getByRole("radio", { name: "Review failed builds", exact: true })
      .check();
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(f.page.getByRole("dialog")).toBeHidden();
    const written =
      "Review failed builds with Pat and record our findings by 30 November 2026.";
    await f.page.getByLabel("SMART goal", { exact: true }).fill(written);
    await f.page.getByRole("button", { name: "Back", exact: true }).click();
    await f.page.getByLabel("Target date", { exact: true }).fill("2026-12-15");
    await f.page
      .getByRole("button", { name: "Write myself", exact: true })
      .click();
    const conflict = f.page.getByRole("dialog", {
      name: "The goal’s plan changed",
      exact: true,
    });
    await expect(conflict).toContainText(written);
    await expect(conflict).toContainText(
      "By 15 December 2026, review failed builds",
    );
    await conflict.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(f.page.getByLabel("Target date", { exact: true })).toHaveValue(
      "2026-12-15",
    );
    await f.page
      .getByRole("button", { name: "Write myself", exact: true })
      .click();
    await conflict
      .getByRole("button", { name: "Keep my wording", exact: true })
      .click();
    await expect(
      f.page.getByLabel("SMART goal 2", { exact: true }),
    ).toHaveValue(written);
    await f.page
      .getByLabel("SMART goal 2", { exact: true })
      .fill(written.replace("30 November", "15 December"));
    await f.page.getByRole("checkbox", { name: "Other — none of these apply" }).check();
    await f.page
      .getByRole("button", { name: "Save objective", exact: true })
      .click();
    await expect(
      f.page.getByRole("heading", { name: draft.title, exact: true }),
    ).toBeVisible();
    const actual = await (
      await f.request("member", "/api/focuses/" + saved.id)
    ).json();
    assert.equal(
      actual.sections[0].goals[1],
      written.replace("30 November", "15 December"),
    );
    assert.equal(actual.sections[0].goals[0], saved.sections[0].goals[0]);
  } finally {
    await f.close();
  }
});

test("phone authoring distinguishes a blank date and an explicit opt-out", async () => {
  const f = await browserFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=on" }, "local"));
  try {
    const {page} = f;
    const saved = await (await f.request("member", "/api/focuses", "POST", {...draft, sections:[]})).json();
    await page.setViewportSize({width:320,height:640});
    await page.goto(f.origin+"/?focus="+saved.id);
    await page.getByRole("button",{name:"Add objective",exact:true}).click();
    await page.getByLabel("Objective",{exact:true}).fill("Help the workshop team");
    await page.getByLabel(/Other —/).check();
    await page.getByRole("button",{name:"Add SMART goal",exact:true}).click();
    await page.getByLabel("SMART goal 1",{exact:true}).fill("Publish the checklist");
    await page.getByRole("button",{name:"Add SMART goal",exact:true}).click();
    const secondGoal = page.getByRole("group", { name: "Goal 2", exact: true });
    const second = secondGoal.getByLabel("SMART goal 2", { exact: true });
    await second.fill("Review feedback");
    await page.getByRole("button",{name:"Save objective"}).click();
    await expect(page.getByRole("alert")).toHaveCount(1);
    const field = page.getByLabel("Target date",{exact:true}).first();
    await expect(field).toBeFocused();
    await expect(page.getByRole("alert")).toContainText("No target date");
    await page.getByLabel("No target date",{exact:true}).first().check();
    await second.fill("");
    const placeholder = secondGoal.getByLabel("Target date", { exact: true });
    await placeholder.fill(draft.end);
    await placeholder.fill("");
    await page.getByRole("button",{name:"Save objective"}).click();
    await expect(page.locator(".read-goal")).toHaveCount(1);
    await expect(page.locator(".read-goal")).toContainText("No target date");
    await page.reload();
    await page.locator(".read-goal").getByRole("button",{name:"Edit"}).click();
    await expect(page.getByLabel("No target date",{exact:true})).toBeChecked();
    await page.getByLabel("No target date",{exact:true}).uncheck();
    await field.fill(draft.end);
    await page.getByRole("button",{name:"Save changes"}).click();
    await expect(page.locator(".read-goal")).toContainText("Target date ·");
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"));
  } finally { await f.close(); }
});

test("changing only a guided date preserves the proposed wording when switching to manual", async () => {
  const f = await browserFixture({ async suggest(_system, input, validate) {
    const { stage } = JSON.parse(input);
    return validate(stage === "actions" ? { actions: ["Publish the checklist", "Review workshop notes"], suggestedDate:draft.end } :
      { goal: "Publish the checklist and record feedback from the workshop." });
  } }, resolveFeatureConfig({ LANTERN_FEATURES: "coach=on,coach-redesign=off,smart-goal-target-date=on" }, "local"));
  try {
    const saved = await historicalFocus(f);
    const { page } = f;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.goto(f.origin + "/?focus=" + saved.id);
    await button("Guide with AI").click();
    await button("Next").click();
    await button("Add SMART goal").click();
    await page.getByRole("radio", {name:"Publish the checklist"}).check();
    await page.getByLabel("No target date", { exact:true }).check();
    await button("Next").click();
    const proposed = "Publish the checklist and record feedback from the workshop.";
    const wording = page.getByLabel("SMART goal", { exact: true });
    await expect(wording).toHaveValue(proposed);
    const wordingBox = (await wording.boundingBox())!;
    const dateBox = (await page.getByLabel("Target date", { exact: true }).boundingBox())!;
    assert.ok(wordingBox.y + wordingBox.height < dateBox.y, "Show the wording first on guided review");
    await page.getByLabel("No target date", { exact:true }).uncheck();
    await page.getByLabel("Target date", { exact:true }).fill(draft.end);
    await button("Write myself").click();
    await expect(page.getByLabel("SMART goal 2", {exact:true})).toHaveValue(proposed);
    await expect(page.getByLabel("Target date", { exact:true }).last()).toHaveValue(draft.end);
  } finally { await f.close(); }
});

test("the goal date reads as a separate field with a closely paired opt-out", async () => {
  const features = resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=on" }, "local");
  const f = await browserFixture(undefined, features);
  try {
    const saved = await historicalFocus(f);
    const { page } = f;
    for (const width of [320, 390, 1050]) {
      await page.setViewportSize({ width, height: 844 });
      for (const editingObjective of [false, true]) {
        await page.goto(f.origin + "/?focus=" + saved.id);
        const edit = editingObjective
          ? page.getByRole("button", { name: "Edit objective", exact: true })
          : page.locator(".read-goal").first().getByRole("button", { name: "Edit", exact: true });
        await edit.click();
        const wording = page.getByLabel(editingObjective ? "SMART goal 1" : "SMART goal", { exact: true });
        const date = page.getByLabel("Target date", { exact: true }).first();
        await date.waitFor();
        const textBox = (await wording.boundingBox())!;
        const dateBox = (await date.boundingBox())!;
        const heading = (await page.getByText("Target date", { exact: true }).first().boundingBox())!;
        const choice = (await page.getByText("No target date", { exact: true }).first().boundingBox())!;
        assert.ok(heading.y - (textBox.y + textBox.height) >= 12, "Separate the goal wording and date field");
        assert.ok(choice.height >= 44, "Keep the whole checkbox label tappable");
        if (width === 1050) {
          assert.ok(choice.x >= dateBox.x + dateBox.width);
          assert.ok(Math.abs(choice.y + choice.height / 2 - dateBox.y - dateBox.height / 2) <= 1,
            "Center the checkbox label alongside the date picker");
        } else {
          const gap = choice.y - (dateBox.y + dateBox.height);
          assert.ok(gap >= 0 && gap <= 8, "Keep the stacked opt-out close to its date picker");
          assert.equal(choice.x, dateBox.x);
        }
      }
    }
  } finally { await f.close(); }
});

test("manual objective goals can fall before and after a future focus", async () => {
  const f = await browserFixture(undefined, resolveFeatureConfig({}, "local"));
  try {
    const { page } = f;
    const saved = await (await f.request("member", "/api/focuses", "POST", {
      ...draft, start: "2027-01-01", end: "2027-06-30", sections: [],
    })).json();
    await page.goto(f.origin + "/?focus=" + saved.id);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Add objective").click();
    await page.getByLabel("Objective", { exact: true }).fill("Help new engineers get started");
    await page.getByLabel(/Other —/).check();
    await button("Add SMART goal").click();
    await page.getByLabel("SMART goal 1").fill("Test the setup guide");
    const date = page.getByLabel("Target date", { exact: true }).first();
    await expect(date).toHaveAttribute("min", "2026-11-01");
    assert.equal(await date.getAttribute("max"), null);
    await date.fill("2026-10-31");
    await button("Save objective").click();
    await expect(page.getByRole("alert")).toHaveText("Choose a target date today or later.");
    await date.fill("2026-11-01");
    await button("Add SMART goal").click();
    await page.getByLabel("SMART goal 2").fill("Review feedback");
    await page.getByLabel("Target date", { exact: true }).last().fill("2027-12-31");
    await button("Save objective").click();
    await expect(page.locator(".read-goal")).toHaveCount(2);
    await page.reload();
    await expect(page.locator(".read-goal time")).toHaveText(["1 November 2026", "31 December 2027"]);
  } finally { await f.close(); }
});
