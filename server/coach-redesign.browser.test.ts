import { fixtureEnd } from "./fixture-dates.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";
import type { CoachProvider } from "./coach-provider.js";
import type { CoachCheckpoint, CoachSuggestion } from "../shared/coach.js";

async function world(reply: (stage: string, context: CoachCheckpoint) => CoachSuggestion, options?: { start: string; end: string; timezoneId?: string }) {
  const calls: Array<{ stage: string; context: CoachCheckpoint }> = [];
  const coach: CoachProvider = { async suggest(_system, text, validate) {
    const input = JSON.parse(text); calls.push(input); return validate(reply(input.stage, input.context));
  } };
  const f = await coachingFixture(coach, resolveFeatureConfig({ LANTERN_FEATURES: "coach=on,coach-redesign=on,objective-ideas=off,smart-goal-target-date=off" }, "local"));
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "spa" });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  const context = await browser.newContext(options?.timezoneId ? { timezoneId: options.timezoneId } : {});
  await context.addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const focus = await (await f.request("member", "/api/focuses", "POST", {
    title: "Trainer focus", start: options?.start ?? "2026-11-01", end: options?.end ?? fixtureEnd, sections: [],
  })).json();
  await page.goto(f.origin + "/?focus=" + focus.id);
  await page.getByRole("button", { name: "Add objective", exact: true }).click();
  await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
  return { ...f, calls, page, focus, async close() { await browser.close(); await vite.close(); await f.close(); } };
}

test("Your work keeps the six-month prompt available while the member types", async () => {
  const f = await world(() => ({}));
  try {
    const work = f.page.getByRole("textbox", { name: "Your work", exact: true });
    const next = f.page.getByRole("button", { name: "Next", exact: true });
    await f.page.getByRole("radio", { name: "Contribution", exact: true }).check();
    const hint = "What difference could the work you take on over the next six months make for the people you’d like to help?";
    const help = f.page.getByText(hint, { exact: true });
    await expect(work).toHaveAttribute("placeholder", hint);
    await expect(help).toBeHidden();
    await f.page.setViewportSize({ width: 320, height: 660 });
    await f.page.addStyleTag({ content: ":root { --text-body: 24px; }" });
    const showingHint = work.and(f.page.locator(":placeholder-shown"));
    await expect(showingHint).toBeVisible();
    await expect(work).toHaveValue("");
    assert.ok(await work.evaluate(el => el.scrollHeight <= el.clientHeight), "the complete hint fits with enlarged text");
    await expect(next).toBeDisabled();
    await work.fill("Help new trainers lead workshops independently.");
    await expect(showingHint).toBeHidden();
    await expect(help).toBeVisible();
    await expect(work).toHaveAccessibleDescription(hint);
    await expect(next).toBeEnabled();
    await work.fill("");
    await expect(help).toBeHidden();
    await expect(showingHint).toBeVisible();
    await expect(next).toBeDisabled();
  } finally { await f.close(); }
});

test("objective type help supports hover and keyboard without selecting a different type", async () => {
  const f = await world(() => ({}));
  try {
    const choices = f.page.getByRole("group", { name: "What type of objective are you drafting?" });
    const unsure = choices.getByRole("radio", { name: "Not sure" });
    await unsure.check();
    for (const [name, description] of [
      ["Contribution", "Choose this for an outcome your work will deliver for the mission."],
      ["Personal development (optional)", "Choose a skill you want to build. How could you use it in your work to help your team, strengthen your organisation or advance its mission?"],
      ["Leadership assignment (optional)", "Choose this for a leadership development assignment your manager has asked you to take on."],
    ] as const) {
      const info = choices.getByRole("button", { name: "About " + name, exact: true });
      const help = choices.getByRole("tooltip");
      await unsure.focus();
      const before = await unsure.boundingBox();
      await info.hover();
      await expect(help).toHaveText(description);
      await help.hover();
      await expect(help).toBeVisible();
      assert.deepEqual(await unsure.boundingBox(), before);
      await unsure.hover();
      await expect(help).toBeHidden();
      await info.focus();
      await info.press("Shift+Tab");
      await f.page.keyboard.press("Tab");
      await expect(info).toHaveAccessibleDescription(description);
      await expect(help).toBeVisible();
      await info.press("Escape");
      await expect(help).toBeHidden();
      await expect(info).toBeFocused();
      await info.press("Shift+Tab");
      await f.page.keyboard.press("Tab");
      await expect(help).toBeVisible();
      await info.press("Tab");
      await expect(choices.getByText(description, { exact: true })).toBeHidden();
      await expect(unsure).toBeChecked();
    }
  } finally { await f.close(); }
});

