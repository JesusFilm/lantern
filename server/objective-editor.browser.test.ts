import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect, type Page } from "@playwright/test";
import { createServer } from "vite";
import { resolveFeatureConfig } from "./features.js";
import { coachingFixture, draft } from "./coach-test-support.js";

async function browserFixture(coach?: Parameters<typeof coachingFixture>[0], features?: Parameters<typeof coachingFixture>[1]) {
  const f = await coachingFixture(coach, features),
    vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "spa" });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch(),
    context = await browser.newContext();
  await context.addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  return { ...f, page, async close() { await browser.close(); await vite.close(); await f.close(); } };
}

const message = "Select an initiative or Other before saving this objective.";

async function expectInitiativeError(page: Page) {
  const group = page.getByRole("group", { name: "Strategic initiatives", exact: true });
  const first = group.getByRole("checkbox").first();
  // The message sits inside the Strategic initiatives box, and is the only alert on the page.
  await expect(group.getByRole("alert")).toHaveText(message);
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(group).toHaveAttribute("aria-invalid", "true");
  const described = await group.getAttribute("aria-describedby");
  assert.ok(described, "the group names its error");
  await expect(page.locator("[id='" + described + "']")).toHaveText(message);
  for (const checkbox of await group.getByRole("checkbox").all())
    await expect(checkbox).toHaveAttribute("aria-describedby", described!);
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
}

test("Write myself and Edit objective show the initiative error beside the initiatives and move focus to them", async () => {
  const f = await browserFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    await f.page.setViewportSize({ width: 390, height: 640 });
    f.page.on("dialog", dialog => void dialog.accept());
    for (const entry of ["Edit objective", "+ Add objective"]) {
      await f.page.goto(f.origin + "/?focus=" + saved.id);
      await f.page.getByRole("button", { name: entry, exact: true }).first().click();
      if (entry.startsWith("+")) await f.page.getByLabel("Objective", { exact: true }).fill("Help engineers diagnose failures");
      for (let i = 0; i < 4; i++) {
        await f.page.getByRole("button", { name: "Add SMART goal", exact: true }).click();
        await f.page.locator(".goal-editor-list textarea").last().fill("Goal " + i);
      }
      const group = f.page.getByRole("group", { name: "Strategic initiatives", exact: true });
      const save = f.page.getByRole("button", { name: "Save objective", exact: true });
      for (let attempt = 0; attempt < 2; attempt++) {
        await save.focus();
        await save.click();
        await expectInitiativeError(f.page);
      }
      assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
      await group.getByRole("checkbox").first().check();
      await expect(f.page.getByRole("alert")).toHaveCount(0);
      await expect(group).not.toHaveAttribute("aria-invalid", "true");
      await expect(group).not.toHaveAttribute("aria-describedby", /.+/);
    }
  } finally { await f.close(); }
});

test("failed initiative loading keeps the selection error visible and described", async () => {
  const f = await browserFixture();
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await expect(f.page.getByRole("button", { name: "+ Add objective", exact: true })).toBeVisible();
    await f.page.route("**/api/department/direction", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Initiatives unavailable" }) }));
    await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
    await f.page.getByLabel("Objective", { exact: true }).fill("Improve release checks");
    const group = f.page.getByRole("group", { name: "Strategic initiatives" });
    await expect(group.getByRole("button", { name: "Retry initiatives" })).toBeVisible();
    await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(group.getByText(message, { exact: true })).toBeVisible();
    await expect(group.getByText("Wait for initiatives to load, or retry loading them before saving.")).toBeVisible();
    const described = await group.getAttribute("aria-describedby");
    assert.ok(described);
    await expect(f.page.locator("[id='" + described + "']")).toHaveText(message);
  } finally { await f.close(); }
});

