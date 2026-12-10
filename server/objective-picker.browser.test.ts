import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture, draft } from "./coach-test-support.js";

test("phone readers can read complete objective choices within the viewport and jump to one", async (t) => {
  const f = await coachingFixture();
  t.after(() => f.close());
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false } });
  f.app.use(vite.middlewares);
  t.after(() => vite.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const objectives = [
    "I’ll facilitate a workshop so the team can agree on a launch plan.",
    "I’ll use the workshop to practise facilitation and ask participants for feedback.",
    "My manager asked me to coach a teammate to lead the next workshop.",
  ];
  const saved = await f.request("member", "/api/focuses", "POST", {
    ...draft, title: "Workshop planning",
    sections: objectives.map(objective => ({ kind: "normal", objective, goals: [] })),
  });
  assert.equal(saved.status, 201);
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, hasTouch: true });
  await page.context().addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
  await page.goto(f.origin + "/?focus=" + (await saved.json()).id);
  for (const width of [320, 360, 390, 740]) {
    await page.setViewportSize({ width, height: width === 740 ? 390 : 800 });
    const trigger = page.getByLabel("Read objectives");
    await trigger.click();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    const choice = page.getByRole("button", { name: new RegExp(objectives[1]!) });
    await expect(choice).toBeVisible();
    const box = await choice.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width);
    assert.ok(await choice.evaluate(el => el.scrollWidth <= el.clientWidth));
    await choice.click();
    await expect(page.getByRole("heading", { name: "Objective 2", exact: true })).toBeVisible();
    await page.getByLabel("Read objectives").click();
    await page.getByRole("button", { name: /Full document · all 3 objectives/ }).click();
    await expect(page.getByRole("heading", { name: "Objective 3", exact: true })).toBeVisible();
  }
  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByLabel("Read objectives")).toHaveCount(0);
    for (const objective of objectives) await expect(page.getByText(objective, { exact: true })).toBeVisible();
  }
});