test("member can continue editing their own wording when the coach keeps asking questions", async () => {
  const f = await world((_stage, context) => context.answers.length < 2
    ? { question: `What would help your training work? ${context.answers.length + 1}`, concern: "Connect this learning to your work.", ready: false, ...(context.answers.length ? { objective: "A draft that is not ready" } : {}) }
    : { objective: "Develop language skills to support Spanish-speaking trainers.", recommendedKind: "personal-development", initiativeIds: [] });
  try {
    const { page } = f;
    await expect(page.getByText("Current method: Guide with AI", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Switch to Write myself", exact: true })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Not sure", exact: true })).toBeVisible();
    await page.getByLabel("Your work", { exact: true }).fill("I train Spanish-speaking colleagues and want to learn Spanish.");
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    for (let i = 0; i < 1; i++) {
      await expect(page.getByRole("heading", { name: `What would help your training work? ${i + 1}`, exact: true })).toBeVisible();
      await expect(page.getByText("Connect this learning to your work.", { exact: true })).toBeVisible();
      await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
      await page.getByLabel("Your answer", { exact: true }).fill(`Practice ${i + 1} with the trainers I already support.`);
      await page.getByRole("button", { name: "Next", exact: true }).click();
    }
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("I train Spanish-speaking colleagues and want to learn Spanish.");
    await expect(page.getByText(/What would help your training work\? 2/)).toBeVisible();
    assert.deepEqual(f.calls.map(c => c.stage).filter(stage => stage !== "review"), ["clarify", "clarify", "objective"]);
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Objective", { exact: true }).fill("My edited objective");
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("My edited objective");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Return to draft", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("My edited objective");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByLabel("Your answer", { exact: true }).fill("I support the current workshop.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("My edited objective");
    await expect(page.getByRole("radio", { name: "Contribution", exact: true })).toBeChecked();
    await page.getByRole("radio", { name: "Personal development (optional)", exact: true }).check();
    await page.getByLabel("Other — none of these apply").check();
    await expect(page.getByText(/No SMART goals yet\. You can save/)).toBeVisible();
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    await page.reload();
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].kind, "personal-development");
    assert.deepEqual(saved.sections[0].goals, []);
  } finally { await f.close(); }
});

test("goal ideas preserve the selected action and date, and the final check needs no model call", async () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const f = await world((stage, context) => {
    if (stage === "clarify") return { objective: "Help trainers deliver accessible workshops.", recommendedKind: "normal", initiativeIds: [] };
    if (stage === "actions") return { actions: ["Try the workshop materials with captions"], suggestedDate: day(30) };
    if (stage === "goal" && !context.answers.length) return { question: "Which workshop will you use?", concern: "Choose a workshop within your control." };
    if (stage === "goal") return { goal: "By 15 March 2027, try the workshop materials with captions in my introductory session and note accessibility issues." };
    return { review: "The goal supports the objective. Check that the session date is feasible.", concern: "Confirm the session date before requesting review." };
  }, { start: day(-10), end: day(60), timezoneId: "UTC" });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Not sure", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I train colleagues and want to make my workshops accessible.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("button", { name: "Try the workshop materials with captions", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Try the workshop materials with captions", exact: true }).click();
    await page.getByLabel("Target date", { exact: true }).fill(day(61));
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("within this position focus period");
    assert.equal(f.calls.filter(c => c.stage === "goal").length, 0);
    await page.getByLabel("Target date", { exact: true }).fill(day(30));
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Choose a workshop within your control.", { exact: true })).toBeVisible();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Your answer", { exact: true }).fill("My introductory session; I will note any accessibility issues.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("SMART goal", { exact: true })).toContainText("introductory session");
    await page.getByRole("button", { name: "Add to objective", exact: true }).click();
    const callsBeforeFinalCheck = f.calls.length;
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Check objective", exact: true })).toBeVisible();
    assert.equal(f.calls.length, callsBeforeFinalCheck);
    assert.equal(f.calls.filter(c => c.stage === "goal").at(-1)?.context.action, "Try the workshop materials with captions");
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].objective, "Help trainers deliver accessible workshops.");
    assert.equal(saved.sections[0].goals.length, 1);
  } finally { await f.close(); }
});

test("the coach's target date rejects past days inside an active focus", async () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const today = day(0), yesterday = day(-1);
  const f = await world(stage => stage === "clarify"
    ? { objective: "Help trainers deliver workshops." }
    : stage === "actions" ? { actions: ["Review workshop materials"] }
    : { goal: "Review workshop materials." }, { start: day(-10), end: day(30), timezoneId: "UTC" });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I help trainers deliver workshops.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Review workshop materials", exact: true }).click();
    const target = page.getByLabel("Target date", { exact: true });
    await expect(target).toHaveAttribute("min", today);
    await target.fill(yesterday);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("today or later");
    assert.equal(f.calls.filter(call => call.stage === "goal").length, 0);
    await target.fill(today);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("SMART goal", { exact: true })).toBeVisible();
  } finally { await f.close(); }
});

test("the target-date minimum uses a future focus start", async () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const start = day(10), end = day(30);
  const f = await world(stage => stage === "clarify"
    ? { objective: "Help trainers deliver workshops." }
    : stage === "actions" ? { actions: ["Review workshop materials"] }
    : { goal: "Review workshop materials." }, { start, end, timezoneId: "UTC" });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I help trainers deliver workshops.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Review workshop materials", exact: true }).click();
    const target = page.getByLabel("Target date", { exact: true });
    await expect(target).toHaveAttribute("min", start);
    await target.fill(day(9));
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("within this position focus period");
    assert.equal(f.calls.filter(call => call.stage === "goal").length, 0);
    await target.fill(start);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("SMART goal", { exact: true })).toBeVisible();
  } finally { await f.close(); }
});

