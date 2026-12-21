import { expect, type Browser, type Page } from "@playwright/test";
import { capture, contextOptions, watchPage, type CaptureFrame, type PageWatcher } from "./capture.js";
import type { Shot } from "./manual.js";
import { manualNow, type ManualWorld } from "./world.js";

export async function photograph(browser: Browser, world: ManualWorld, shot: Pick<Shot, "device" | "persona" | "path" | "act" | "ready" | "mode" | "highlight">): Promise<CaptureFrame[]> {
  return withScene(browser, world, shot, (page, watcher) =>
    capture(page, shot.mode ?? { kind: "viewport" }, { watcher, highlight: shot.highlight }));
}

export async function withScene<T>(
  browser: Browser, world: ManualWorld, shot: Pick<Shot, "device" | "persona" | "path" | "act" | "ready">,
  run: (page: Page, watcher: PageWatcher) => Promise<T>,
): Promise<T> {
  const context = await browser.newContext(contextOptions(shot.device ?? "desktop"));
  try {
    await context.clock.setFixedTime(new Date(manualNow));
    const session = world.session(shot.persona);
    if (session) await context.addCookies([{ name: "lantern-session", value: session, url: world.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const watcher = watchPage(page);
    const path = typeof shot.path === "function" ? shot.path(world.ids) : (shot.path ?? "/");
    await page.goto(world.origin + path);
    await shot.act?.(page, world.ids);
    await expect(shot.ready(page)).toBeVisible();
    return await run(page, watcher);
  } finally {
    await context.close();
  }
}
