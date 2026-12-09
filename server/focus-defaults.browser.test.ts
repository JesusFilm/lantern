import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture } from "./coach-test-support.js";

test("a member starts a saved focus in one click and can edit its title and period", async () => {
  const f = await coachingFixture(undefined, undefined, { now: () => new Date("2027-03-08T12:00:00Z") });
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "spa" });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.context().addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
    await page.clock.setFixedTime(new Date("2027-03-08T12:00:00Z"));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const heading = (name: string) => page.getByRole("heading", { name, exact: true });
    await page.goto(f.origin);
    await button("Start my draft").dblclick();
    await expect(heading("member · Focus 1")).toBeVisible();
    await expect(button("Add objective")).toBeVisible();
    await expect(page.getByRole("button", { name: /Add objective/i })).toHaveCount(1);
    await expect(button("Review & discussion")).toHaveCount(0);
    await button("Add objective").click();
    await button("Cancel").click();
    await expect(heading("A blank position focus")).toBeVisible();
    await expect(page.locator("main header")).toContainText("1 Jan 2027 – 30 Jun 2027");
    await button("Edit title & dates").click();
    await page.getByLabel("Document title").fill("Team onboarding");
    await page.getByLabel("Period starts").fill("2027-09-01");
    await page.getByLabel("Period ends").fill("2028-01-31");
    await button("Save changes").click();
    await expect(heading("Team onboarding")).toBeVisible();
    await page.reload();
    await expect(page.locator("main header")).toContainText("1 Sept 2027 – 31 Jan 2028");

    await button("← Position focuses").click();
    const path = "**/api/focuses/start";
    await page.route(path, async route => {
      const saved = await route.fetch();
      assert.ok(saved.ok());
      await route.abort("failed");
    });
    await button("New position focus").click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(button("member · Focus 2")).toHaveCount(0);
    await page.unroute(path);
    await button("New position focus").click();
    const rows = page.locator("tbody tr");
    await expect(rows.first()).toContainText("member · Focus 2");
    await expect(rows.nth(1)).toContainText("Team onboarding");
    assert.equal(new URL(page.url()).searchParams.get("focus"), null);
    await expect(heading("member · Focus 2")).toBeFocused();
    await expect(page.getByRole("button", { name: /Add objective/i })).toHaveCount(1);
    await expect(button("Review & discussion")).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(f.origin + "/?page=guide");
    await expect(button("Start my draft")).toBeVisible();
    await page.clock.install({ time: new Date("2027-03-08T12:00:00Z") });
    await page.clock.pauseAt(new Date("2027-03-08T12:01:00Z"));
    await button("Start my draft").dispatchEvent("click");
    // The saved draft must open even while the presentation timer cannot advance.
    await expect(heading("member · Focus 3")).toBeFocused();
    await expect(page.getByText("Draft created", { exact: true })).toBeVisible();
    await expect(button("Edit title & dates")).toBeVisible();
    await page.clock.resume();
    await button("← Position focuses").click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await button("New position focus").click();
    await expect(rows.first()).toContainText("member · Focus 4");
    await button("Team onboarding").dispatchEvent("click");
    await expect(heading("Team onboarding")).toBeVisible();
    await page.clock.runFor(1000);
    await expect(heading("Team onboarding")).toBeVisible();
    await expect(page.getByText("Draft", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
    await button("← Position focuses").click();
    let deliver!: () => void;
    const delayed = new Promise<void>(resolve => { deliver = resolve; });
    await page.route(path, async route => {
      const response = await route.fetch();
      await delayed;
      await route.fulfill({ response });
    });
    const pendingCreation = page.waitForRequest(path);
    await button("New position focus").click();
    await pendingCreation;
    await button("Team onboarding").click();
    await expect(heading("Team onboarding")).toBeVisible();
    const completed = page.waitForResponse(path);
    deliver();
    await completed;
    await button("← Position focuses").click();
    await expect(button("member · Focus 5")).toBeVisible();
    await page.unroute(path);

    // A list snapshot taken before the save can also arrive after its acknowledgment.
    const list = "**/api/focuses";
    const snapshot = await f.request("member", "/api/focuses");
    const beforeSave = await snapshot.json();
    let releaseList!: () => void;
    let allowSave!: () => void;
    const listHeld = new Promise<void>(resolve => { releaseList = resolve; });
    const saveHeld = new Promise<void>(resolve => { allowSave = resolve; });
    await page.route(path, async route => { await saveHeld; await route.continue(); });
    await page.route(list, async route => {
      await listHeld;
      await route.fulfill({ json: beforeSave });
    }, { times: 1 });
    const creating = page.waitForRequest(path);
    await button("New position focus").click();
    await creating;
    const readingList = page.waitForRequest(list);
    await page.getByRole("link", { name: "Position focuses", exact: true }).click();
    await readingList;
    const saved = page.waitForResponse(path);
    allowSave();
    await (await saved).finished();
    releaseList();
    await expect(button("member · Focus 6")).toBeVisible();
    await page.unroute(path);

    // Leave the Guide handoff before the focus list has loaded. Returning later
    // must not carry a stale Start my draft intent into a fresh list visit.
    await page.goto(f.origin + "/?page=guide");
    let resume!: () => void;
    const held = new Promise<void>(resolve => { resume = resolve; });
    const pendingList = page.waitForRequest(list);
    await page.route(list, async route => { await held; await route.continue(); });
    await button("Start my draft").click();
    await pendingList;
    await page.getByRole("link", { name: "Account", exact: true }).click();
    await expect(heading("Account")).toBeVisible();
    resume();
    let starts = 0;
    page.on("request", request => { if (request.url().endsWith("/api/focuses/start")) starts++; });
    await page.getByRole("link", { name: "Position focuses", exact: true }).click();
    await expect(button("Team onboarding")).toBeVisible();
    await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    assert.equal(starts, 0);
    assert.equal((await (await f.request("member", "/api/focuses")).json()).length, 6);
  } finally {
    await browser.close();
    await vite.close();
    await f.close();
  }
});