test("answering an existing objective question updates and saves the objective", async () => {
  const f = await world((stage, context) => {
    if (stage === "review") return { assessment: {
      purpose: { status: "met", note: "Testing is clear." },
      people: { status: "met", note: "Users benefit." },
      alignment: { status: "uncertain", note: "Connection is unclear." },
    } };
    return context.answers.length ? { objective: "Test the app so users have fewer bugs." } : { question: "What work do you do?" };
  });
  try {
    const { page } = f;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal((await f.request("member", "/api/focuses/" + f.focus.id, "PUT", {
      title: f.focus.title, start: f.focus.start, end: f.focus.end, version: f.focus.version,
      sections: [{ kind: "normal", objective: "stuff", goals: [], alignment: { other: true, initiatives: [] } }],
    })).status, 200);
    await page.reload();
    await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Your answer", { exact: true }).fill("I test the app so users have fewer bugs.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Test the app so users have fewer bugs.");
    assert.equal(f.calls.filter(c => c.stage === "objective").at(-1)?.context.answers.at(-1)?.answer, "I test the app so users have fewer bugs.");
    assert.equal(f.calls.filter(c => c.stage === "review").at(-1)?.context.objective, "Test the app so users have fewer bugs.");
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await page.reload();
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].objective, "Test the app so users have fewer bugs.");
  } finally { await f.close(); }
});

test("a clear existing objective stays quiet when the coach keeps its wording", async () => {
  const objective = "Learn accessibility auditing for my work.";
  const met = { status: "met" as const, note: "Clear." };
  const f = await world(() => ({ objective, assessment: { purpose: met, people: met, alignment: met } }));
  try {
    const { page } = f;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal((await f.request("member", "/api/focuses/" + f.focus.id, "PUT", {
      title: f.focus.title, start: f.focus.start, end: f.focus.end, version: f.focus.version,
      sections: [{ kind: "personal-development", objective, goals: [], alignment: { other: true, initiatives: [] } }],
    })).status, 200);
    await page.reload();
    await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue(objective);
    await expect(page.getByRole("region", { name: "AI coach feedback" })).toContainText("The main elements are in place");
    await expect(page.getByText(/could not improve/i)).toHaveCount(0);
  } finally { await f.close(); }
});

test("unchanged refinement explains the result and Back preserves the answer", async () => {
  const f = await world((stage, context) => {
    if (stage === "review") return { assessment: {
      purpose: { status: "needs_attention", note: "Describe your work." },
      people: { status: "needs_attention", note: "Who benefits?" },
      alignment: { status: "uncertain", note: "Connection is unclear." },
    } };
    return context.answers.length ? { objective: "stuff" } : { question: "What work do you do?" };
  });
  try {
    const { page } = f;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal((await f.request("member", "/api/focuses/" + f.focus.id, "PUT", {
      title: f.focus.title, start: f.focus.start, end: f.focus.end, version: f.focus.version,
      sections: [{ kind: "normal", objective: "stuff", goals: [], alignment: { other: true, initiatives: [] } }],
    })).status, 200);
    await page.reload();
    await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Your answer", { exact: true }).fill("I test the app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("stuff");
    await expect(page.getByText(/could not improve/i)).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("button", { name: "Improve objective", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("stuff");
    assert.equal(f.calls.filter(c => c.stage === "objective").at(-1)?.context.answers.at(-1)?.answer, "I test the app.");
  } finally { await f.close(); }
});

test("an existing objective leaves refinement when the coach cannot draft, and feedback can improve and save it", async () => {
  const f = await world((stage, context) => {
    if (stage === "review") return { assessment: {
      purpose: { status: "needs_attention", note: "Describe your work." },
      people: { status: "needs_attention", note: "Who benefits?" },
      alignment: { status: "uncertain", note: "Connection is unclear." },
    } };
    if (context.answers.length >= 2) return { objective: "Test the app for users to find functional bugs." };
    return { question: context.answers.length ? "What kind of testing?" : "What work do you do?", ready: false };
  });
  try {
    const { page } = f;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    const response = await f.request("member", "/api/focuses/" + f.focus.id, "PUT", {
      title: f.focus.title, start: f.focus.start, end: f.focus.end, version: f.focus.version,
      sections: [{ kind: "normal", objective: "stuff", goals: [], alignment: { other: true, initiatives: [] } }],
    });
    assert.equal(response.status, 200);
    await page.reload();
    await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Your answer", { exact: true }).fill("I test the app for users.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("stuff");
    await expect(page.getByRole("region", { name: "AI coach feedback" })).toContainText("What kind of testing?");
    await expect(page.getByText(/could not improve/i)).toBeVisible();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach").fill("Functional testing to find bugs.");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Test the app for users to find functional bugs.");
    assert.equal(f.calls.filter(c => c.stage === "review").at(-1)?.context.objective, "Test the app for users to find functional bugs.");
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await page.reload();
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].objective, "Test the app for users to find functional bugs.");
  } finally { await f.close(); }
});

