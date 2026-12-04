import { fixtureEnd } from "./fixture-dates.js";
import sharp from "sharp";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import pg from "pg";
import { chromium, expect } from "@playwright/test";
import { createServer as createViteServer } from "vite";
import { createApp } from "./app.js";
import { migrate } from "./schema.js";

test("private browser state follows the current server session", { timeout: 60000 }, async (t) => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const schema = `session_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const db = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: `-c search_path=${schema}`,
  });
  const server = createServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let vite: Awaited<ReturnType<typeof createViteServer>> | undefined;
  try {
    await migrate(db);
    const memberA = randomUUID(), memberB = randomUUID(), department = randomUUID();
    await db.query("INSERT INTO departments(id,name) VALUES($1,'Engineering')", [department]);
    for (const [id, name] of [[memberA, "Member A"], [memberB, "Member B"]]) {
      await db.query(
        "INSERT INTO users(id,google_sub,email,name) VALUES($1::uuid,$1::text,$2,$3)",
        [id, `${id}@example.test`, name],
      );
      await db.query("INSERT INTO approved_emails VALUES($1)", [`${id}@example.test`]);
      await db.query("INSERT INTO memberships VALUES($1,$2,'member',NULL)", [id, department]);
      await db.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 day')", [
        createHash("sha256").update(id!).digest("hex"), id,
      ]);
    }
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const diagnosticEvents: string[] = [];
    const app = createApp(db, { origin, logging: {async emit(name, operation) { diagnosticEvents.push(name + ' ' + operation); }} });
    vite = await createViteServer({
      server: { middlewareMode: { server }, hmr: { server } }, appType: "spa",
    });
    app.use(vite.middlewares);
    server.on("request", app);
    browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    async function signIn(userId: string) {
      await context.addCookies([{ name: "lantern-session", value: userId, url: origin }]);
    }
    async function refreshSession() {
      await page.evaluate("window.dispatchEvent(new Event('focus'))");
    }
    async function createFocus(userId: string, title: string) {
      await signIn(userId);
      const response = await context.request.post(`${origin}/api/focuses`, {
        headers: { Origin: origin },
        data: { title, start: "2026-01-01", end: fixtureEnd, sections: [
          { kind: "normal", objective: `${title} objective`, goals: [] },
        ] },
      });
      assert.equal(response.status(), 201);
      return (await response.json()) as { id: string };
    }
    const focusA = await createFocus(memberA, "Private member A focus");
    await createFocus(memberB, "Private member B focus");

    await t.test("a first-party script exception reaches the application log", async () => {
      await signIn(memberA);
      await page.goto(origin + '/?page=account');
      await expect(page.getByLabel('Display name', {exact:true})).toBeVisible();
      await page.route('**/synthetic-logging-check.js', route => route.fulfill({
        contentType:'application/javascript', body:`
          import { api, ApiError } from '/client/workspace/api.ts';
          let reports = 0;
          const send = window.fetch;
          window.fetch = (...args) => {
            if (args[0] === '/api/diagnostics/browser-error') reports++;
            return send(...args);
          };
          window.dispatchEvent(new ErrorEvent('error', {filename:location.href, error:new ApiError('Expected conflict',409)}));
          document.documentElement.dataset.conflictReports = String(reports);
          const deadline = AbortSignal.timeout(1);
          await new Promise(resolve => deadline.addEventListener('abort', resolve, {once:true}));
          await api('/api/session','GET',undefined,deadline).catch(() => {});
          document.documentElement.dataset.timeoutReports = String(reports);
          window.fetch = send;
          setTimeout(() => { throw new Error('synthetic private text'); }, 0);
        `,
      }));
      const reported = page.waitForRequest(request => request.url().endsWith('/api/diagnostics/browser-error'));
      await page.addScriptTag({type:'module', url:origin + '/synthetic-logging-check.js'});
      await expect(page.locator('html')).toHaveAttribute('data-conflict-reports','0');
      await expect(page.locator('html')).toHaveAttribute('data-timeout-reports','1');
      assert.equal((await (await reported).allHeaders()).referer, undefined);
      await expect.poll(() => diagnosticEvents.filter(e => e === 'browser.exception browser.account').length).toBe(2);
    });

    await t.test("appearance is visible before the application bundle loads", async () => {
      for (const scenario of [
        { stored: "dark", system: "light", expected: "dark" },
        { stored: "system", system: "dark", expected: "dark" },
        { stored: null, system: "dark", expected: "dark" },
        { stored: "light", system: "dark", expected: "light" },
        { stored: "invalid", system: "light", expected: "light" },
        { stored: null, system: "dark", expected: "dark", denied: true },
      ] as const) {
        const initial = await browser!.newContext({ colorScheme: scenario.system });
        let release!: () => void;
        const held = new Promise<void>(resolve => { release = resolve; });
        try {
          await initial.addInitScript(({ stored, denied }) => {
            if (stored !== null) localStorage.setItem("lantern-appearance", stored);
            if (denied) Storage.prototype.getItem = () => { throw new Error("Storage unavailable"); };
          }, { stored: scenario.stored, denied: "denied" in scenario });
          const firstPage = await initial.newPage();
          await firstPage.route("**/client/main.tsx", async route => {
            await held;
            await route.continue().catch(() => {});
          });
          await firstPage.goto(origin, { waitUntil: "commit" });
          await expect(firstPage.locator("html")).toHaveAttribute("data-theme", scenario.expected);
          await expect(firstPage.locator("html")).toHaveCSS("color-scheme", scenario.expected);
          await expect(firstPage.locator("#root")).toBeEmpty();
          const { data } = await sharp(await firstPage.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
          if (scenario.expected === "dark") assert.ok(Math.max(data[0]!, data[1]!, data[2]!) < 64, "The waiting page should paint dark.");
          else assert.ok(Math.min(data[0]!, data[1]!, data[2]!) > 200, "The waiting page should paint light.");
        } finally {
          release();
          await initial.close();
        }
      }
    });

    await t.test("appearance follows system and remembers a choice across reloads", async () => {
      await signIn(memberA);
      await page.emulateMedia({ colorScheme: "dark" });
      await page.goto(`${origin}/?page=account`);
      await expect(page.getByRole("radio", { name: "System" })).toBeChecked();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await page.getByRole("radio", { name: "Light", exact: true }).check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
      await page.reload();
      await expect(page.getByRole("radio", { name: "Light", exact: true })).toBeChecked();
      await page.getByRole("radio", { name: "Dark", exact: true }).check();
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await page.evaluate(() => localStorage.clear());
      await page.emulateMedia({ colorScheme: "light" });
      await page.reload();
      await expect(page.getByRole("radio", { name: "System" })).toBeChecked();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    });

    await t.test("switching accounts in another tab clears the previous member's focus", async () => {
      await signIn(memberA);
      await page.goto(`${origin}/?focus=${focusA.id}`);
      await expect(page.getByRole("heading", { name: "Private member A focus", exact: true })).toBeVisible();
      await signIn(memberB);
      await refreshSession();
      await expect(page.locator(".aside-foot")).toContainText("Member B");
      await expect(page.getByText("Private member A focus objective", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Private member B focus", exact: true })).toBeVisible();
    });

    await t.test("a delayed profile save cannot restore the previous member's account", async () => {
      await signIn(memberA);
      await page.goto(origin);
      await page.getByRole("link", { name: "Account", exact: true }).click();
      await page.getByLabel("Display name", { exact: true }).fill("Saved member A");
      let release!: () => void, captured!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const ready = new Promise<void>((resolve) => { captured = resolve; });
      await page.route("**/api/account", async (route) => {
        const response = await route.fetch();
        captured();
        await held;
        await route.fulfill({ response });
      }, { times: 1 });
      try {
        await page.getByLabel("Display name", { exact: true }).press("Enter");
        await ready;
        await signIn(memberB);
        await refreshSession();
        await expect(page.locator(".aside-foot")).toContainText("Member B");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        const response = page.waitForResponse("**/api/account");
        release();
        await (await response).finished();
        await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
        await expect(page.locator(".aside-foot")).toContainText("Member B");
        await expect(page.getByLabel("Display name", { exact: true })).toHaveValue("Member B");
      } finally {
        release();
        await page.unroute("**/api/account");
      }
    });

    await t.test("an older session response cannot replace a newer account refresh", async () => {
      await signIn(memberA);
      await page.goto(origin);
      await expect(page.getByRole("button", { name: "Private member A focus", exact: true })).toBeVisible();
      let release!: () => void, captured!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const ready = new Promise<void>((resolve) => { captured = resolve; });
      await page.route("**/api/session", async (route) => {
        const response = await route.fetch();
        captured();
        await held;
        await route.fulfill({ response });
      }, { times: 1 });
      try {
        await refreshSession();
        await ready;
        await signIn(memberB);
        await refreshSession();
        await expect(page.locator(".aside-foot")).toContainText("Member B");
        await expect(page.getByRole("button", { name: "Private member B focus", exact: true })).toBeVisible();
        const response = page.waitForResponse("**/api/session");
        release();
        await (await response).finished();
        await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
        await expect(page.locator(".aside-foot")).toContainText("Member B");
      } finally {
        release();
        await page.unroute("**/api/session");
      }
    });

    await t.test("membership changes clear documents from the previous department", async () => {
      await signIn(memberB);
      await page.goto(origin);
      await page.getByRole("button", { name: "Private member B focus", exact: true }).click();
      await expect(page.getByText("Private member B focus objective", { exact: true })).toBeVisible();
      // Synthetic department change tests scope isolation; no transfer UI is implied.
      const otherDepartment = randomUUID();
      await db.query("INSERT INTO departments(id,name) VALUES($1,'Other department')", [otherDepartment]);
      await db.query("UPDATE memberships SET department_id=$1 WHERE user_id=$2", [otherDepartment, memberB]);
      await createFocus(memberB, "Current department focus");
      await refreshSession();
      await expect(page.locator(".aside-foot")).toContainText("Other department");
      await expect(page.getByText("Private member B focus objective", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Current department focus", exact: true })).toBeVisible();
      await db.query("UPDATE memberships SET deleted_at=now() WHERE user_id=$1", [memberB]);
      await refreshSession();
      await expect(page.getByRole("heading", { name: "Your account is ready", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Current department focus", exact: true })).toHaveCount(0);
    });
    await t.test("a suspended member sees only the account notice, including on a direct focus link", async () => {
      await signIn(memberA);
      await db.query('SELECT owner_set_suspension($1,true)',[memberA]);
      await page.goto(origin+'/?focus='+focusA);
      await expect(page.getByRole('heading',{name:'Your Lantern account is suspended.'})).toBeVisible();
      await expect(page.locator('aside')).toHaveCount(0);
      await expect(page.getByText('Private member A focus',{exact:true})).toHaveCount(0);
      assert.equal((await context.request.get(origin+'/api/focuses/'+focusA)).status(),403);
    });
  } finally {
    await browser?.close();
    await vite?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
