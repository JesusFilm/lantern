import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect, type Page } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture, draft } from "./coach-test-support.js";

async function browserFixture(coach?: Parameters<typeof coachingFixture>[0]) {
  const f = await coachingFixture(coach),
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