test("switching methods during a refinement question preserves manual edits and the refinement stage", async () => {
  const f = await world(stage => stage === "objective" ? { question: "What outcome matters most?" } : { objective: "Unexpected replacement" });
  try {
    const { page } = f;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    const response = await f.request("member", "/api/focuses/" + f.focus.id, "PUT", {
      title: f.focus.title, start: f.focus.start, end: f.focus.end, version: f.focus.version,
      sections: [{ kind: "normal", objective: "Support trainers", goals: [], alignment: { other: true, initiatives: [] } }],
    });
    assert.equal(response.status, 200);
    await page.reload();
    await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await expect(page.getByLabel("What would you like to improve about this objective?")).toHaveCount(0);
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.getByLabel("Your answer", { exact: true })).toBeVisible();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Switch to Write myself", exact: true }).click();
    await page.getByLabel("Objective", { exact: true }).fill("Help trainers explain workshop exercises clearly");
    await page.getByRole("button", { name: "Switch to Guide with AI", exact: true }).click();
    await expect(page.getByText("The coach will use the Guide to suggest a clearer objective.")).toBeVisible();
    await expect(page.getByText("Help trainers explain workshop exercises clearly", { exact: true })).toBeVisible();
    assert.equal(f.calls.length, 1);
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.getByLabel("Your answer", { exact: true })).toBeVisible();
    assert.equal(f.calls.at(-1)?.stage, "objective");
    assert.equal(f.calls.at(-1)?.context.objective, "Help trainers explain workshop exercises clearly");
  } finally { await f.close(); }
});

test("member can return to an edited draft or ask for another suggestion from their original input", async () => {
  let count = 0;
  const f = await world(stage => stage === "review" ? { review: "No assessment." } : ({ objective: ++count === 1 ? "Help trainers deliver accessible workshops." : "Help trainers run accessible workshops.", initiativeIds: [] }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I help trainers make workshops accessible.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Help trainers deliver accessible workshops.");
    await expect(page.getByRole("button", { name: "Improve objective with AI", exact: true })).toHaveCount(0);
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Objective", { exact: true }).fill("My edited draft");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByLabel("Your work", { exact: true })).toHaveValue("I help trainers make workshops accessible.");
    await page.getByRole("button", { name: "Return to draft", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("My edited draft");
    assert.equal(f.calls.filter(c => c.stage === "clarify").length, 1);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Help trainers run accessible workshops.");
    assert.equal(f.calls.filter(c => c.stage === "clarify").length, 2);
    assert.equal(f.calls.filter(c => c.stage === "clarify").at(-1)?.context.work, "I help trainers make workshops accessible.");
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByLabel("Your work", { exact: true }).fill("I help new trainers make workshops accessible.");
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toBeVisible();
    assert.equal(f.calls.filter(c => c.stage === "clarify").length, 3);
    assert.equal(f.calls.filter(c => c.stage === "clarify").at(-1)?.context.work, "I help new trainers make workshops accessible.");
  } finally { await f.close(); }
});

test("a concern without a draft still lets the member edit their own words", async () => {
  const f = await world(() => ({ concern: "Describe how this learning supports your work." }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Personal development (optional)", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I want to learn Spanish.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("I want to learn Spanish.");
    await expect(page.getByText("Describe how this learning supports your work.", { exact: true })).toBeVisible();
  } finally { await f.close(); }
});

test("coach feedback is identifiable and distinct from the missing-goals warning", async () => {
  const f = await world(() => ({ objective: "Help trainers run accessible workshops.", concern: "Check how the workshop helps participants.", initiativeIds: [] }));
  try {
    const { page } = f;
    await page.evaluate("document.documentElement.setAttribute('data-theme', 'dark')");
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I help trainers make workshops accessible.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("region", { name: "AI coach feedback" })).toContainText("Check how the workshop helps participants.");
    await expect(page.getByRole("button", { name: "Improve objective with AI", exact: true })).toHaveCount(0);
    await expect(page.getByText(/No SMART goals yet/)).toBeVisible();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("region", { name: "AI coach feedback" })).toHaveCount(0);
    await page.getByRole("button", { name: "Return to draft", exact: true }).click();
    await expect(page.getByRole("region", { name: "AI coach feedback" })).toContainText("Check how the workshop helps participants.");
  } finally { await f.close(); }
});

test("objective feedback shows the coach's three checks and a clear ready state", async () => {
  const f = await world((_stage, context) => context.entry === "objective"
    ? { objective: "Create gospel videos for seekers to encounter Jesus.", assessment: { purpose: { status: "met", note: "The contribution is clear." }, people: { status: "met", note: "Seekers and the intended benefit are clear." }, alignment: { status: "met", note: "This supports the mission." } } }
    : { objective: "Create gospel videos.", assessment: { purpose: { status: "met", note: "The contribution is clear." }, people: { status: "needs_attention", note: "Who will the videos help?" }, alignment: { status: "uncertain", note: "The department mission is unavailable." } } });
  try {
    const direction = await (await f.request("lead", "/api/department/direction")).json();
    assert.equal((await f.request("lead", "/api/department/direction", "PUT", { ...direction, mission: "Help seekers encounter Jesus." })).status, 200);
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Create gospel videos.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const feedback = page.getByRole("region", { name: "AI coach feedback" });
    await expect(feedback).toContainText("Who will the videos help?");
    await expect(feedback).toContainText("The department mission is unavailable.");
    await expect(feedback).toContainText("Needs attention");
    await expect(feedback).toContainText("Not sure");
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("They help online seekers encounter Jesus.");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(feedback).toContainText("The main elements are in place");
    await expect(feedback.getByText("Met", { exact: true })).toHaveCount(3);
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true }).check();
    await expect(feedback).toContainText("changed since the coach checked it");
    await page.getByRole("button", { name: "Check this objective", exact: true }).click();
    await expect(feedback).toContainText("Connection to your work");
    assert.equal(f.calls.at(-1)?.context.kind, "leadership");
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Objective", { exact: true }).fill("A substantially different objective");
    await expect(feedback).not.toContainText("The main elements are in place");
    await expect(feedback).toContainText("changed since the coach checked it");
    await page.getByRole("button", { name: "Check this objective", exact: true }).click();
    await expect(feedback).toContainText("The main elements are in place");
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("A substantially different objective");
    assert.equal(f.calls.at(-1)?.stage, "review");
  } finally { await f.close(); }
});

