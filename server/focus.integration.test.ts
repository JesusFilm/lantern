import { fixtureEnd, fixtureYear } from "./fixture-dates.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { privilegeFixture } from './privilege-test-support.js';
import { createApp } from "./app.js";
import { migrate } from "./schema.js";
import type { PositionFocus } from "../shared/focus.js";
import type { SessionView } from "../shared/access.js";
import { resolveFeatureConfig } from "./features.js";
import { earliestCurrentDate, focusStore, validateFocus } from "./focus.js";

test("local account and persisted position focuses", async (t) => {
  const fixture = await privilegeFixture();
  const {runtime:db,admin,migration,roles} = fixture;
  const server = createServer();
  try {
    await migrate(migration, roles);
    const user = randomUUID(),
      other = randomUUID(),
      dept = randomUUID();
    for (const id of [user, other])
      await admin.query(
        "INSERT INTO users(id,google_sub,email,name) VALUES($1::uuid,$1::text,$2,'Original name')",
        [id, id === user ? 'person@example.test' : 'other@example.test'],
      );
    await admin.query(
      "INSERT INTO departments(id,name) VALUES($1,'Engineering')",
      [dept],
    );
    for (const id of [user, other])
      await admin.query("INSERT INTO memberships VALUES($1,$2,'member',NULL)", [
        id,
        dept,
      ]);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const features = resolveFeatureConfig({LANTERN_FEATURES:"smart-goal-target-date=off"}, "production");
    const states = new Map(features.states);
    server.on(
      "request",
      createApp(db, { origin, localUserId: user, features: {...features, states} }),
    );
    const request = (path: string, method = "GET", body?: unknown) =>
      fetch(origin + path, {
        method,
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    await t.test(
      "configured local user can open account and persist a display name",
      async () => {
        const session = (await (
          await request("/api/session")
        ).json()) as SessionView;
        assert.equal(session.user?.id, user);
        const result = await request("/api/account", "PATCH", {
          name: "  New display name  ",
        });
        assert.equal(result.status, 200);
        assert.equal(
          ((await (await request("/api/session")).json()) as SessionView).user!
            .name,
          "New display name",
        );
      },
    );
    await t.test(
      "create, reopen and revise a dated focus with all objective types and goals",
      async () => {
        const draft = {
          title: "2026 focus",
          start: "2026-01-01",
          end: fixtureEnd,
          sections: [
            {
              kind: "normal",
              objective: "Help new members find information.",
              goals: ["Publish a checklist by June."],
            },
            {
              kind: "personal-development",
              objective: "Improve facilitation.",
              goals: [],
            },
            {
              kind: "leadership",
              objective: "Support a new facilitator.",
              goals: ["Run a practice session."],
            },
          ],
        };
        const response = await request("/api/focuses", "POST", draft);
        assert.equal(response.status, 201);
        const created = (await response.json()) as PositionFocus;
        assert.equal(created.version, 1);
        assert.equal(
          ((await (await request("/api/focuses")).json()) as PositionFocus[])
            .length,
          1,
        );
        const loaded = (await (
          await request("/api/focuses/" + created.id)
        ).json()) as PositionFocus;
        assert.deepEqual(loaded.sections, draft.sections);
        const changed = await request("/api/focuses/" + created.id, "PUT", {
          ...draft,
          title: "Updated focus",
          version: loaded.version,
        });
        assert.equal(changed.status, 200);
        assert.equal(((await changed.json()) as PositionFocus).version, 2);
        assert.equal(
          (
            (await (
              await request("/api/focuses/" + created.id)
            ).json()) as PositionFocus
          ).title,
          "Updated focus",
        );
      },
    );

    await t.test(
      "a blank title is reported as a title problem, other invalid input keeps the general message",
      async () => {
        // Starts long ago so later tests that read the newest focus are unaffected.
        const valid = { title: "Valid", start: "2000-01-01", end: fixtureEnd, sections: [] };
        for (const title of ["", "   ", "\t\n"]) {
          const response = await request("/api/focuses", "POST", { ...valid, title });
          assert.equal(response.status, 400);
          assert.equal(((await response.json()) as { error: string }).error, "Enter a document title.");
        }
        const created = (await (await request("/api/focuses", "POST", valid)).json()) as PositionFocus;
        const update = await request("/api/focuses/" + created.id, "PUT", { ...valid, title: "  ", version: created.version });
        assert.equal(update.status, 400);
        assert.equal(((await update.json()) as { error: string }).error, "Enter a document title.");
        for (const body of [{ ...valid, start: "2026-02-30" }, { ...valid, title: undefined }, { ...valid, userId: other }]) {
          const response = await request("/api/focuses", "POST", body);
          assert.equal(response.status, 400);
          assert.equal(((await response.json()) as { error: string }).error, "Enter a title, valid date range, and non-empty objectives and goals.");
        }
      },
    );

    await t.test(
      "an end date before today is rejected when a focus is created or its end date changes, nowhere else",
      async () => {
        const message = "Choose an end date of today or later.";
        const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
        const body = { title: "Dated", start: "2000-01-01", end: day(0), sections: [] };
        const failure = async (response: Response) => {
          assert.equal(response.status, 400);
          assert.equal(((await response.json()) as { error: string }).error, message);
        };
        await failure(await request("/api/focuses", "POST", { ...body, end: day(-2) }));
        assert.equal((await request("/api/focuses", "POST", body)).status, 201);
        assert.equal((await request("/api/focuses", "POST", { ...body, end: day(30) })).status, 201);

        // A focus whose period ended before today (created earlier, or imported).
        const ended = async (title: string) => {
          const id = randomUUID();
          await admin.query(
            "INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections) VALUES($1,$2,$3,$4,'2000-01-01','2000-06-30',$5)",
            [id, user, dept, title, JSON.stringify([{ kind: "normal", objective: "Keep releases dependable", goals: ["Review monthly"] }])],
          );
          return (await (await request("/api/focuses/" + id)).json()) as PositionFocus;
        };
        const draftOf = (focus: PositionFocus, change: object) => ({
          title: focus.title, start: focus.start, end: focus.end,
          sections: focus.sections.map(({ goalTargetDates: _dates, alignment: _alignment, ...section }) => section),
          version: focus.version, ...change,
        });
        const focus = await ended("Ended focus");
        const path = "/api/focuses/" + focus.id;
        const objective = [{ kind: "normal", objective: "Keep releases dependable and fast", goals: ["Review fortnightly"] }];
        assert.equal((await request(path, "PUT", draftOf(focus, { sections: objective }))).status, 200);
        let current = (await (await request(path)).json()) as PositionFocus;
        assert.equal(current.end, "2000-06-30");
        assert.equal((await request(path, "PUT", draftOf(current, { title: "Ended focus, renamed" }))).status, 200);
        current = (await (await request(path)).json()) as PositionFocus;
        await failure(await request(path, "PUT", draftOf(current, { end: "2000-07-31" })));
        await failure(await request(path, "PUT", draftOf(current, { end: day(-2) })));
        assert.equal(((await (await request(path)).json()) as PositionFocus).end, "2000-06-30");
        assert.equal((await request(path, "PUT", draftOf(current, { end: day(0) }))).status, 200);
        assert.equal(((await (await request(path)).json()) as PositionFocus).end, day(0));

        const dated = await ended("Ended focus with dated goals");
        states.set("smart-goal-target-date","on");
        const goal = await request("/api/focuses/" + dated.id + "/sections/0/goals", "POST", {
          version: dated.version, text: "Log every deploy", targetDate: "2000-03-01",
        });
        assert.equal(goal.status, 400);
        states.set("smart-goal-target-date","off");

        // Stored-record validation has no date rule, so an ended focus can still be confirmed.
        assert.doesNotThrow(() => validateFocus({ title: "Old", start: "2000-01-01", end: "2000-06-30", sections: [] }, "stored"));
        assert.doesNotThrow(() => validateFocus({ title: "Old", start: "2000-01-01", end: "2000-06-30", sections: [] }, "create"));
      },
    );
    await t.test(
      "today is the earliest calendar date in effect anywhere (UTC-12)",
      async () => {
        assert.equal(earliestCurrentDate(new Date("2026-12-02T11:59:59Z")), "2026-12-01");
        assert.equal(earliestCurrentDate(new Date("2026-12-02T12:00:00Z")), "2026-12-02");
        assert.equal(earliestCurrentDate(new Date("2026-12-02T23:59:59Z")), "2026-12-02");
        const at = (iso: string) => focusStore(db, () => new Date(iso));
        const draft = (end: string) => ({ title: "Midnight", start: "2000-01-01", end, sections: [] });
        // 23:00 on 1 Dec in UTC-12 is still 1 December somewhere, so a 1 December end date is allowed.
        await at("2026-12-02T11:00:00Z").create(user, dept, draft("2026-12-01"));
        await assert.rejects(at("2026-12-02T11:00:00Z").create(user, dept, draft("2026-11-30")), { status: 400, message: "Choose an end date of today or later." });
        await assert.rejects(at("2026-12-02T12:00:00Z").create(user, dept, draft("2026-12-01")), { status: 400 });
        await at("2026-12-02T12:00:00Z").create(user, dept, draft("2026-12-02"));
      },
    );

    await t.test(
      "reject invalid fields, ownership injection, impossible dates and oversized text",
      async () => {
        const valid = {
          title: "Valid",
          start: "2026-01-01",
          end: fixtureEnd,
          sections: [],
        };
        for (const body of [
          { ...valid, title: "" },
          { ...valid, start: "2026-02-30" },
          { ...valid, end: "2025-01-01" },
          { ...valid, userId: other },
          {
            ...valid,
            sections: [{ kind: "admin", objective: "X", goals: [] }],
          },
          {
            ...valid,
            sections: [{ kind: "normal", objective: " ", goals: [] }],
          },
          {
            ...valid,
            sections: [{ kind: "normal", objective: "X", goals: [" "] }],
          },
          { ...valid, title: "X".repeat(201) },
        ])
          assert.equal(
            (await request("/api/focuses", "POST", body)).status,
            400,
          );
        assert.equal(
          (
            await request("/api/account", "PATCH", {
              name: "",
              role: "career-lead",
            })
          ).status,
          400,
        );
      },
    );
    await t.test(
      "malformed and oversized requests return safe JSON errors",
      async () => {
        for (const [body, status] of [
          ["{broken", 400],
          ["x".repeat(1024 * 1024 + 1), 413],
        ] as const) {
          const response = await fetch(origin + "/api/focuses", {
            method: "POST",
            headers: { Origin: origin, "Content-Type": "application/json" },
            body,
          });
          assert.equal(response.status, status);
          assert.match(
            response.headers.get("content-type") ?? "",
            /application\/json/,
          );
          const error = (await response.json()) as { error: string };
          assert.ok(error.error);
          assert.ok(!error.error.includes(" at "));
        }
      },
    );
    await t.test(
      "stale edits cannot overwrite saved data; section and goal removal persist",
      async () => {
        const focus = (
          (await (await request("/api/focuses")).json()) as PositionFocus[]
        )[0]!;
        const draft = {
          title: focus.title,
          start: focus.start,
          end: focus.end,
          sections: [{ ...focus.sections[0], goals: [] }],
          version: focus.version,
        };
        assert.equal(
          (await request("/api/focuses/" + focus.id, "PUT", draft)).status,
          200,
        );
        assert.equal(
          (await request("/api/focuses/" + focus.id, "PUT", draft)).status,
          409,
        );
        const reopened = (await (
          await request("/api/focuses/" + focus.id)
        ).json()) as PositionFocus;
        assert.equal(reopened.sections.length, 1);
        assert.deepEqual(reopened.sections[0]!.goals, []);
      },
    );
    const targetDraft = {
      title: "Deployment review", start: `${fixtureYear}-12-01`, end: `${fixtureYear}-12-06`,
      sections: [{ kind: "normal", objective: "Improve reliability", goals: ["Existing goal"] }],
    };
    await t.test("append a dated goal at the period boundary and reopen the saved version", async () => {
      const created = await (await request("/api/focuses", "POST", targetDraft)).json() as PositionFocus;
      states.set("smart-goal-target-date","on");
      const path = "/api/focuses/" + created.id;
      const response = await request(path + "/sections/0/goals", "POST", {
        version: 1, text: "Log deploy failures", targetDate: `${fixtureYear}-12-06`,
      });
      assert.equal(response.status, 201);
      const reopened = await (await request(path)).json() as PositionFocus;
      assert.deepEqual(reopened, await response.json());
      assert.equal(reopened.version, 2);
      assert.deepEqual(reopened.sections[0]!.goals, ["Existing goal", "Log deploy failures"]);
      assert.deepEqual(reopened.sections[0]!.goalTargetDates, [{ goal: 1, targetDate: `${fixtureYear}-12-06` }]);
    });

    await t.test(
      "other users, unauthenticated requests and removed memberships cannot access documents",
      async () => {
        const focus = (
          (await (await request("/api/focuses")).json()) as PositionFocus[]
        )[0]!;
        async function as(
          id: string | undefined,
          path: string,
          method = "GET",
          body?: unknown,
        ) {
          const srv = createServer();
          await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
          const addr = srv.address();
          assert.ok(addr && typeof addr !== "string");
          const base = `http://127.0.0.1:${addr.port}`;
          srv.on("request", createApp(db, { origin: base, localUserId: id }));
          try {
            const res = await fetch(base + path, {
              method,
              headers: { Origin: base, "Content-Type": "application/json" },
              body: body ? JSON.stringify(body) : undefined,
            });
            return { status: res.status, data: await res.json() };
          } finally {
            srv.closeAllConnections();
            await new Promise<void>((r) => srv.close(() => r()));
          }
        }
        assert.equal((await as(undefined, "/api/focuses")).status, 401);
        assert.equal(
          (await as(undefined, "/api/account", "PATCH", { name: "Hacker" }))
            .status,
          401,
        );
        assert.deepEqual((await as(other, "/api/focuses")).data, []);
        assert.equal((await as(other, "/api/focuses/" + focus.id)).status, 404);
        assert.equal(
          (
            await as(other, "/api/focuses/" + focus.id, "PUT", {
              title: "Attack",
              start: focus.start,
              end: focus.end,
              sections: [],
              version: focus.version,
            })
          ).status,
          404,
        );
        const different = randomUUID();
        await admin.query("INSERT INTO departments(id,name) VALUES($1,'Other')", [
          different,
        ]);
        await admin.query(
          "UPDATE memberships SET department_id=$1 WHERE user_id=$2",
          [different, user],
        );
        assert.deepEqual(await (await request("/api/focuses")).json(), []);
        assert.equal((await request("/api/focuses/" + focus.id)).status, 404);
        await admin.query(
          "UPDATE memberships SET department_id=$1,deleted_at=now() WHERE user_id=$2",
          [dept, user],
        );
        assert.equal((await request("/api/focuses")).status, 403);
        await admin.query(
          "UPDATE memberships SET deleted_at=NULL WHERE user_id=$1",
          [user],
        );
        assert.equal((await request("/api/focuses/" + focus.id)).status, 200);
        assert.equal(
          (
            await fetch(origin + "/api/focuses", {
              method: "POST",
              headers: {
                Origin: "https://other.test",
                "Content-Type": "application/json",
              },
              body: "{}",
            })
          ).status,
          403,
        );
      },
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await fixture.close();
  }
});

test("injected HTTP clock controls focus end-date validation for direct and coach saves", async () => {
  const { coachingFixture, checkpoint, draft } = await import("./coach-test-support.js");
  const f = await coachingFixture(undefined, undefined, { now: () => new Date("2020-11-02T12:00:00Z") });
  try {
    const historic = { ...draft, start: "2020-01-01", end: "2020-12-31" };
    const past = { ...historic, end: "2020-10-31" };
    assert.equal((await f.request("member", "/api/focuses", "POST", historic)).status, 201);
    assert.equal((await f.request("member", "/api/focuses", "POST", past)).status, 400);
    assert.equal((await f.request("member", "/api/coach/save", "POST", { draft: historic, checkpoint })).status, 200);
    assert.equal((await f.request("member", "/api/coach/save", "POST", { draft: past, checkpoint })).status, 400);
  } finally { await f.close(); }
});
