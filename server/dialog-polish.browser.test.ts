import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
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
      const response = await post({ title, start: "2026-01-01", end: "2099-12-31", sections: [{ kind: "normal", objective: "Raise release confidence for every product team", goals }] });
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
        await dialog.getByLabel("Period starts", { exact: true }).fill("2099-01-01");
        await dialog.getByLabel("Period ends", { exact: true }).fill("2099-12-31");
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
  } finally {
    await browser.close();
    await vite?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await f.close();
  }
});