test("member can give the coach a missing detail and revise the current objective", async () => {
  const f = await world((stage, context) => stage === "clarify"
    ? { objective: "Build a video application.", concern: "Who will use the application?", initiativeIds: [] }
    : { objective: `Build a video application for ${context.answers.at(-1)?.answer}.`, initiativeIds: [] });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I want to build a video app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a video application.");
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Objective", { exact: true }).fill("Build a gospel video application.");
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a gospel video application.");
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("online seekers");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a video application for online seekers.");
    assert.equal(f.calls.filter(c => c.stage === "objective").at(-1)?.stage, "objective");
    assert.equal(f.calls.filter(c => c.stage === "objective").at(-1)?.context.objective, "Build a gospel video application.");
    assert.deepEqual(f.calls.filter(c => c.stage === "objective").at(-1)?.context.answers.at(-1), { question: "Who will use the application?", answer: "online seekers" });
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByLabel("Your work", { exact: true })).toHaveValue("I want to build a video app.");
    await page.getByRole("button", { name: "Return to draft", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a video application for online seekers.");
  } finally { await f.close(); }
});

test("unsent coach details cannot be silently discarded by Next, Save or changing methods", async () => {
  const f = await world((stage, context) => stage === "clarify"
    ? { objective: "Build a video application.", concern: "Who will use it?" }
    : { objective: `Build a video application for ${context.answers.at(-1)?.answer}.` });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Build a video app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("online seekers");
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save objective", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Switch to Write myself", exact: true }).click();
    await expect(page.getByLabel("Details for the coach", { exact: true })).toHaveValue("online seekers");
    await expect(page.getByText("Update objective or clear these details before continuing or saving.")).toBeVisible();
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a video application for online seekers.");
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].objective, "Build a video application for online seekers.");
  } finally { await f.close(); }
});

test("editing the draft keeps pending checklist details visible and clearable", async () => {
  const assessment = { purpose: { status: "met", note: "Clear." }, people: { status: "needs_attention", note: "Who benefits?" }, alignment: { status: "met", note: "Clear." } } as const;
  const f = await world(() => ({ objective: "Build an application.", assessment }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Build an application.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("Online seekers");
    await page.getByLabel("Objective", { exact: true }).fill("Build a video application.");
    await expect(page.getByLabel("Details for the coach", { exact: true })).toHaveValue("Online seekers");
    const update=page.getByRole('button',{name:'Update objective',exact:true});
    const clear=page.getByRole('button',{name:'Clear details',exact:true});
    await expect(update).toHaveClass(/primary/);
    const a=await update.boundingBox(),b=await clear.boundingBox();assert.ok(a&&b&&b.x>=a.x+a.width+8);

    await page.getByRole("button", { name: "Clear details", exact: true }).click();
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeEnabled();
  } finally { await f.close(); }
});

test("an unchanged feedback revision keeps details until the member clears or retries", async () => {
  const f = await world(stage => stage === "clarify"
    ? { objective: "Build a video application.", concern: "Who will use it?" }
    : { objective: "Build a video application.", concern: "More detail is needed." });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Build a video app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("online seekers");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("could not update");
    await expect(page.getByLabel("Details for the coach", { exact: true })).toHaveValue("online seekers");
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Clear details", exact: true }).click();
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeEnabled();
  } finally { await f.close(); }
});