test("Guide with AI shows the initiative error beside the initiatives on Next and on the final save", async () => {
  const f = await browserFixture({
    async suggest(_system, _input, validate) { return validate({ ready: true, objective: "Help engineers diagnose failures", initiativeIds: [] }); },
  });
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    await f.page.setViewportSize({ width: 390, height: 640 });
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
    await f.page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await f.page.getByLabel("Your work", { exact: true }).fill("I maintain build diagnostics for engineers.");
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(f.page.getByLabel("Objective", { exact: true })).toHaveValue("Help engineers diagnose failures");
    await expect(f.page.getByRole("dialog")).toBeHidden();
    await f.page.getByRole("button", { name: "Next", exact: true }).click();
    await expectInitiativeError(f.page);
    await f.page.getByRole("button", { name: "Save objective", exact: true }).focus();
    await f.page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expectInitiativeError(f.page);
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
  } finally { await f.close(); }
});


function watchDialogs(page: Page) {
  const seen: string[] = [];
  const state = { answer: "accept" as "accept" | "dismiss" };
  page.on("dialog", dialog => {
    seen.push(dialog.type() + ": " + dialog.message());
    void (state.answer === "accept" ? dialog.accept() : dialog.dismiss());
  });
  return { seen, state };
}
const leaveWarning = "confirm: Leave without saving your changes?";
const discardWarning = "confirm: Discard your unsaved changes to this objective?";
const withCoach = { async suggest() { throw new Error("Unexpected suggestion"); } };
const sidebar = (page: Page, name: string) => page.getByRole("link", { name, exact: true });

async function openAddObjective(f: Awaited<ReturnType<typeof browserFixture>>) {
  const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
  await f.page.goto(f.origin + "/?focus=" + saved.id);
  await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
  await expect(f.page.getByRole("button", { name: "Write myself", exact: true })).toBeVisible();
  return saved;
}

