import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { verifyRecording } from "../../server/whats-new-catalogue.js";
import { withScene } from "./photograph.js";
import type { AnnouncementShot } from "./whats-new-scenes.js";
import type { ManualWorld } from "./world.js";

// Playwright's mouse is invisible in headless Chromium. Follow actual pointer
// events and pulse at the click so the viewer can track small controls.
async function pointer(page: Page) {
  await page.evaluate(() => {
    const cursor = document.createElement("div");
    cursor.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;left:-60px;top:0";
    cursor.innerHTML = '<svg style="position:absolute;left:-2px;top:-2px;transform-origin:2px 2px;filter:drop-shadow(0 1px 2px #0006)" width="22" height="26" viewBox="0 0 23 27"><path d="M2 2L20 15L12 16L17 24L12 26L8 18L2 23Z" stroke="white" stroke-width="1.8" fill="#102838"/></svg>';
    const arrow = cursor.querySelector("svg")!;
    document.body.append(cursor);
    document.addEventListener("mousemove", event => {
      cursor.style.left = event.clientX + "px";
      cursor.style.top = event.clientY + "px";
    });
    document.addEventListener("pointerdown", event => {
      arrow.animate([{ transform: "scale(1)" }, { transform: "scale(.82)" }, { transform: "scale(1)" }], 180);
      const ripple = document.createElement("div");
      ripple.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;width:42px;height:42px;box-sizing:border-box;border:3px solid #00a69c;border-radius:50%;box-shadow:0 0 0 1px #fff9";
      ripple.style.left = event.clientX - 21 + "px";
      ripple.style.top = event.clientY - 21 + "px";
      document.body.append(ripple);
      const animation = ripple.animate([
        { transform: "scale(.25)", opacity: 1 },
        { transform: "scale(1)", opacity: 0 },
      ], { duration: 380, easing: "ease-out", fill: "forwards" });
      animation.onfinish = () => ripple.remove();
    });
  });
  const size = page.viewportSize()!;
  let x = size.width / 2, y = size.height / 2;
  return async (target: Locator) => {
    await expect(target).toBeInViewport();
    const box = await target.boundingBox();
    if (!box) throw new Error("Recording target disappeared.");
    const dx = box.x + box.width / 2 - x, dy = box.y + box.height / 2 - y;
    // Ease over 240–560 ms, with shorter trips taking less time.
    const duration = Math.min(560, 240 + Math.hypot(dx, dy) * 0.55);
    const start = performance.now();
    for (;;) {
      const progress = Math.min(1, (performance.now() - start) / duration);
      const eased = (1 - Math.cos(Math.PI * progress)) / 2;
      await page.mouse.move(x + dx * eased, y + dy * eased);
      if (progress === 1) break;
      await page.waitForTimeout(12);
    }
    x += dx;
    y += dy;
    await page.waitForTimeout(170);
    await target.click({ delay: 75 });
    await page.waitForTimeout(850);
  };
}

export async function recordScene(browser: Browser, world: ManualWorld, shot: AnnouncementShot,
  record: NonNullable<AnnouncementShot["record"]>) {
  if (shot.mode) throw new Error("Recordings use the full viewport.");
  const directory = await mkdtemp(join(tmpdir(), "lantern-recording-"));
  const path = join(directory, "clip.webm");
  try {
    return await withScene(browser, world, shot, async (page, watcher) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      if (shot.device !== "phone") await page.setViewportSize({ width: 1024, height: 660 });
      await expect(shot.ready(page)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const poster = await page.screenshot({ scale: "css" });
      const click = await pointer(page);
      await page.screencast.start({ path, size: page.viewportSize()! });
      try {
        await page.waitForTimeout(700);
        await record(page, click);
        await page.waitForTimeout(550);
      } finally {
        await page.screencast.stop();
      }
      if (watcher.problems().length) throw new Error(watcher.problems().join("\n"));
      await verifyRecording(path);
      return { poster, video: await readFile(path) };
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
