import assert from "node:assert/strict";
import { runCoachingJourney } from "./acceptance-coaching.mjs";
import { chromium as defaultChromium, expect } from "@playwright/test";

export const ACCEPTANCE_CHECKS = Object.freeze([
  "authenticated-identities",
  "department-direction",
  "mission-image",
  "focus-authoring-persistence",
  "authorization-isolation",
  "stale-and-forged-writes",
  "review-requests-and-notes",
  "lead-confirmation-lock",
  "coaching-disabled-manual",
  "account-and-guide",
  "browser-errors",
  "session-revocation",
]);

export const ENABLED_ACCEPTANCE_CHECKS = Object.freeze(
  ACCEPTANCE_CHECKS.map((check) =>
    check === "coaching-disabled-manual" ? "coaching-enabled-journey" : check,
  ),
);

// The caller provisions disposable synthetic identities and removes their data.
// This journey uses ordinary sessions and public browser/HTTP interfaces only.
export async function runAcceptanceBrowser(
  { origin, sessions, runId },
  { chromium = defaultChromium } = {},
) {
  const checks = [],
    contexts = new Map(),
    identities = {};
  let browser,
    checkpoint = "configuration",
    failure,
    cookieName,
    browserError = false;
  const timeout = 10000;
  const read = (context, path, options = {}) =>
    context.request.get(origin + path, { timeout, ...options });
  const write = (context, method, path, data, headers = {}) =>
    context.request[method](origin + path, {
      timeout,
      headers: { Origin: origin, ...headers },
      data,
    });
  async function json(response, status = 200) {
    assert.equal(response.status(), status);
    return response.json();
  }
  async function saveDialog(page) {
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  function draft(focus) {
    return {
      title: focus.title,
      start: focus.start,
      end: focus.end,
      sections: focus.sections.map((section) => ({
        ...section,
        ...(section.alignment
          ? {
              alignment: {
                other: section.alignment.other,
                initiatives: section.alignment.initiatives.map(({ id }) => ({
                  id,
                })),
              },
            }
          : {}),
      })),
      version: focus.version,
    };
  }
  try {
    const target = new URL(origin);
    assert.equal(target.origin, origin);
    assert.ok(
      target.protocol === "https:" ||
        (target.protocol === "http:" &&
          ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)),
    );
    assert.match(runId, /^[a-zA-Z0-9_-]{1,80}$/);
    const actors = ["member", "peer", "lead", "outsider"];
    assert.ok(
      actors.every(
        (actor) =>
          typeof sessions?.[actor] === "string" && sessions[actor].length > 0,
      ),
    );
    cookieName =
      target.protocol === "https:"
        ? "__Host-lantern-session"
        : "lantern-session";
    checkpoint = "authenticated-identities";
    browser = await chromium.launch();
    for (const actor of actors) {
      const context = await browser.newContext();
      contexts.set(actor, context);
      context.setDefaultTimeout(timeout);
      context.setDefaultNavigationTimeout(15000);
      context.on("page", (page) =>
        page.on("pageerror", () => {
          browserError = true;
        }),
      );
      await context.addCookies([
        {
          name: cookieName,
          value: sessions[actor],
          url: origin,
          httpOnly: true,
          secure: target.protocol === "https:",
          sameSite: "Lax",
        },
      ]);
      const session = await json(await read(context, "/api/session"));
      assert.ok(session.user && session.department && !session.localAccess);
      assert.equal(
        session.department.role,
        actor === "lead" ? "career-lead" : "member",
      );
      identities[actor] = session;
    }
    assert.equal(
      new Set(Object.values(identities).map((session) => session.user.id)).size,
      4,
    );
    assert.equal(
      identities.member.department.id,
      identities.peer.department.id,
    );
    assert.equal(
      identities.member.department.id,
      identities.lead.department.id,
    );
    assert.notEqual(
      identities.member.department.id,
      identities.outsider.department.id,
    );
    checks.push(checkpoint);
    const member = contexts.get("member"),
      lead = contexts.get("lead");
    const memberPage = await member.newPage(),
      leadPage = await lead.newPage();

    checkpoint = "department-direction";
    const mission = `Synthetic release mission ${runId}`,
      initiative = `Release initiative ${runId}`;
    await leadPage.goto(origin + "/?page=department");
    await leadPage
      .getByRole("button", { name: "Mission & initiatives", exact: true })
      .click();
    await leadPage
      .getByLabel("Organizational mission", { exact: true })
      .fill(mission);
    await leadPage
      .getByRole("button", { name: "Add initiative", exact: true })
      .click();
    await leadPage.getByLabel("Initiative name").fill(initiative);
    await leadPage
      .getByRole("dialog")
      .getByRole("button", { name: "Add initiative", exact: true })
      .click();
    await leadPage
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(leadPage.getByRole("status")).toContainText(
      "Team direction saved",
    );
    await leadPage.reload();
    await expect(
      leadPage.getByLabel("Organizational mission", { exact: true }),
    ).toHaveValue(mission);
    await expect(
      leadPage.getByRole("cell", { name: initiative, exact: true }),
    ).toBeVisible();
    await memberPage.goto(origin);
    await expect(
      memberPage.getByRole("region", { name: "Our mission" }),
    ).toContainText(mission);
    checks.push(checkpoint);

    checkpoint = "mission-image";
    await leadPage
      .getByRole("region", { name: "Our mission" })
      .getByRole("button", { name: "Change image", exact: true })
      .click();
    const imageDialog = leadPage.getByRole("dialog", {
      name: "Banner image",
      exact: true,
    });
    // Fixed 2x2 PNG: exercise browser conversion and deployed Sharp persistence
    // without writing an asset, screenshot or trace to the runner filesystem.
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWNgqJsKQhAKABvOBE0blUQxAAAAAElFTkSuQmCC",
      "base64",
    );
    await imageDialog.getByLabel("Choose image").setInputFiles({
      name: "synthetic-release.png",
      mimeType: "image/png",
      buffer: png,
    });
    await expect(
      imageDialog.getByRole("button", { name: "Use image", exact: true }),
    ).toBeEnabled();
    await imageDialog
      .getByRole("button", { name: "Use image", exact: true })
      .click();
    await leadPage
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(leadPage.getByRole("status")).toContainText(
      "Team direction saved",
    );
    await leadPage.reload();
    await memberPage.reload();
    for (const page of [leadPage, memberPage]) {
      const image = page
        .getByRole("region", { name: "Our mission" })
        .locator("img");
      await expect(image).toHaveAttribute("src", /^data:image\/webp;base64,/);
      await expect
        .poll(() =>
          image.evaluate((element) => ({
            loaded: element.complete,
            width: element.naturalWidth,
            height: element.naturalHeight,
          })),
        )
        .toEqual({ loaded: true, width: 2, height: 2 });
    }
    checks.push(checkpoint);

    checkpoint = "focus-authoring-persistence";
    const initialTitle = `Release draft ${runId}`,
      title = `Release agreement ${runId}`;
    const objective =
      "Help the synthetic team prepare useful position focuses.";
    const goal = "Publish two synthetic examples by December.";
    const targetDates = identities.member.features?.includes("smart-goal-target-date");
    const periodEnd = `${new Date().getUTCFullYear() + 1}-12-31`;
    await memberPage
      .getByRole("button", { name: "New position focus", exact: true })
      .click();
    if (identities.member.features?.includes("focus-draft-defaults")) {
      await memberPage.getByRole("button", { name: "Edit title & dates", exact: true }).click();
    }
    await memberPage.getByLabel("Document title").fill(initialTitle);
    await memberPage.getByLabel("Period starts").fill("2026-01-01");
    await memberPage.getByLabel("Period ends").fill(periodEnd);
    await saveDialog(memberPage);
    await expect(
      memberPage.getByRole("heading", { name: initialTitle, exact: true }),
    ).toBeVisible();
    const focusId = new URL(memberPage.url()).searchParams.get("focus");
    assert.ok(focusId);
    const path = "/api/focuses/" + focusId;
    const original = await json(await read(member, path));
    await memberPage
      .getByRole("button", { name: "Edit title & dates", exact: true })
      .click();
    await memberPage.getByLabel("Document title").fill(title);
    await saveDialog(memberPage);
    await memberPage
      .getByRole("button", { name: "Add objective", exact: true })
      .click();
    if (identities.member.coachAvailable)
      await memberPage
        .getByRole("button", { name: "Write myself", exact: true })
        .click();
    await memberPage
      .getByLabel("Objective", { exact: true })
      .fill("Prepare synthetic examples.");
    await memberPage
      .getByRole("checkbox", { name: initiative, exact: true })
      .check();
    await memberPage
      .getByRole("button", { name: "Save objective", exact: true })
      .click();
    await expect(
      memberPage.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await memberPage
      .getByRole("button", { name: "Edit objective", exact: true })
      .click();
    // Editing reloads initiative choices; wait for the retained selection before saving.
    await expect(
      memberPage.getByRole("checkbox", { name: initiative, exact: true }),
    ).toBeChecked();
    await memberPage.getByLabel("Objective", { exact: true }).fill(objective);
    await memberPage
      .getByRole("button", { name: "Save objective", exact: true })
      .click();
    await expect(
      memberPage.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await memberPage
      .getByRole("button", { name: "+ Add SMART goal", exact: true })
      .click();
    await memberPage
      .getByLabel("SMART goal", { exact: true })
      .fill("Publish one synthetic example by June.");
    const dateField = memberPage.getByRole("dialog").getByLabel("Target date", { exact: true });
    if (targetDates) {
      await expect(dateField).toHaveValue("");
      await dateField.fill(periodEnd);
    } else {
      await expect(dateField).toHaveCount(0);
    }
    await saveDialog(memberPage);
    await memberPage.getByRole("button", { name: "Edit", exact: true }).click();
    if (targetDates) await expect(dateField).toHaveValue(periodEnd);
    await memberPage.getByLabel("SMART goal", { exact: true }).fill(goal);
    await saveDialog(memberPage);
    await memberPage.reload();
    await expect(
      memberPage.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    for (const text of [objective, goal, initiative])
      await expect(memberPage.getByText(text, { exact: true })).toBeVisible();
    const saved = await json(await read(member, path));
    assert.equal(saved.title, title);
    assert.deepEqual(
      saved.sections.map((section) => ({
        objective: section.objective,
        goals: section.goals,
      })),
      [{ objective, goals: [goal] }],
    );
    if (targetDates) {
      assert.deepEqual(saved.sections[0].goalTargetDates, [{ goal: 0, targetDate: periodEnd }]);
      await expect(memberPage.getByText(`Target date · 31 December ${periodEnd.slice(0, 4)}`, { exact: true })).toBeVisible();
    } else {
      assert.equal(saved.sections[0].goalTargetDates, undefined);
    }
    assert.equal(saved.sections[0].alignment.initiatives[0].name, initiative);
    checks.push(checkpoint);

    checkpoint = "authorization-isolation";
    for (const actor of ["peer", "outsider", "lead"]) {
      const context = contexts.get(actor);
      assert.equal((await read(context, path)).status(), 404);
      assert.equal(
        (await write(context, "put", path, draft(saved))).status(),
        404,
      );
    }
    assert.equal((await read(member, "/api/department")).status(), 403);
    const scopedPath = `/api/department/members/${identities.member.user.id}/focuses/${focusId}`;
    assert.equal((await read(lead, scopedPath)).status(), 200);
    assert.equal(
      (
        await write(member, "post", scopedPath + "/confirm", {
          version: saved.version,
        })
      ).status(),
      403,
    );
    const outsider = contexts.get("outsider");
    const outside = await json(
      await write(outsider, "post", "/api/focuses", {
        title: `Outside department ${runId}`,
        start: "2026-01-01",
        end: periodEnd,
        sections: [],
      }),
      201,
    );
    const outsidePath = `/api/department/members/${identities.outsider.user.id}/focuses/${outside.id}`;
    assert.equal((await read(lead, outsidePath)).status(), 404);
    assert.equal(
      (
        await write(lead, "post", outsidePath + "/confirm", {
          version: outside.version,
        })
      ).status(),
      404,
    );
    checks.push(checkpoint);

    checkpoint = "stale-and-forged-writes";
    assert.equal(
      (
        await write(member, "put", path, {
          ...draft(saved),
          version: original.version,
        })
      ).status(),
      409,
    );
    assert.equal(
      (
        await write(member, "put", path, {
          ...draft(saved),
          userId: identities.peer.user.id,
        })
      ).status(),
      400,
    );
    assert.equal(
      (
        await write(member, "put", path, draft(saved), {
          Origin: "https://invalid.example.test",
        })
      ).status(),
      403,
    );
    assert.deepEqual(await json(await read(member, path)), saved);
    checks.push(checkpoint);

    checkpoint = "review-requests-and-notes";
    assert.equal(
      (await write(lead, "post", scopedPath + "/confirm", { version: saved.version })).status(),
      409,
    );
    assert.deepEqual(await json(await read(member, path)), saved);
    await memberPage.goto(origin + "/?focus=" + focusId);
    await memberPage
      .getByRole("button", { name: "Review & discussion", exact: true })
      .click();
    await memberPage
      .getByLabel("Note to career lead · optional")
      .fill("Synthetic request note");
    await memberPage
      .getByRole("button", { name: "Send request", exact: true })
      .click();
    await expect(
      memberPage.getByText("Synthetic request note", { exact: true }),
    ).toBeVisible();
    await leadPage.goto(origin + "/?page=reviews");
    await leadPage
      .getByRole("button", { name: "Review focus", exact: true })
      .click();
    await leadPage
      .getByRole("button", { name: "+ Add note", exact: true })
      .click();
    await leadPage
      .getByLabel("Add a note", { exact: true })
      .fill("Synthetic lead reply");
    await leadPage
      .getByRole("button", { name: "Add note", exact: true })
      .click();
    await expect(
      leadPage.getByRole("article").getByText("Synthetic lead reply", { exact: true }),
    ).toBeVisible();
    const reviewPath = "/api/coach/focuses/" + focusId;
    const review = await json(await read(member, reviewPath));
    assert.equal(review.requests[0].document.version, saved.version);
    assert.equal(review.notes.length, 2);
    assert.equal((await read(contexts.get("peer"), reviewPath)).status(), 404);
    assert.equal(
      (await read(contexts.get("outsider"), reviewPath)).status(),
      404,
    );
    await memberPage.goto(origin + "/?focus=" + focusId);
    await memberPage
      .getByRole("button", { name: "Review & discussion", exact: true })
      .click();
    await memberPage
      .getByRole("button", { name: "Review discussion", exact: true })
      .click();
    await expect(
      memberPage.getByText("Synthetic lead reply", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        async () => (await json(await read(member, reviewPath))).readIds.length,
      )
      .toBe(2);
    await memberPage.goto(origin + "/?focus=" + focusId);
    checks.push(checkpoint);

    checkpoint = "lead-confirmation-lock";
    await leadPage.goto(
      `${origin}/?page=department&member=${identities.member.user.id}&memberFocus=${focusId}`,
    );
    await expect(
      leadPage.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(leadPage.getByText(goal, { exact: true })).toBeVisible();
    await leadPage
      .getByRole("button", { name: "Confirm and lock", exact: true })
      .click();
    await leadPage
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm and lock", exact: true })
      .click();
    await expect(leadPage.getByRole("dialog")).toBeHidden();
    await memberPage.reload();
    await leadPage.reload();
    for (const page of [memberPage, leadPage]) {
      await expect(page.getByText(/Confirmed by /)).toBeVisible();
      await expect(page.getByText(goal, { exact: true })).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: /Edit|Remove|Add SMART|Add objective|Confirm and lock/,
        }),
      ).toHaveCount(0);
    }
    const confirmed = await json(await read(member, path));
    assert.equal(confirmed.status, "confirmed");
    assert.equal(confirmed.confirmedBy.id, identities.lead.user.id);
    assert.equal(
      (await write(member, "put", path, draft(confirmed))).status(),
      409,
    );
    const own = await json(await write(lead, "post", "/api/focuses", {
      title: `Lead self-review ${runId}`,
      ...(identities.lead.features?.includes("smart-goal-target-date") && {goalDateChanges:[{section:0,goal:0,targetDate:null}]}),
      start: "2026-01-01", end: periodEnd,
      sections: [{ kind: "normal", objective: "Support team development", goals: ["Discuss development with every team member by March."] }],
    }), 201);
    const ownPath = `/api/focuses/${own.id}`;
    const ownConfirmPath = `/api/department/members/${identities.lead.user.id}/focuses/${own.id}/confirm`;
    assert.equal((await write(lead, "post", ownConfirmPath, { version: own.version })).status(), 409);
    await leadPage.goto(`${origin}/?focus=${own.id}`);
    await expect(leadPage.getByRole("group", { name: "Draft actions" })).toHaveAttribute("aria-busy", "false");
    await expect(leadPage.getByRole("alert")).toHaveCount(0);
    await expect(leadPage.getByRole("button", { name: "Confirm and lock", exact: true })).toHaveCount(0);
    await leadPage.getByRole("button", { name: "Review & discussion", exact: true }).click();
    await leadPage.getByRole("button", { name: "Send request", exact: true }).click();
    await expect.poll(async () => {
      const record = await json(await read(lead, `/api/coach/focuses/${own.id}`));
      return record.requests.at(-1)?.document.version;
    }).toBe(own.version);
    await leadPage.goto(`${origin}/?focus=${own.id}`);
    await leadPage.getByRole("button", { name: "Confirm and lock", exact: true }).click();
    await leadPage.getByRole("dialog").getByRole("button", { name: "Confirm and lock", exact: true }).click();
    await expect(leadPage.getByRole("dialog")).toBeHidden();
    await leadPage.reload();
    await expect(leadPage.getByText(/Confirmed by /)).toBeVisible();
    const ownConfirmed = await json(await read(lead, ownPath));
    assert.equal(ownConfirmed.status, "confirmed");
    assert.equal(ownConfirmed.confirmedBy.id, identities.lead.user.id);
    assert.deepEqual(ownConfirmed.sections, own.sections);
    assert.equal((await write(lead, "put", ownPath, draft(ownConfirmed))).status(), 409);
    checks.push(checkpoint);

    checkpoint = identities.peer.coachAvailable
      ? "coaching-enabled-journey"
      : "coaching-disabled-manual";
    await runCoachingJourney({
      context: contexts.get("peer"),
      origin,
      runId,
      enabled: identities.peer.coachAvailable,
      structuredDates: identities.peer.features?.includes("smart-goal-target-date") ?? false,
      focusDefaults: identities.peer.features?.includes("focus-draft-defaults"),
      redesigned: identities.peer.features?.includes("coach-redesign") ?? false,
      objectiveIdeas: identities.peer.features?.includes("objective-ideas") ?? false,
    });
    checks.push(checkpoint);

    checkpoint = "account-and-guide";
    await memberPage
      .getByRole("link", { name: "Account", exact: true })
      .click();
    const name = `Synthetic member ${runId}`;
    await memberPage.getByLabel("Display name", { exact: true }).fill(name);
    await memberPage.getByLabel("Display name", { exact: true }).press("Enter");
    await expect(memberPage.locator(".aside-foot")).toContainText(name);
    await memberPage.reload();
    await expect(memberPage.getByLabel("Display name", { exact: true })).toHaveValue(name);
    await memberPage
      .getByRole("link", { name: "Guide", exact: true })
      .click();
    await expect(
      memberPage.getByRole("heading", {
        name: "A draft, a conversation, an agreed focus.",
        exact: true,
      }),
    ).toBeVisible();
    await memberPage
      .getByRole("button", { name: "Example", exact: true })
      .click();
    await expect(
      memberPage.getByRole("heading", {
        name: "A simple position focus",
        exact: true,
      }),
    ).toBeVisible();
    checks.push(checkpoint);
    checkpoint = "browser-errors";
    assert.equal(browserError, false);
    checks.push(checkpoint);
  } catch {
    failure = checkpoint;
  } finally {
    // Revoke every supplied session even after an assertion fails. Never retain
    // Playwright traces, screenshots, response bodies, identities or raw errors.
    for (const [actor, context] of contexts) {
      try {
        assert.equal(
          (await write(context, "post", "/api/sign-out", {})).status(),
          204,
        );
        assert.equal(
          (
            await read(context, "/api/focuses", {
              headers: { Cookie: `${cookieName}=${sessions[actor]}` },
            })
          ).status(),
          401,
        );
      } catch {
        failure ??= "session-revocation";
      }
    }
    try {
      await browser?.close();
    } catch {
      failure ??= "browser-close";
    }
  }
  if (failure) throw new Error(`Staging acceptance failed [${failure}].`);
  return [...checks, "session-revocation"];
}
