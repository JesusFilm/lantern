import { fixtureEnd } from "./fixture-dates.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { chromium, expect, type Page } from "@playwright/test";
import { createServer as createViteServer } from "vite";
import type { PositionFocus } from "../shared/focus.js";
import { hash } from "./access.js";
import { createApp } from "./app.js";
import { privilegeFixture } from "./privilege-test-support.js";
import { migrate } from "./schema.js";

const DESTRUCTIVE = "rgb(163, 52, 52)";
const longGoal = "By 1 December 2026, audit automated test coverage across every service owned by the platform team, record the gaps in a shared document and agree a plan to close each one";

test("dialog polish: destructive removal, validation messages and scrolling", { timeout: 120000 }, async (t) => {
  const f = await privilegeFixture(), server = createServer(), browser = await chromium.launch();
  let vite: Awaited<ReturnType<typeof createViteServer>> | undefined;
  try {
    await migrate(f.migration, f.roles);
    const lead = randomUUID(), team = randomUUID();
    await f.admin.query("INSERT INTO departments(id,name) VALUES($1,'Media team')", [team]);
    await f.admin.query("INSERT INTO users VALUES($1::uuid,$1::text,$2,$3)", [lead, lead + "@example.test", "Career Lead"]);
    await f.admin.query("INSERT INTO approved_emails VALUES($1)", [lead + "@example.test"]);
    await f.admin.query("INSERT INTO memberships VALUES($1,$2,'career-lead',NULL)", [lead, team]);
    await f.admin.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 day')", [hash(lead), lead]);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const app = createApp(f.runtime, { origin });
    vite = await createViteServer({ server: { middlewareMode: { server }, hmr: { server } }, appType: "spa" });
    app.use(vite.middlewares);
    server.on("request", app);
    const context = await browser.newContext();
    await context.addCookies([{ name: "lantern-session", value: lead, url: origin }]);
    const post = async (data: unknown) => context.request.post(origin + "/api/focuses", { headers: { Origin: origin }, data });
    async function createFocus(title: string, goals = [longGoal, "Short second goal"]) {
      const response = await post({ title, start: "2026-01-01", end: fixtureEnd, sections: [{ kind: "normal", objective: "Raise release confidence for every product team", goals }] });
      assert.equal(response.status(), 201);
      return (await response.json()) as PositionFocus;
    }
    const open = async (id: string) => {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(origin + "/?focus=" + id);
      return page;
    };

    await t.test("#131 removing a goal names it and the Remove button is destructive", async () => {
      const source = await createFocus("Removal naming");
      const page = await open(source.id);
      try {
        await page.locator(".read-goal").first().getByRole("button", { name: "Remove", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Remove this goal?" });
        const target = dialog.locator(".removal-target");
        await expect(target).toContainText("By 1 December 2026, audit automated test coverage");
        const visible = (await target.locator("[aria-hidden=true]").innerText()).trim();
        assert.ok(visible.endsWith("…”") && visible.length <= 125, visible);
        assert.ok(!visible.includes("close each one"));
        assert.match(await dialog.ariaSnapshot(), /close each one/);
        const remove = dialog.getByRole("button", { name: "Remove", exact: true });
        await expect(remove).toHaveCSS("background-color", DESTRUCTIVE);
        await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).not.toHaveCSS("background-color", DESTRUCTIVE);
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.locator(".read-goal").nth(1).getByRole("button", { name: "Remove", exact: true }).click();
        await expect(page.locator(".removal-target")).toContainText("Short second goal");
        await expect(page.locator(".removal-target")).not.toContainText("…");
        await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
      } finally { await page.close(); }
    });

    await t.test("#131 removing an objective names it with the same destructive button", async () => {
      const source = await createFocus("Objective naming");
      const page = await open(source.id);
      try {
        await page.locator(".read-section").first().getByRole("button", { name: "Remove", exact: true }).first().click();
        const dialog = page.getByRole("dialog", { name: "Remove this objective and its goals?" });
        await expect(dialog.locator(".removal-target")).toContainText("Raise release confidence for every product team");
        await expect(dialog.getByRole("button", { name: "Remove", exact: true })).toHaveCSS("background-color", DESTRUCTIVE);
      } finally { await page.close(); }
    });

    await t.test("#131 Mission image dialog styles Remove image as destructive", async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.goto(origin + "/?page=department&departmentTab=direction");
        await page.getByLabel("Organizational mission", { exact: true }).fill("Help everyone meet Jesus.");
        await page.getByRole("button", { name: "Change image", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Banner image" });
        const remove = dialog.getByRole("button", { name: "Remove image", exact: true });
        await expect(remove).toHaveCSS("color", DESTRUCTIVE);
        await expect(dialog.getByRole("button", { name: "Use default", exact: true })).not.toHaveCSS("color", DESTRUCTIVE);
      } finally { await page.close(); }
    });

    await t.test("#155 a blank title is explained next to the Document title field and nothing is saved", async () => {
      const source = await createFocus("Title validation");
      const before = ((await (await context.request.get(origin + "/api/focuses")).json()) as PositionFocus[]).length;
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.goto(origin + "/");
        await page.getByRole("button", { name: "New position focus", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "New position focus" });
        const title = dialog.getByLabel("Document title", { exact: true });
        await title.fill("   ");
        await dialog.getByLabel("Period starts", { exact: true }).fill(`${new Date().getUTCFullYear() + 1}-01-01`);
        await dialog.getByLabel("Period ends", { exact: true }).fill(fixtureEnd);
        await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
        const message = dialog.locator("#title-error");
        await expect(message).toHaveText("Enter a document title.");
        await expect(title).toHaveAttribute("aria-invalid", "true");
        await expect(title).toHaveAttribute("aria-describedby", "title-error");
        await expect(title).toBeFocused();
        await expect(dialog.getByRole("alert")).toHaveCount(1);
        assert.equal(((await (await context.request.get(origin + "/api/focuses")).json()) as PositionFocus[]).length, before);
        await title.fill("A real title");
        await expect(message).toHaveCount(0);
        await expect(title).not.toHaveAttribute("aria-invalid", "true");
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

        await page.goto(origin + "/?focus=" + source.id);
        await page.getByRole("button", { name: "Edit title & dates" }).click();
        const edit = page.getByRole("dialog", { name: "Edit title & dates" });
        await edit.getByLabel("Document title", { exact: true }).fill("	  ");
        await edit.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(edit.locator("#title-error")).toHaveText("Enter a document title.");
        await expect(edit.getByLabel("Document title", { exact: true })).toBeFocused();
        const stored = (await (await context.request.get(origin + "/api/focuses/" + source.id)).json()) as PositionFocus;
        assert.equal(stored.title, "Title validation");
        assert.equal(stored.version, source.version);
      } finally { await page.close(); }
    });

    // Dates are read in the member's own time zone: Auckland is a day ahead of UTC for part of every day.
    const aucklandContext = await browser.newContext({ timezoneId: "Pacific/Auckland" });
    await aucklandContext.addCookies([{ name: "lantern-session", value: lead, url: origin }]);
    const localDate = (page: Page, days: number) => page.evaluate((offset) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    }, days);
    const listFocuses = async () => (await (await context.request.get(origin + "/api/focuses")).json()) as PositionFocus[];
    async function endedFocus(title: string) {
      const id = randomUUID();
      await f.admin.query(
        "INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections) VALUES($1,$2,$3,$4,'2026-01-01','2026-07-01',$5)",
        [id, lead, team, title, JSON.stringify([{ kind: "normal", objective: "Keep releases dependable", goals: ["Review the pipeline monthly"] }])],
      );
      return id;
    }

    await t.test("#88 New position focus blocks an end date before today and accepts today", async () => {
      const page = await aucklandContext.newPage();
      page.setDefaultTimeout(5000);
      const before = (await listFocuses()).length;
      try {
        await page.goto(origin + "/");
        await page.getByRole("button", { name: "New position focus", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "New position focus" });
        const end = dialog.getByLabel("Period ends", { exact: true });
        await dialog.getByLabel("Document title", { exact: true }).fill("Date validation");
        await dialog.getByLabel("Period starts", { exact: true }).fill("2026-01-01");
        await end.fill(await localDate(page, -1));
        await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(dialog.locator("#end-error")).toHaveText("Choose an end date of today or later.");
        await expect(end).toHaveAttribute("aria-invalid", "true");
        await expect(end).toHaveAttribute("aria-describedby", "end-error");
        await expect(end).toBeFocused();
        assert.equal((await listFocuses()).length, before);
        await end.fill(await localDate(page, 0));
        await expect(dialog.locator("#end-error")).toHaveCount(0);
        await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(page.getByRole("heading", { name: "Date validation", exact: true })).toBeVisible();
        assert.equal((await listFocuses()).length, before + 1);
      } finally { await page.close(); }
    });

    await t.test("#88 Edit title & dates blocks moving the end date into the past", async () => {
      const source = await createFocus("Edit date validation");
      const page = await aucklandContext.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.goto(origin + "/?focus=" + source.id);
        await page.getByRole("button", { name: "Edit title & dates" }).click();
        const dialog = page.getByRole("dialog", { name: "Edit title & dates" });
        const end = dialog.getByLabel("Period ends", { exact: true });
        await end.fill("2026-07-01");
        await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(dialog.locator("#end-error")).toHaveText("Choose an end date of today or later.");
        await expect(end).toBeFocused();
        const stored = (await (await context.request.get(origin + "/api/focuses/" + source.id)).json()) as PositionFocus;
        assert.equal(stored.end, fixtureEnd);
        assert.equal(stored.version, source.version);
      } finally { await page.close(); }
    });

    await t.test("#88 a focus whose period has ended keeps its dates and can still be edited", async () => {
      const id = await endedFocus("Ended period");
      const page = await aucklandContext.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.goto(origin + "/?focus=" + id);
        await page.locator(".read-goal").getByRole("button", { name: "Edit", exact: true }).click();
        await page.getByLabel("SMART goal", { exact: true }).fill("Review the pipeline every fortnight");
        await page.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(page.locator(".read-goal")).toContainText("every fortnight");
        await page.locator(".read-section").first().getByRole("button", { name: "Edit objective", exact: true }).click();
        await page.getByLabel("Objective", { exact: true }).fill("Keep releases dependable and fast");
        await page.getByRole("checkbox", { name: "Other — none of these apply", exact: true }).check();
        await page.getByRole("button", { name: /^Save (changes|objective)$/ }).click();
        await expect(page.locator(".read-section").first()).toContainText("dependable and fast");
        await page.getByRole("button", { name: "Edit title & dates" }).click();
        const dialog = page.getByRole("dialog", { name: "Edit title & dates" });
        await dialog.getByLabel("Document title", { exact: true }).fill("Ended period, renamed");
        await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
        await expect(page.getByRole("heading", { name: "Ended period, renamed", exact: true })).toBeVisible();
        const stored = (await (await context.request.get(origin + "/api/focuses/" + id)).json()) as PositionFocus;
        assert.equal(stored.end, "2026-07-01");
        assert.equal(stored.sections[0]!.objective, "Keep releases dependable and fast");
        assert.deepEqual(stored.sections[0]!.goals, ["Review the pipeline every fortnight"]);
      } finally { await page.close(); }
    });

    await t.test("#143 the banner image help text sits with the image controls, above the mission statement", async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.goto(origin + "/?page=department&departmentTab=direction");
        await page.getByLabel("Organizational mission", { exact: true }).fill("Help everyone meet Jesus.");
        const help = page.getByText("Change the image directly in the preview. The whole image fits without cropping.", { exact: true });
        await expect(help).toBeVisible();
        const box = async (locator: typeof help) => (await locator.boundingBox())!;
        const change = await box(page.getByRole("button", { name: "Change image", exact: true }));
        const hint = await box(help);
        const statement = await box(page.getByText("Mission statement", { exact: true }));
        assert.ok(hint.y >= change.y + change.height - 1, "help text follows the Change image button");
        assert.ok(hint.y + hint.height <= statement.y + 1, "help text comes before the mission statement field");
      } finally { await page.close(); }
    });

    await t.test("#143 the page behind a dialog does not scroll, and scrolling returns when it closes", async () => {
      const source = await createFocus("Scroll lock", Array.from({ length: 4 }, (_, n) => "Goal " + (n + 1)));
      const draft = { title: source.title, start: source.start, end: source.end, version: source.version,
        sections: Array.from({ length: 10 }, (_, n) => ({ kind: "normal", objective: "Objective " + (n + 1), goals: ["Goal one", "Goal two"] })) };
      assert.equal((await context.request.put(origin + "/api/focuses/" + source.id, { headers: { Origin: origin }, data: draft })).status(), 200);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.setViewportSize({ width: 1000, height: 500 });
      const settle = () => page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
      try {
        await page.goto(origin + "/?focus=" + source.id);
        await page.getByRole("button", { name: "Edit title & dates" }).click();
        await page.evaluate("window.scrollTo(0, 120)");
        const scrollY = () => page.evaluate("window.scrollY") as Promise<number>;
        const before = await scrollY();
        assert.equal(before, 120);
        await page.mouse.move(950, 40);
        await page.mouse.wheel(0, 400);
        await settle();
        await page.waitForTimeout(150);
        assert.equal(await scrollY(), before, "page scrolled behind an open dialog");
        await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
        await page.mouse.wheel(0, 400);
        await expect.poll(scrollY).toBeGreaterThan(before);
      } finally { await page.close(); }
    });

    await t.test("#143 the scroll lock holds until the last of several overlapping locks is released", async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.goto(origin + "/");
        // Overlapping dialogs share one lock; the module is loaded through the dev server.
        const states = await page.evaluate(`(async () => {
          const { lockPageScroll } = await import("/client/workspace/scrollLock.ts");
          const root = document.documentElement, overflow = () => getComputedStyle(root).overflowY;
          root.style.overflow = "auto";
          const seen = [overflow()];
          const first = lockPageScroll(), second = lockPageScroll();
          seen.push(overflow());
          first(); first();
          seen.push(overflow());
          second();
          seen.push(overflow(), root.style.overflow);
          root.style.overflow = "";
          return seen;
        })()`);
        assert.deepEqual(states, ["auto", "hidden", "hidden", "auto", "auto"]);
      } finally { await page.close(); }
    });

    await t.test("#143 Loading initiatives only appears when the wait is noticeable", async () => {
      const source = await createFocus("Loading delay");
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.clock.install();
        await page.goto(origin + "/?focus=" + source.id);
        await expect(page.getByRole("heading", { name: "Loading delay", exact: true })).toBeVisible();
        await page.clock.pauseAt(new Date(Date.now() + 5000));
        const loading = page.getByText("Loading initiatives…", { exact: true });
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        await page.route("**/api/department/direction", async (route) => { const response = await route.fetch(); await gate; await route.fulfill({ response }); });
        await page.locator(".read-section").first().getByRole("button", { name: "Edit objective", exact: true }).click();
        await expect(page.getByLabel("Objective", { exact: true })).toBeVisible();
        await expect(loading).toHaveCount(0);
        await page.clock.runFor(300);
        await expect(loading).toHaveCount(0);
        await page.clock.runFor(200);
        await expect(loading).toBeVisible();
        release();
        await expect(page.getByRole("checkbox", { name: "Other — none of these apply", exact: true })).toBeVisible();
        await expect(loading).toHaveCount(0);
        await page.unroute("**/api/department/direction");

        // A load that finishes straight away never shows it, even once the delay has passed.
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.locator(".read-section").first().getByRole("button", { name: "Edit objective", exact: true }).click();
        await expect(page.getByRole("checkbox", { name: "Other — none of these apply", exact: true })).toBeVisible();
        await expect(loading).toHaveCount(0);
        await page.clock.runFor(1000);
        await expect(loading).toHaveCount(0);

        // The Guide's Strategic initiatives topic follows the same rule.
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.getByRole("link", { name: "Guide", exact: true }).click();
        let releaseGuide!: () => void;
        const guideGate = new Promise<void>((resolve) => { releaseGuide = resolve; });
        await page.route("**/api/department/direction", async (route) => { const response = await route.fetch(); await guideGate; await route.fulfill({ response }); });
        await page.getByRole("button", { name: "Strategic initiatives", exact: true }).click();
        await expect(page.getByRole("heading", { name: "Explore our strategic initiatives" })).toBeVisible();
        await expect(loading).toHaveCount(0);
        await page.clock.runFor(450);
        await expect(loading).toBeVisible();
        releaseGuide();
        await expect(loading).toHaveCount(0);
      } finally { await page.close(); }
    });
  } finally {
    await browser.close();
    await vite?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await f.close();
  }
});