test("a failed feedback revision keeps the member's draft and details", async () => {
  let revisions = 0;
  const f = await world(stage => {
    if (stage === "clarify") return { objective: "Build a video application.", concern: "Who will use the application?" };
    if (stage === "review") return { review: "No assessment." };
    if (++revisions === 1) throw Error("unavailable");
    return { objective: "Build a video application for online seekers." };
  });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Build a video app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("online seekers");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a video application.");
    await expect(page.getByLabel("Details for the coach", { exact: true })).toHaveValue("online seekers");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a video application for online seekers.");
  } finally { await f.close(); }
});

test("a follow-up question after feedback appears as feedback beside the unchanged draft", async () => {
  const f = await world(stage => stage === "clarify"
    ? { objective: "Build a video application.", concern: "Who will use it?" }
    : stage === "review" ? { review: "No checks." }
    : { question: "How will they find the videos?" });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Build a video app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("online seekers");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByRole("region", { name: "AI coach feedback" })).toContainText("How will they find the videos?");
    await expect(page.getByLabel("Your answer", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a video application.");
    await expect(page.getByLabel("Details for the coach", { exact: true })).toHaveValue("online seekers");
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
  } finally { await f.close(); }
});

test("retry from a follow-up uses the saved answer and makes a fresh suggestion", async () => {
  let drafts = 0;
  const f = await world((stage, context) => stage === "review" ? { review: "No assessment." } : context.answers.length
    ? { objective: ++drafts === 1 ? "Help trainers deliver accessible workshops." : "Help trainers run accessible workshops." }
    : { ready: false, question: "Who benefits?" });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I improve workshops.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Your answer", { exact: true }).fill("Volunteer trainers");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Help trainers deliver accessible workshops.");
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByLabel("Your answer", { exact: true })).toHaveValue("Volunteer trainers");
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Help trainers run accessible workshops.");
    assert.equal(f.calls.filter(c => c.stage === "clarify").length, 3);
    assert.equal(f.calls.filter(c => c.stage === "clarify").at(-1)?.context.answers[0]?.answer, "Volunteer trainers");
  } finally { await f.close(); }
});

test("a failed retry keeps the edited draft available", async () => {
  let calls = 0;
  const f = await world(stage => { if (stage === "review") return { review: "No assessment." }; if (++calls === 2) throw Error("unavailable"); return { objective: "Help trainers deliver accessible workshops." }; });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I help trainers make workshops accessible.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Help trainers deliver accessible workshops.");
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Objective", { exact: true }).fill("My edited objective");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.getByRole("button", { name: "Return to draft", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("My edited objective");
    assert.equal(f.calls.filter(c => c.stage === "clarify").length, 2);
  } finally { await f.close(); }
});

test("a missing assessment is not approval and can be checked without rewriting a development objective", async () => {
  let checks = 0;
  // The automatic check and its retry both fail; the member checks manually.
  const f = await world(stage => stage === "review" ? (++checks <= 2 ? (() => { throw Error("unavailable"); })() : { assessment: {
    purpose: { status: "met", note: "The learning is clear." },
    people: { status: "met", note: "The trainers benefit." },
    alignment: { status: "met", note: "This supports the member's work." },
  } }) : { objective: "Learn Spanish to support the trainers I work with." });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Personal development (optional)", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Learn Spanish to support my trainers.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const feedback = page.getByRole("region", { name: "AI coach feedback" });
    await expect(feedback).toContainText("did not provide an assessment");
    await expect(feedback).not.toContainText("The main elements are in place");
    await expect(feedback.getByRole("button", { name: "Help me address this", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Check this objective", exact: true }).click();
    await expect(feedback).toContainText("Connection to your work");
    await expect(feedback).toContainText("The main elements are in place");
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Learn Spanish to support the trainers I work with.");
  } finally { await f.close(); }
});

test("a draft receives automatic checks after an audience follow-up without another click", async () => {
  const f = await world((stage, context) => {
    if (stage === "review") return { assessment: {
      purpose: { status: "met", note: "A video app is the contribution." },
      people: { status: "met", note: "Online seekers are the audience." },
      alignment: { status: "met", note: "Supports the mission." },
    } };
    if (!context.answers.length) return { ready: false, question: "Who is the audience?" };
    return { objective: "Build a gospel video app for online seekers." };
  });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Build a gospel video app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Your answer", { exact: true })).toBeVisible();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Your answer", { exact: true }).fill("Online seekers");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a gospel video app for online seekers.");
    const feedback = page.getByRole("region", { name: "AI coach feedback" });
    await expect(feedback).toContainText("Online seekers are the audience.");
    await expect(feedback).toContainText("Your career lead has not configured a mission yet.");
    await expect(feedback).not.toContainText("did not provide an assessment");
    assert.deepEqual(f.calls.map(call => call.stage), ["clarify", "clarify", "review"]);
  } finally { await f.close(); }
});