test("an Add objective screen with nothing entered leaves without a warning", async () => {
  const f = await browserFixture(withCoach);
  try {
    const { seen } = watchDialogs(f.page);
    await openAddObjective(f);
    await sidebar(f.page, "Account").click();
    await expect(f.page.locator("main h1")).toHaveText("Account");
    await f.page.goBack();
    await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
    await sidebar(f.page, "Position focuses").click();
    await expect(f.page.getByRole("heading", { name: draft.title, exact: true })).toBeVisible();
    await expect(f.page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    assert.deepEqual(seen, []);
  } finally { await f.close(); }
});

test("Write myself keeps the six-month prompt available while writing an objective", async () => {
  const f = await browserFixture(withCoach);
  try {
    await openAddObjective(f);
    await f.page.getByRole("button", { name: "Write myself", exact: true }).click();
    const objective = f.page.getByRole("textbox", { name: "Objective", exact: true });
    const hint = "What difference could the work you take on over the next six months make for the people you’d like to help?";
    const help = f.page.getByText(hint, { exact: true });
    await expect(objective).toHaveAttribute("placeholder", hint);
    await expect(help).toBeHidden();
    await expect(objective).toHaveValue("");
    await objective.fill("Help trainers lead their own workshops.");
    await expect(help).toBeVisible();
    await expect(objective).toHaveAccessibleDescription(hint);
    await objective.fill("");
    await expect(help).toBeHidden();
  } finally { await f.close(); }
});

test("empty goal rows and an untouched Add objective chooser do not count as changes", async () => {
  const f = await browserFixture(withCoach);
  try {
    const { seen } = watchDialogs(f.page);
    const saved = await openAddObjective(f);
    // The chooser's own Cancel closes it without asking.
    await f.page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(f.page.getByRole("button", { name: "+ Add objective", exact: true })).toBeVisible();
    await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
    await f.page.getByRole("button", { name: "Write myself", exact: true }).click();
    await f.page.getByRole("button", { name: "Add SMART goal", exact: true }).click();
    await expect(f.page.getByLabel("SMART goal 1", { exact: true })).toHaveValue("");
    // Nothing is typed, so neither the page's Cancel nor leaving the site warns.
    const unload = f.page.waitForEvent("close", { timeout: 2000 });
    await f.page.close({ runBeforeUnload: true });
    await unload;
    assert.deepEqual(seen, []);
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
  } finally { await f.close(); }
});

test("the page's Cancel does not ask about an empty goal row", async () => {
  const f = await browserFixture(withCoach);
  try {
    const { seen } = watchDialogs(f.page);
    await openAddObjective(f);
    await f.page.getByRole("button", { name: "Write myself", exact: true }).click();
    await f.page.getByRole("button", { name: "Add SMART goal", exact: true }).click();
    await f.page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(f.page.getByRole("button", { name: "+ Add objective", exact: true })).toBeVisible();
    assert.deepEqual(seen, []);
  } finally { await f.close(); }
});

test("typed content still warns once, stays on Cancel and leaves on OK", async () => {
  const f = await browserFixture(withCoach);
  try {
    const { seen, state } = watchDialogs(f.page);
    const saved = await openAddObjective(f);
    await f.page.getByRole("button", { name: "Write myself", exact: true }).click();
    await f.page.getByLabel("Objective", { exact: true }).fill("Help engineers diagnose failures");
    // The page's own Cancel asks, and Cancel keeps the screen.
    state.answer = "dismiss";
    await f.page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.deepEqual(seen, [discardWarning]);
    await expect(f.page.getByLabel("Objective", { exact: true })).toHaveValue("Help engineers diagnose failures");
    // One sidebar click shows one prompt; dismissing it keeps the typed text.
    seen.length = 0;
    await sidebar(f.page, "Account").click();
    assert.deepEqual(seen, [leaveWarning]);
    await expect(f.page.getByLabel("Objective", { exact: true })).toHaveValue("Help engineers diagnose failures");
    // Leaving the site asks too.
    const prompt = f.page.waitForEvent("dialog");
    void f.page.close({ runBeforeUnload: true });
    assert.equal((await prompt).type(), "beforeunload");
    // OK leaves for the chosen page: one prompt, then the editor is gone and nothing is saved.
    seen.length = 0;
    state.answer = "accept";
    await sidebar(f.page, "Position focuses").click();
    await expect(f.page.getByRole("heading", { name: draft.title, exact: true })).toBeVisible();
    assert.deepEqual(seen, [leaveWarning]);
    await expect(f.page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    await expect(f.page.getByLabel("Objective", { exact: true })).toHaveCount(0);
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
    // The same for another page.
    await f.page.getByRole("button", { name: "+ Add objective", exact: true }).click();
    await f.page.getByRole("button", { name: "Write myself", exact: true }).click();
    await f.page.getByLabel("Objective", { exact: true }).fill("Another objective");
    seen.length = 0;
    await sidebar(f.page, "Account").click();
    await expect(f.page.locator("main h1")).toHaveText("Account");
    assert.deepEqual(seen, [leaveWarning]);
  } finally { await f.close(); }
});

test("editing a goal warns on leaving only after a change", async () => {
  const f = await browserFixture(withCoach);
  try {
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    for (const typed of [false, true]) {
      const page = await f.page.context().newPage();
      page.setDefaultTimeout(3000);
      const { seen, state } = watchDialogs(page);
      // Dismissing the unload warning keeps the page open.
      state.answer = "dismiss";
      await page.goto(f.origin + "/?focus=" + saved.id);
      await page.locator(".read-goal").first().getByRole("button", { name: "Edit", exact: true }).click();
      if (typed) await page.getByLabel("SMART goal", { exact: true }).fill("Something else");
      const closed = page.waitForEvent("close", { timeout: 1500 }).then(() => true, () => false);
      await page.close({ runBeforeUnload: true });
      assert.equal(await closed, !typed);
      assert.deepEqual(seen, typed ? ["beforeunload: "] : []);
    }
  } finally { await f.close(); }
});


test("editing an existing objective warns on leaving only after a change", async () => {
  const f = await browserFixture(withCoach);
  try {
    const { seen, state } = watchDialogs(f.page);
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    await f.page.goto(f.origin + "/?focus=" + saved.id);
    await f.page.getByRole("button", { name: "Edit objective", exact: true }).click();
    // An added but empty goal row is not a change to a saved objective either.
    await f.page.getByRole("button", { name: "Add SMART goal", exact: true }).click();
    state.answer = "dismiss";
    await sidebar(f.page, "Account").click();
    assert.deepEqual(seen, []);
    await expect(f.page.locator("main h1")).toHaveText("Account");
    await f.page.goBack();
    await f.page.getByRole("button", { name: "Edit objective", exact: true }).click();
    await f.page.getByLabel("Objective", { exact: true }).fill("A rewritten objective");
    await sidebar(f.page, "Account").click();
    assert.deepEqual(seen, [leaveWarning]);
    await expect(f.page.getByLabel("Objective", { exact: true })).toHaveValue("A rewritten objective");
  } finally { await f.close(); }
});


test("Back from a new focus preserves the title on Cancel and returns to the Guide on OK", async () => {
  const f = await browserFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: "focus-draft-defaults=off" }, "local"));
  try {
    const { page } = f;
    const { seen, state } = watchDialogs(page);
    const guideUrl = f.origin + "/?page=guide";
    await page.goto(guideUrl);
    const start = page.getByRole("button", { name: "Start my draft", exact: true });
    await start.click();
    const title = page.getByLabel("Document title");
    await title.fill("Draft for the design team");
    const editorUrl = page.url();
    state.answer = "dismiss";
    await page.goBack();
    await expect(page).toHaveURL(editorUrl);
    await expect(title).toHaveValue("Draft for the design team");
    assert.deepEqual(seen, [leaveWarning]);

    state.answer = "accept";
    await page.goBack();
    await expect(page).toHaveURL(guideUrl);
    await expect(start).toBeVisible();
    assert.deepEqual(seen, [leaveWarning, leaveWarning]);
    await start.click();
    await expect(title).toHaveValue("");
    await page.goBack();
    await expect(start).toBeVisible();
    assert.deepEqual(seen, [leaveWarning, leaveWarning]);
    assert.deepEqual(await (await f.request("member", "/api/focuses")).json(), []);
  } finally { await f.close(); }
});

