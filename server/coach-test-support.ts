import { fixtureEnd } from "./fixture-dates.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { privilegeFixture } from "./privilege-test-support.js";
import { migrate } from "./schema.js";
import { createApp } from "./app.js";
import { resolveFeatureConfig } from "./features.js";
import { hash } from "./access.js";

export async function coachingFixture(
  coach?: import("./coach-provider.js").CoachProvider,
  features?: import("./features.js").FeatureConfig,
  options: { whatsNew?: import('./whats-new.js').WhatsNewSource; logging?:import('./logging.js').ApplicationLogging; slack?:import('./slack-bot.js').SlackConnection; flagOwnerEmail?: string; now?: () => Date; pullContext?: import("./changelog-drafting.js").PullContext; writeChangelog?: import("./changelog-drafting.js").WriteChangelog; discoverPullRequests?: import("./changelog-pr.js").DiscoverPullRequests; pullRequest?: import("./changelog-pr.js").PullRequestLookup; localAccess?: boolean; defaultFeatures?: boolean; github?: import('./github.js').GitHubConnection; githubAvatars?: import('./github-avatars.js').AvatarOptions } = {},
) {
  const fixture = await privilegeFixture();
  await migrate(fixture.migration, fixture.roles);
  const ids = {
      member: randomUUID(),
      peer: randomUUID(),
      lead: randomUUID(),
      outsider: randomUUID(),
    },
    department = randomUUID(),
    outside = randomUUID();
  await fixture.admin.query(
    "INSERT INTO departments(id,name) VALUES($1,'Engineering'),($2,'Other')",
    [department, outside],
  );
  for (const [role, id] of Object.entries(ids)) {
    await fixture.admin.query("INSERT INTO users VALUES($1,$2,$3,$4)", [
      id,
      id,
      role + "@example.test",
      role,
    ]);
    await fixture.admin.query("INSERT INTO approved_emails VALUES($1)", [
      role + "@example.test",
    ]);
    await fixture.admin.query("INSERT INTO memberships VALUES($1,$2,$3,NULL)", [
      id,
      role === "outsider" ? outside : department,
      role === "lead" ? "career-lead" : "member",
    ]);
    await fixture.admin.query(
      "INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",
      [hash(role), id],
    );
  }
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const a = server.address();
  assert.ok(a && typeof a !== "string");
  const origin = `http://127.0.0.1:${a.port}`;
  // Existing journeys retain legacy autosave publishing; publishing tests opt in explicitly.
  // Coaching tests show the coach unless a test chooses its own feature settings.
  const shown = features ?? (options.defaultFeatures === false ? undefined : resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=off,coach-redesign=off,weekly-publishing=off" }, "local"));
  const app = createApp(fixture.runtime, { origin, whatsNew: options.whatsNew, logging:options.logging, slack:options.slack, flagOwnerEmail:options.flagOwnerEmail, now: options.now, pullContext:options.pullContext, writeChangelog:options.writeChangelog, discoverPullRequests: options.discoverPullRequests, pullRequest:options.pullRequest, coach, features: shown,
    githubAvatars: options.githubAvatars, localUserId:options.localAccess?ids.member:undefined,
    github: options.github ? { ownerId: ids.lead, source: options.github } : undefined });
  server.on("request", app);
  const request = (
    role: string,
    path: string,
    method = "GET",
    body?: unknown,
  ) =>
    fetch(origin + path, {
      method,
      headers: {
        Origin: origin,
        Cookie: "lantern-session=" + role,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then((r) => r as Omit<Response, "json"> & { json(): Promise<any> });
  return {
    ...fixture,
    ids,
    origin,
    server,
    app,
    request,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await fixture.close();
    },
  };
}
// Represents a document written before the date picker existed. Normal saves in
// the test still go through the authenticated HTTP interface.
export async function historicalFocus(f: Awaited<ReturnType<typeof coachingFixture>>, values: import("../shared/focus.js").FocusDraft = draft as import("../shared/focus.js").FocusDraft) {
  const response = await f.request("member", "/api/focuses", "POST", { ...values, sections: [] });
  assert.equal(response.status, 201);
  const saved = await response.json();
  await f.admin.query("UPDATE position_focuses SET sections=$2 WHERE id=$1", [saved.id, JSON.stringify(values.sections)]);
  return { ...saved, sections: values.sections };
}

export const checkpoint = {
  step: 7,
  work: "Private project thoughts",
  answers: [],
  question: "",
  options: [],
  objective: "Help engineers find failures",
  initiatives: [],
  actions: [],
  action: "Review logs",
  date: "2026-11-30",
  goal: "By 30 November 2026, review failure reports.",
  title: "Useful failures",
  start: "2026-10-01",
  end: fixtureEnd,
  concern: "",
  sectionIndex: 0,
  goalIndex: 0,
};
export const draft = {
  title: checkpoint.title,
  start: checkpoint.start,
  end: checkpoint.end,
  sections: [
    {
      kind: "normal" as const,
      objective: checkpoint.objective,
      goals: [checkpoint.goal],
    },
  ],
};