test("feedback without new wording updates the checks for the wording on screen", async () => {
  const checks = (note: string) => ({
    purpose: { status: "met" as const, note: "The app is the contribution." },
    people: { status: "needs_attention" as const, note },
    alignment: { status: "met" as const, note: "Supports the mission." },
  });
  let reviews = 0;
  const f = await world((stage) => stage === "objective"
    ? { concern: "Name the group the videos are for." }
    : stage === "review" ? { assessment: checks(++reviews === 1 ? "Still no audience in the wording." : "unexpected") }
    : { objective: "Build a gospel video app.", assessment: checks("Who will watch the videos?") });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("Build a gospel video app.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const feedback = page.getByRole("region", { name: "AI coach feedback" });
    await expect(feedback).toContainText("Who will watch the videos?");
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("not sure yet");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(feedback).toContainText("Still no audience in the wording.");
    await expect(feedback).toContainText("Name the group the videos are for.");
    await expect(feedback).not.toContainText("changed since the coach checked it");
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Build a gospel video app.");
  } finally { await f.close(); }
});

test("Not sure selects and saves the coach's recommended type without a redundant switch", async () => {
  const assessment = { purpose: { status: "met", note: "Clear." }, people: { status: "met", note: "Clear." }, alignment: { status: "met", note: "Clear." } } as const;
  const f = await world(() => ({ objective: "Grow my Playwright testing skills.", recommendedKind: "personal-development", assessment }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Not sure", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I want to learn Playwright.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("radio", { name: "Personal development (optional)", exact: true })).toBeChecked();
    await expect(page.getByRole("button", { name: "Switch to Personal development (optional)", exact: true })).toHaveCount(0);
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    await page.reload();
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].kind, "personal-development");
  } finally { await f.close(); }
});

test("a recommended type keeps the draft available when returning from Back", async () => {
  const f = await world(() => ({ objective: "Grow my testing skills.", recommendedKind: "personal-development" }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Not sure", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I want to grow my testing skills.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Grow my testing skills.");
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await page.getByLabel("Objective", { exact: true }).fill("My edited draft.");
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("My edited draft.");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("button", { name: "Return to draft", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Return to draft", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("My edited draft.");
    await page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true }).check();
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].kind, "leadership");
  } finally { await f.close(); }
});

test("a later recommendation selects the type when Not sure is still unresolved", async () => {
  const f = await world(stage => stage === "clarify"
    ? { objective: "Grow my testing skills.", concern: "How will you learn?" }
    : { objective: "Grow my testing skills through practice.", recommendedKind: "personal-development" });
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Not sure", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I want to grow my testing skills.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Help me address this", exact: true }).click();
    await page.getByLabel("Details for the coach", { exact: true }).fill("Through practice");
    await page.getByRole("button", { name: "Update objective", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toHaveValue("Grow my testing skills through practice.");
    await expect(page.getByRole("radio", { name: "Personal development (optional)", exact: true })).toBeChecked();
  } finally { await f.close(); }
});

test("Not sure without a recommendation requires the member to choose a type", async () => {
  const f = await world(() => ({ objective: "Grow my testing skills." }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Not sure", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I want to grow my testing skills.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Contribution", exact: true })).not.toBeChecked();
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Choose an objective type");
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Choose an objective type");
    assert.deepEqual((await (await f.request("member", "/api/focuses/" + f.focus.id)).json()).sections, []);
    await page.getByRole("radio", { name: "Leadership assignment (optional)", exact: true }).check();
    await page.getByRole("button", { name: "Save objective", exact: true }).click();
    await expect(page.getByRole("region", { name: "Add objective", exact: true })).toHaveCount(0);
    const saved = await (await f.request("member", "/api/focuses/" + f.focus.id)).json();
    assert.equal(saved.sections[0].kind, "leadership");
  } finally { await f.close(); }
});