test("Back keeps an objective open inside Position focuses and warns before leaving for Account", async () => {
  const f = await browserFixture(withCoach);
  try {
    const { page } = f;
    const saved = await (await f.request("member", "/api/focuses", "POST", draft)).json();
    const { seen, state } = watchDialogs(page);
    await page.goto(f.origin + "/?page=account");
    await sidebar(page, "Position focuses").click();
    const listUrl = page.url();
    await page.getByRole("button", { name: draft.title, exact: true }).click();
    await page.getByRole("button", { name: "+ Add objective", exact: true }).click();
    await page.getByRole("button", { name: "Write myself", exact: true }).click();
    const objective = page.getByLabel("Objective", { exact: true });
    await objective.fill("Make failures easier to diagnose");
    state.answer = "dismiss";
    await page.goBack();
    await expect(page).toHaveURL(listUrl);
    await expect(objective).toHaveValue("Make failures easier to diagnose");
    assert.deepEqual(seen, []);

    await page.goBack();
    await expect(page).toHaveURL(listUrl);
    await expect(objective).toHaveValue("Make failures easier to diagnose");
    assert.deepEqual(seen, [leaveWarning]);
    state.answer = "accept";
    await page.goBack();
    await expect(page.locator("main h1")).toHaveText("Account");
    assert.deepEqual(seen, [leaveWarning, leaveWarning]);
    assert.deepEqual(await (await f.request("member", "/api/focuses/" + saved.id)).json(), saved);
  } finally { await f.close(); }
});

test("Back to Department keeps a member's editor and guards a career lead's editor", async () => {
  const f = await browserFixture(undefined, resolveFeatureConfig({ LANTERN_FEATURES: "focus-draft-defaults=off" }, "local"));
  try {
    const { page } = f;
    const departmentUrl = f.origin + "/?page=department";
    const { seen, state } = watchDialogs(page);
    state.answer = "dismiss";
    for (const role of ["member", "lead"]) {
      await page.context().addCookies([{ name: "lantern-session", value: role, url: f.origin }]);
      await page.goto(departmentUrl);
      await sidebar(page, "Position focuses").click();
      await page.getByRole("button", { name: "New position focus", exact: true }).click();
      const title = page.getByLabel("Document title");
      await title.fill("Keep this working title");
      const editorUrl = page.url();
      await page.goBack();
      await expect(page).toHaveURL(role === "member" ? departmentUrl : editorUrl);
      await expect(title).toHaveValue("Keep this working title");
      assert.deepEqual(seen, role === "member" ? [] : [leaveWarning]);
      // End the edit before switching the fixture session.
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
    }
  } finally { await f.close(); }
});
