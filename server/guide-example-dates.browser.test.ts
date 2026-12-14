import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture } from "./coach-test-support.js";

// Each pinned Auckland time and the goal dates the Guide should show then:
// the ends of the months two and four months ahead, in Lantern's team calendar.
const cases = [
  { now: "2027-06-15T10:00:00+12:00", first: "31 August 2027", second: "31 October 2027" },
  { now: "2027-11-01T10:00:00+13:00", first: "31 January 2028", second: "31 March 2028" },
  // Still 31 December 2027 in UTC.
  { now: "2028-01-01T00:30:00+13:00", first: "31 March 2028", second: "31 May 2028" },
  { now: "2031-12-31T12:00:00+13:00", first: "29 February 2032", second: "30 April 2032" },
];

async function guidePage(browser: Browser, origin: string, now: string, timezoneId = "Pacific/Auckland") {
  const context = await browser.newContext({ timezoneId });
  await context.clock.setFixedTime(new Date(now));
  await context.addCookies([{ name: "lantern-session", value: "member", url: origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(origin + "/?page=guide");
  return page;
}

async function expectExampleDates(page: Page, first: string, second: string) {
  await page.getByRole("button", { name: "SMART goals", exact: true }).click();
  await page.getByLabel("Steps within SMART goals").getByRole("button", { name: /Time-bound/ }).click();
  await expect(page.locator(".strong-example p")).toHaveText(
    "By " + second + ", test the checklist with five new team members and record the results.",
  );
  await page.getByRole("button", { name: "Example", exact: true }).click();
  const examples = page.getByLabel("Steps within Example");
  await examples.getByRole("button", { name: "Single Example", exact: true }).click();
  await expect(page.locator(".read-goal .read-text")).toHaveText([
    "By " + first + ", publish a one-page checklist covering the five essential onboarding tasks, checked by the onboarding lead.",
    "By " + second + ", test the checklist with five new team members; at least four can find all five tasks without help.",
  ]);
  await examples.getByRole("button", { name: "Engineering Example", exact: true }).click();
  await expect(page.locator(".read-goal .read-text")).toHaveText([
    "By " + first + ", agree the intended next step with Product, test the current screen with five viewers, and record where they struggle.",
    "By " + second + ", release an agreed improvement with QA checks and repeat the task with five viewers. Aim for at least four to find the next step without help; record remaining difficulties.",
  ]);
}

test("Guide example goals are dated in the months ahead of today, across year boundaries", { timeout: 60000 }, async (t) => {
  const f = await coachingFixture(),
    vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "spa" });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    for (const { now, first, second } of cases) {
      await t.test(now, async () => {
        const page = await guidePage(browser, f.origin, now);
        await expectExampleDates(page, first, second);
        await page.context().close();
      });
    }

    await t.test("Guide examples use the same team month even in a UTC browser", async () => {
      const page = await guidePage(browser, f.origin, "2027-12-31T11:30:00Z", "UTC");
      await expectExampleDates(page, "31 March 2028", "31 May 2028");
      await page.context().close();
    });

    await t.test("an open session shows the new month's dates after midnight without reloading", async () => {
      const page = await guidePage(browser, f.origin, "2027-12-31T23:50:00+13:00");
      await expectExampleDates(page, "29 February 2028", "30 April 2028");
      await page.evaluate("window.openedBeforeMidnight = true");
      await page.context().clock.setFixedTime(new Date("2028-01-01T00:10:00+13:00"));
      await page.getByRole("link", { name: "Position focuses", exact: true }).click();
      await page.getByRole("link", { name: "Guide", exact: true }).click();
      await expectExampleDates(page, "31 March 2028", "31 May 2028");
      assert.equal(await page.evaluate("window.openedBeforeMidnight"), true, "the Guide was not reloaded");
      await page.context().close();
    });
  } finally {
    await browser.close();
    await vite.close();
    await f.close();
  }
});
