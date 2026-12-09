import type { GuideContent } from "../shared/guide.js";
import { fixtureEnd } from "./fixture-dates.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import pg from "pg";
import { chromium, expect } from "@playwright/test";
import { createServer as createViteServer } from "vite";
import { migrate } from "./schema.js";
import { createApp } from "./app.js";

test(
  "first-focus guidance through the member workspace",
  { timeout: 90000 },
  async (t) => {
    const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const schema = `guidance_${randomUUID().replaceAll("-", "")}`;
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
      const user = randomUUID(),
        department = randomUUID();
      await db.query(
        "INSERT INTO users(id,google_sub,email,name) VALUES($1,'guidance-user','member@example.test','Taylor Morgan')",
        [user],
      );
      await db.query(
        "INSERT INTO departments(id,name) VALUES($1,'Engineering')",
        [department],
      );
      await db.query("INSERT INTO memberships VALUES($1,$2,'member',NULL)", [
        user,
        department,
      ]);
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const origin = `http://127.0.0.1:${address.port}`;
      const app = createApp(db, { origin, localUserId: user });
      vite = await createViteServer({
        server: { middlewareMode: { server }, hmr: { server } },
        appType: "spa",
      });
      app.use(vite.middlewares);
      server.on("request", app);
      browser = await chromium.launch();
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1000 },
      });
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));

      await t.test("Guide compares one workshop across objective types", async () => {
        await page.goto(origin + "/?page=guide");
        await page.getByRole("button", { name: "Objectives", exact: true }).click();
        const example = page.getByRole("region", { name: "Choose an objective type" });
        await expect(example.getByText("Contribution", { exact: true })).toBeVisible();
        await expect(example.getByText("Personal development (optional)", { exact: true })).toBeVisible();
        await expect(example.getByText("Leadership assignment (optional)", { exact: true })).toBeVisible();
        await expect(example.getByText("“I’ll practise inviting quieter teammates into the workshop discussion so we hear their concerns before we agree on the launch plan.”", { exact: true })).toBeVisible();
        for (const question of ["Did the team agree on a plan it can use?", "Whose concerns did you bring into the discussion, and what would you do differently next time?", "How did the coaching help your teammate lead the workshop?"]) {
          await expect(example.getByText(question, { exact: true })).toBeVisible();
        }
        await expect(example.getByText("You can have a complete focus with contribution objectives alone.")).toBeVisible();
      });

      await t.test("Guide API pairs each workshop objective with its review question", async () => {
        const response = await page.request.get(origin + "/api/guide");
        assert.equal(response.status(), 200);
        const guide: GuideContent = await response.json();
        const workshop = guide.objectives.steps.find(step => step.title === "Choose an objective type");
        assert.ok(workshop, "the Objectives walkthrough includes the workshop");
        assert.deepEqual(workshop.paragraphs, [
          "The same workshop can serve three purposes. When planning your focus with your career lead, ask what you want to review afterward.",
          "Contribution · “I’ll facilitate a workshop so the team can agree on a launch plan.” At review · Did the team agree on a plan it can use?",
          "Personal development (optional) · “I’ll practise inviting quieter teammates into the workshop discussion so we hear their concerns before we agree on the launch plan.” At review · Whose concerns did you bring into the discussion, and what would you do differently next time?",
          "Leadership assignment (optional) · “My manager asked me to coach a teammate to lead the next workshop.” At review · How did the coaching help your teammate lead the workshop?",
          "You can have a complete focus with contribution objectives alone.",
        ]);
      });

      await t.test("served guide requires review and does not promise confirmed amendments", async () => {
        const response = await page.request.get(origin + "/api/guide");
        assert.equal(response.status(), 200);
        const content = JSON.stringify(await response.json());
        assert.match(content, /latest saved version/i);
        assert.match(content, /request.{0,60}review/i);
        assert.doesNotMatch(content, /can revise (?:it )?together/i);
      });

      await t.test(
        "an empty workspace explains the process without creating a focus",
        async () => {
          await page.goto(origin);
          const firstFocus = page.locator(".empty-base");
          await expect(
            firstFocus.getByRole("heading", { name: "Your first position focus" }),
          ).toBeVisible();
          await expect(
            firstFocus.getByRole("button", { name: "Start here" }),
          ).toHaveCount(0);
          const startDraft = firstFocus.getByRole("button", { name: "Start my draft", exact: true }),
            readGuide = firstFocus.getByRole("button", { name: "Read the Guide", exact: true });
          await expect(page.getByRole("button", { name: "New position focus", exact: true })).not.toHaveClass(/primary/);
          await expect(startDraft).toHaveClass(/primary/);
          await expect(readGuide).not.toHaveClass(/primary/);
          const reassurance = await firstFocus
            .getByText("An incomplete draft is a useful starting point.")
            .boundingBox();
          const buttons = await Promise.all([startDraft.boundingBox(), readGuide.boundingBox()]);
          const lowest = Math.max(...buttons.map(box => box!.y + box!.height));
          assert.ok(reassurance && reassurance.y - lowest >= 12, "the reassurance is set apart from the buttons");
          await startDraft.click();
          await expect(page.getByRole("heading", { name: "New position focus", exact: true })).toBeVisible();
          await page.getByRole("button", { name: "Close dialog", exact: true }).click();
          await expect(page.getByRole("dialog")).toHaveCount(0);
          await readGuide.click();
          await expect(
            page.getByRole("heading", {
              name: "A draft, a conversation, an agreed focus.",
            }),
          ).toBeVisible();
          await expect(
            page.getByRole("button", { name: "Start here", exact: true }),
          ).toHaveAttribute("aria-pressed", "true");
          await expect(
            page.getByText(
              "Saved drafts, including personal development objectives and leadership assignments, are visible to you and your career lead so you can discuss work in progress.",
              { exact: false },
            ),
          ).toBeVisible();
          await expect(page.getByText("Personal development means your own growth, not private goals. It can extend beyond immediate work tasks, but happens in work time and should support your career. Your career lead provides input and agrees these goals with you.", { exact: true })).toBeVisible();
          await expect(page.getByText("Request review sends the whole focus, including personal development objectives and leadership assignments, for agreement and confirmation.", { exact: true })).toBeVisible();
          await expect(
            page.getByText("the focus can’t be edited or unlocked.", {
              exact: false,
            }),
          ).toBeVisible();
          await expect(
            page.getByRole("heading", {
              name: "Choose initiatives",
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            page.getByText(
              "When editing an objective, choose all the initiatives it supports, or Other if none fit.",
              { exact: true },
            ),
          ).toBeVisible();
          const process = page.getByRole("figure", {
            name: "A typical position focus process",
          });
          await expect(process).toBeVisible();
          await expect(
            process.getByText("Refine before confirming", { exact: true }),
          ).toBeVisible();
          await expect(
            process.getByText("Once agreed", { exact: true }),
          ).toBeVisible();
          await expect(page.getByText("Request review of the latest saved version before confirmation. If you save more changes, send them for review again.", { exact: true })).toBeVisible();
          await expect(page.getByText("Career leads request review of their own focus too. Review it again or discuss it with your senior or manager; you can confirm it yourself without another reviewer or a note.", { exact: true })).toBeVisible();
          await expect(process.getByRole("listitem")).toHaveText([
            "Prepare a small draft",
            "Request review and discuss",
            "Agree, then confirm",
          ]);
          assert.deepEqual(
            await (await page.request.get(origin + "/api/focuses")).json(),
            [],
          );
          await page
            .getByRole("button", { name: "Start my draft", exact: true })
            .click();
          await expect(
            page.getByRole("heading", { name: "Your first position focus" }),
          ).toBeVisible();
          await expect(page.getByRole("heading", { name: "New position focus", exact: true })).toBeVisible();
          await expect(page.getByLabel("Document title")).toBeVisible();
          await page.getByRole("button", { name: "Close dialog", exact: true }).click();
          assert.deepEqual(
            await (await page.request.get(origin + "/api/focuses")).json(),
            [],
          );
          await page
            .getByRole("link", { name: "Guide", exact: true })
            .click();
          await expect(
            page.getByRole("heading", {
              name: "A draft, a conversation, an agreed focus.",
            }),
          ).toBeVisible();
        },
      );

      await t.test(
        "the engineering example is illustrative and the simple example remains available on a small phone",
        async () => {
          await page.setViewportSize({ width: 320, height: 740 });
          await page
            .getByRole("button", {
              name: "See an engineering example →",
              exact: true,
            })
            .click();
          await expect(
            page.getByRole("heading", { name: "Objective 1", exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("button", {
              name: "Engineering Example",
              exact: true,
            }),
          ).toHaveAttribute("aria-current", "step");
          await expect(page.locator(".read-goal")).toHaveCount(2);
          await expect(
            page.getByRole("heading", {
              name: "Strategic initiatives",
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            page.locator(".read-objective").getByRole("listitem"),
          ).toHaveText(["Love What We Build", "Rethink How We Build"]);
          const note = page.getByText(
            "Example initiatives. When you edit an objective, you choose from your department’s own initiatives.",
            { exact: true },
          );
          await expect(note).toBeVisible();
          await expect(page.locator(".read-objective ul")).toHaveAccessibleDescription(
            "Example initiatives. When you edit an objective, you choose from your department’s own initiatives.",
          );
          await expect(
            page.locator(".lesson-body").getByRole("heading"),
          ).toHaveText(["Objective 1", "Strategic initiatives", "SMART goals"]);
          await expect(page.locator(".read-objective > .read-text")).toHaveText(
            "Help viewers understand how to take a meaningful next step after watching a film.",
          );
          await expect(page.locator(".read-goal .read-text")).toHaveText([
            /^By \d{1,2} [A-Z][a-z]+ \d{4}, agree the intended next step with Product, test the current screen with five viewers, and record where they struggle\.$/,
            /^By \d{1,2} [A-Z][a-z]+ \d{4}, release an agreed improvement with QA checks and repeat the task with five viewers\. Aim for at least four to find the next step without help; record remaining difficulties\.$/,
          ]);
          assert.equal(
            await page.evaluate(
              "document.documentElement.scrollWidth <= innerWidth",
            ),
            true,
          );
          const submenu = page.getByLabel("Steps within Example");
          await expect(submenu.getByRole("button")).toHaveText([
            "Single Example",
            "Engineering Example",
          ]);
          await expect(
            page.getByRole("button", { name: "Example", exact: true }),
          ).toHaveAttribute("aria-expanded", "true");
          await expect(
            page
              .locator(".lesson-body")
              .getByRole("button", { name: /Example$/ }),
          ).toHaveCount(0);
          await submenu
            .getByRole("button", { name: "Single Example", exact: true })
            .click();
          await expect(
            submenu.getByRole("button", {
              name: "Single Example",
              exact: true,
            }),
          ).toHaveAttribute("aria-current", "step");
          await expect(
            page.getByRole("heading", { name: "Objective 1", exact: true }),
          ).toBeFocused();
          await expect(page.locator(".read-objective")).toContainText(
            "Help new team members",
          );
          await expect(
            page.locator(".read-objective").getByRole("listitem"),
          ).toHaveText(["Role Clarity And Growth"]);
          await expect(page.locator(".read-objective .alignment-note")).toHaveText(
            "Example initiatives. When you edit an objective, you choose from your department’s own initiatives.",
          );
          await expect(page.locator(".read-goal")).toHaveCount(2);
          await expect(page.locator(".read-goal .read-text")).toHaveText([
            /^By \d{1,2} [A-Z][a-z]+ \d{4}, publish a one-page checklist covering the five essential onboarding tasks, checked by the onboarding lead\.$/,
            /^By \d{1,2} [A-Z][a-z]+ \d{4}, test the checklist with five new team members; at least four can find all five tasks without help\.$/,
          ]);
          await submenu
            .getByRole("button", { name: "Engineering Example", exact: true })
            .focus();
          await page.keyboard.press("Enter");
          await expect(
            submenu.getByRole("button", {
              name: "Engineering Example",
              exact: true,
            }),
          ).toHaveAttribute("aria-current", "step");
          await page
            .getByRole("button", {
              name: "Go to my position focuses",
              exact: true,
            })
            .click();
          await expect(
            page.getByRole("heading", { name: "Your first position focus" }),
          ).toBeVisible();
          assert.deepEqual(
            await (await page.request.get(origin + "/api/focuses")).json(),
            [],
          );
        },
      );

      await t.test(
        "the Time-bound lesson example uses a dated goal with a year and an empty initiatives list has no blank menu row",
        async () => {
          await page.goto(origin + "/?page=guide");
          await page.getByRole("button", { name: "SMART goals", exact: true }).click();
          for (let i = 0; i < 4; i++)
            await page.getByRole("button", { name: "Next →", exact: true }).click();
          await expect(page.locator(".lesson-card h2")).toHaveText("Time-bound");
          await expect(page.locator(".strong-example p")).toHaveText(
            /^By \d{1,2} [A-Z][a-z]+ \d{4}, test the checklist with five new team members and record the results\.$/,
          );
          await page.getByRole("button", { name: "Strategic initiatives", exact: true }).click();
          await expect(
            page.getByRole("heading", { name: "No active initiatives yet.", exact: true }),
          ).toBeVisible();
          await expect(page.locator(".guide-navigation .lesson-steps")).toHaveCount(0);
          await page.goto(origin);
        },
      );

      await t.test(
        "minimal manual forms preserve a phone draft through rotation, a failed save and a successful retry",
        async () => {
          await page
            .getByRole("button", { name: "New position focus", exact: true })
            .click();
          await page.getByLabel("Document title").fill("My first focus");
          await page.getByLabel("Period starts").fill("2026-11-01");
          await page.getByLabel("Period ends").fill(fixtureEnd);
          await page
            .getByRole("button", {
              name: /^Save (changes|objective)$/,
              exact: true,
            })
            .click();
          await page
            .getByRole("button", { name: "Add objective", exact: true })
            .click();
          const objective =
            "Help engineers diagnose failed releases quickly so service can be restored with confidence.";
          await page.getByLabel("Objective", { exact: true }).fill(objective);
          await expect(
            page.getByRole("radio", { name: "Contribution", exact: true }),
          ).toBeChecked();
          await page
            .getByRole("radio", { name: "Personal development (optional)", exact: true })
            .check();
          await page
            .getByRole("radio", { name: "Leadership assignment (optional)", exact: true })
            .check();
          await page
            .getByRole("radio", { name: "Contribution", exact: true })
            .check();
          await page.getByRole("checkbox", { name: "Other — none of these apply", exact: true }).check();
          await page.setViewportSize({ width: 844, height: 390 });
          await expect(
            page.getByLabel("Objective", { exact: true }),
          ).toHaveValue(objective);
          await page.setViewportSize({ width: 390, height: 844 });
          const failSave = async (route: import("@playwright/test").Route) =>
            route.request().method() === "PUT"
              ? route.fulfill({
                  status: 503,
                  contentType: "application/json",
                  body: JSON.stringify({ error: "Temporarily unavailable." }),
                })
              : route.continue();
          await page.route("**/api/focuses/*", failSave);
          await page
            .getByRole("button", {
              name: /^Save (changes|objective)$/,
              exact: true,
            })
            .click();
          await expect(page.getByRole("alert")).toHaveText(
            "Temporarily unavailable.",
          );
          await expect(
            page.getByLabel("Objective", { exact: true }),
          ).toHaveValue(objective);
          await page.unroute("**/api/focuses/*", failSave);
          await page
            .getByRole("button", {
              name: /^Save (changes|objective)$/,
              exact: true,
            })
            .click();
          await expect(page.locator(".read-objective")).toContainText(
            objective,
          );
          await page
            .getByRole("button", { name: "+ Add SMART goal", exact: true })
            .click();
          const goal =
            "By 30 November, test the recovery notes with two engineers and record whether each can identify the next action without help.";
          await page.getByLabel("SMART goal", { exact: true }).fill(goal);
          await expect(
            page.getByLabel("SMART goal", { exact: true }),
          ).toHaveValue(goal);
          assert.equal(
            await page.evaluate(
              "document.documentElement.scrollWidth <= innerWidth",
            ),
            true,
          );
          await page
            .getByRole("button", {
              name: /^Save (changes|objective)$/,
              exact: true,
            })
            .click();
          await page.reload();
          await expect(page.locator(".read-goal")).toContainText(goal);
          const focuses = await (
            await page.request.get(origin + "/api/focuses")
          ).json();
          const saved = await (
            await page.request.get(origin + "/api/focuses/" + focuses[0].id)
          ).json();
          assert.equal(saved.sections[0].kind, "normal");
          assert.equal(saved.sections[0].objective, objective);
          assert.deepEqual(saved.sections[0].goals, [goal]);
        },
      );

      await t.test(
        "guide navigation and writing actions fit portrait, landscape, tablet and desktop layouts",
        async () => {
          const focuses = await (
            await page.request.get(origin + "/api/focuses")
          ).json();
          for (const viewport of [
            { width: 320, height: 740 },
            { width: 390, height: 844 },
            { width: 667, height: 375 },
            { width: 812, height: 375 },
            { width: 844, height: 390 },
            { width: 768, height: 1024 },
            { width: 1440, height: 1000 },
          ]) {
            const review = await browser!.newPage({ viewport, hasTouch: true });
            review.setDefaultTimeout(5000);
            review.on("pageerror", (error) => errors.push(error.message));
            try {
              await review.goto(origin + "/?page=guide");
              await expect(
                review.getByRole("heading", {
                  name: "A draft, a conversation, an agreed focus.",
                }),
              ).toBeVisible();
              const process = review.getByRole("figure", {
                name: "A typical position focus process",
              });
              await expect(
                process.getByText("Refine before confirming", { exact: true }),
              ).toBeVisible();
              await expect(
                process.getByText("Once agreed", { exact: true }),
              ).toBeVisible();
              const diagram = await process.boundingBox();
              assert.ok(
                diagram &&
                  diagram.x >= 0 &&
                  diagram.x + diagram.width <= viewport.width,
              );
              const stages = await process.getByRole("listitem").all();
              const boxes = await Promise.all(
                stages.map((stage) => stage.boundingBox()),
              );
              for (const box of boxes)
                assert.ok(
                  box &&
                    diagram &&
                    box.x >= diagram.x &&
                    box.x + box.width <= diagram.x + diagram.width,
                );
              if (viewport.width <= 390)
                assert.ok(
                  boxes[0] &&
                    boxes[1] &&
                    boxes[2] &&
                    boxes[0].y < boxes[1].y &&
                    boxes[1].y < boxes[2].y,
                );
              if (viewport.width === 1440)
                assert.ok(
                  boxes[0] &&
                    boxes[1] &&
                    boxes[2] &&
                    boxes[0].x < boxes[1].x &&
                    boxes[1].x < boxes[2].x,
                );
              assert.equal(
                await review.evaluate(
                  "document.documentElement.scrollWidth <= innerWidth",
                ),
                true,
                `Start here at ${viewport.width}×${viewport.height}`,
              );
              await review
                .getByRole("button", {
                  name: "Explore objectives →",
                  exact: true,
                })
                .click();
              if (viewport.width <= 620 || viewport.height <= 500) {
                await review
                  .getByRole("button", { name: "← Previous", exact: true })
                  .click();
                await expect(
                  review.getByRole("button", {
                    name: "Start here",
                    exact: true,
                  }),
                ).toHaveAttribute("aria-pressed", "true");
              }
              await review
                .getByRole("button", { name: "Example", exact: true })
                .click();
              await review
                .getByRole("button", {
                  name: "Engineering Example",
                  exact: true,
                })
                .click();
              await expect(
                review.getByRole("heading", {
                  name: "Objective 1",
                  exact: true,
                }),
              ).toBeVisible();
              if (viewport.width <= 620 || viewport.height <= 500) {
                await expect(
                  review.getByRole("heading", {
                    name: "Objective 1",
                    exact: true,
                  }),
                ).toBeInViewport();
              }
              const exampleNavigation = await review
                .getByLabel("Steps within Example")
                .boundingBox();
              const readingPanel = await review
                .locator(".lesson-body")
                .boundingBox();
              if (viewport.width <= 900)
                assert.ok(
                  exampleNavigation &&
                    readingPanel &&
                    exampleNavigation.y + exampleNavigation.height <=
                      readingPanel.y,
                  `Example navigation must not overlap its content at ${viewport.width}×${viewport.height}`,
                );
              assert.equal(
                await review.evaluate(
                  "document.documentElement.scrollWidth <= innerWidth",
                ),
                true,
                `Guide at ${viewport.width}×${viewport.height}`,
              );
              await review.goto(origin + "/?focus=" + focuses[0].id);
              await review
                .getByRole("button", { name: "Edit objective", exact: true })
                .click();
              await expect(
                review.getByLabel("Objective", { exact: true }),
              ).toBeInViewport();
              assert.equal(
                await review.evaluate(
                  "!['auto','scroll'].includes(getComputedStyle(document.querySelector('.objective-editor')).overflowY)",
                ),
                true,
                "The objective editor uses the page scroll",
              );
              const unsaved = "Draft for discussion. ".repeat(60);
              await review
                .getByLabel("Objective", { exact: true })
                .fill(unsaved);
              await expect(
                review.getByLabel("Objective", { exact: true }),
              ).toHaveValue(unsaved);
              await review
                .getByRole("button", { name: "Save objective", exact: true })
                .scrollIntoViewIfNeeded();
              await expect(
                review.getByRole("button", {
                  name: "Save objective",
                  exact: true,
                }),
              ).toBeInViewport();
              await expect(
                review.getByRole("button", { name: "Cancel", exact: true }),
              ).toBeInViewport();
              assert.equal(
                await review.evaluate(
                  "document.documentElement.scrollWidth <= innerWidth",
                ),
                true,
                `Writer at ${viewport.width}×${viewport.height}`,
              );
              review.once("dialog", (dialog) => dialog.accept());
              await review
                .getByRole("button", { name: "Cancel", exact: true })
                .click();
              await expect(review.locator(".read-objective")).not.toContainText(
                unsaved,
              );
            } finally {
              await review.close();
            }
          }
        },
      );

      await t.test("Guide starts a new draft over the focus list after viewing a focus", async () => {
        const focuses = await (await page.request.get(origin + "/api/focuses")).json();
        assert.ok(focuses.length);
        await page.goto(origin + "/?focus=" + focuses[0].id);
        await page.getByRole("link", { name: "Guide", exact: true }).click();
        await page.getByRole("button", { name: "Start my draft", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "New position focus" })).toBeVisible();
        assert.equal(new URL(page.url()).searchParams.has("focus"), false);
        await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(page.locator(".focus-list")).toBeVisible();
        await expect(page.getByRole("button", { name: "New position focus", exact: true })).toHaveClass(/primary/);
      });

      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await vite?.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);