test("with Not sure chosen, the alignment check is labelled for the type the coach recommended", async () => {
  const assessment = { purpose: { status: "met", note: "The contribution is clear." }, people: { status: "met", note: "Two new engineers benefit." }, alignment: { status: "met", note: "Mentoring supports the team's work." } } as const;
  const f = await world(() => ({ objective: "Mentor two new engineers weekly so they can ship work on their own.", recommendedKind: "leadership", initiativeIds: [], assessment }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Not sure", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("My manager asked me to mentor the two new engineers weekly.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const feedback = page.getByRole("region", { name: "AI coach feedback" });
    await expect(feedback).toContainText("Connection to your work");
    await expect(feedback).not.toContainText("Connection to the mission");
    assert.equal(f.calls.at(-1)?.context.kind, undefined);
  } finally { await f.close(); }
});

test("coach questions and options display objective type names members recognize", async () => {
  const f = await world(() => ({
    question: "Kind is currently normal. Which objective type fits your work?",
    options: ["normal", "personal-development", "leadership"],
  }));
  try {
    const { page } = f;
    await page.getByRole("radio", { name: "Contribution", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I want to learn Playwright to automate regression testing.");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Objective type is currently Contribution. Which objective type fits your work?", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Contribution", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Personal development (optional)", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Leadership assignment (optional)", exact: true })).toBeVisible();
    assert.equal(f.calls[0]?.context.kind, "normal");
  } finally { await f.close(); }
});

test('personal development feedback labels the members growth rather than a team contribution',async()=>{
 const assessment={purpose:{status:'met',note:'Clear growth.'},people:{status:'met',note:'The member benefits.'},alignment:{status:'met',note:'Testing is part of their work.'}} as const;
 const f=await world(()=>({objective:'Improve my Playwright test automation skills.',recommendedKind:'personal-development',assessment}));
 try{
  await f.page.getByRole('radio',{name:'Personal development (optional)',exact:true}).check();
  await f.page.getByLabel('Your work',{exact:true}).fill('I want to get better at test automation with Playwright.');
  await f.page.getByRole('button',{name:'Next',exact:true}).click();
  await expect(f.page.getByText('Your growth',{exact:true})).toBeVisible();
  await expect(f.page.getByText('Your contribution',{exact:true})).toHaveCount(0);
  await expect(f.page.getByText('Your growth and benefit',{exact:true})).toBeVisible();
 }finally{await f.close()}
});

const currentStep = (page: import("@playwright/test").Page) => page.getByRole("navigation", { name: "Objective stages", exact: true }).locator('[aria-current="step"]');

test("a coach question keeps the progress step it was asked on", async () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const f = await world((stage, context) => {
    if (stage === "objective") return { objective: "Help trainers deliver accessible workshops.", recommendedKind: "normal", initiativeIds: [] };
    if (stage === "clarify") return context.answers.length
      ? { objective: "Help trainers deliver accessible workshops.", recommendedKind: "normal", initiativeIds: [] }
      : { question: "Who attends your workshops?", options: ["Colleagues", "Partners"] };
    if (stage === "actions") return context.answer
      ? { actions: ["Try the workshop materials with captions"], suggestedDate: day(30) }
      : { question: "Which feature is the most useful result to build first?", options: ["Captions", "Transcripts"] };
    if (stage === "goal") return context.answer
      ? { goal: "By 15 March 2027, try the workshop materials with captions in my session." }
      : { question: "Which workshop will you use?" };
    return { review: "Looks fine." };
  }, { start: day(-10), end: day(60), timezoneId: "UTC" });
  try {
    const { page } = f;
    const next = async () => {
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    };
    await page.getByRole("radio", { name: "Not sure", exact: true }).check();
    await page.getByLabel("Your work", { exact: true }).fill("I train colleagues and want to make my workshops accessible.");
    await expect(currentStep(page)).toContainText("Your work");
    await next();
    // A question about the member's work stays on Your work.
    await expect(page.getByRole("heading", { name: "Who attends your workshops?", exact: true })).toBeVisible();
    await expect(currentStep(page)).toContainText("Your work");
    await page.getByLabel("Your answer", { exact: true }).fill("Colleagues");
    await next();
    await expect(currentStep(page)).toContainText("Objective");
    await page.getByLabel("Other — none of these apply").check();
    await next();
    // The goal ideas question is asked on SMART goals.
    await expect(page.getByRole("heading", { name: "Which feature is the most useful result to build first?", exact: true })).toBeVisible();
    await expect(currentStep(page)).toHaveText(/SMART goals/);
    await page.getByRole("button", { name: "Captions", exact: true }).click();
    await next();
    await expect(page.getByRole("button", { name: "Try the workshop materials with captions", exact: true })).toBeVisible();
    await expect(currentStep(page)).toHaveText(/SMART goals/);
    await page.getByRole("button", { name: "Try the workshop materials with captions", exact: true }).click();
    await next();
    await expect(page.getByRole("heading", { name: "Which workshop will you use?", exact: true })).toBeVisible();
    await expect(currentStep(page)).toHaveText(/SMART goals/);
    await page.getByLabel("Your answer", { exact: true }).fill("My introductory session");
    await next();
    await expect(page.getByLabel("SMART goal", { exact: true })).toBeVisible();
    await expect(currentStep(page)).toHaveText(/SMART goals/);
  } finally { await f.close(); }
});

test("a coach question about an existing draft keeps Objective highlighted", async () => {
  const f = await world((stage, context) => {
    if (stage === "review") return { assessment: {
      purpose: { status: "met", note: "Testing is clear." },
      people: { status: "met", note: "Users benefit." },
      alignment: { status: "uncertain", note: "Connection is unclear." },
    } };
    return context.answers.length ? { objective: "Test the app so users have fewer bugs." } : { question: "What work do you do?" };
  });
  try {
    const { page } = f;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal((await f.request("member", "/api/focuses/" + f.focus.id, "PUT", {
      title: f.focus.title, start: f.focus.start, end: f.focus.end, version: f.focus.version,
      sections: [{ kind: "normal", objective: "stuff", goals: [], alignment: { other: true, initiatives: [] } }],
    })).status, 200);
    await page.reload();
    await page.getByRole("button", { name: "Guide with AI", exact: true }).click();
    await page.getByRole("button", { name: "Improve objective", exact: true }).click();
    await expect(page.locator(".cp-coach-wait")).not.toBeVisible();
    await expect(page.getByRole("heading", { name: "What work do you do?", exact: true })).toBeVisible();
    await expect(currentStep(page)).toHaveText(/Objective/);
    await expect(currentStep(page)).not.toHaveText(/Your work/);
  } finally { await f.close(); }
});

