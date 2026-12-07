import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hash } from "./access.js";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { checkpoint, coachingFixture, draft } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";

const features = resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=off,coach=on,coach-redesign=off,objective-ideas=on" }, "local");
const now = () => new Date("2026-12-03T00:00:00Z");
const ideas = "/api/weekly-lookback/directions";
const coach = "/api/coach/suggest";
const coachingStep = { stage: "objective", context: checkpoint };
type Fixture = Awaited<ReturnType<typeof coachingFixture>>;

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(ready => { resolve = ready; });
  return { promise, resolve };
}

async function saveHistory(f: Fixture, member = "member") {
  const response = await f.request(member, "/api/weeks/2026-11-30/plans", "POST", {
    version: 0, goals: [{ text: "Investigate caption delays", links: [] }],
  });
  assert.equal(response.status, 201);
}

test("weekly ideas and guided coaching share the member's active turn and minute allowance", async () => {
  const started = gate();
  const resume = gate();
  let calls = 0;
  const f = await coachingFixture({ async suggest(_prompt, payload, validate) {
    calls++;
    if (calls === 1) {
      started.resolve();
      await resume.promise;
    }
    return validate(JSON.parse(payload).stage ? { objective: "Improve caption handoffs" } : { directions: [] });
  } }, features, { now });
  try {
    await saveHistory(f);
    const inFlight = f.request("member", ideas, "POST", {});
    await Promise.race([started.promise, inFlight.then(r => assert.fail("Ideas returned HTTP " + r.status + " before calling the provider"))]);
    try {
      assert.equal((await f.request("member", coach, "POST", coachingStep)).status, 429);
    } finally {
      resume.resolve();
      assert.equal((await inFlight).status, 200);
    }

    for (let turn = 2; turn <= 20; turn++) {
      const response = turn % 2 === 0
        ? await f.request("member", coach, "POST", coachingStep)
        : await f.request("member", ideas, "POST", {});
      assert.equal(response.status, 200);
    }
    assert.equal((await f.request("member", ideas, "POST", {})).status, 429);
    assert.equal((await f.request("member", coach, "POST", coachingStep)).status, 429);
    assert.equal(calls, 20);
    assert.equal((await f.request("peer", coach, "POST", coachingStep)).status, 200);
  } finally {
    resume.resolve();
    await f.close();
  }
});

for (const [route, table, body] of [
  [ideas, "weekly_plans", {}],
  [coach, "sessions", coachingStep],
  [coach, "department_direction", coachingStep],
] as const) {
  test(`disconnecting during the ${table} lookup cancels ${route} before dispatch`, async () => {
    let calls = 0;
    const f = await coachingFixture({ async suggest(_prompt, _payload, validate) {
      calls++;
      return validate(route === ideas ? { directions: [] } : { objective: "Improve caption handoffs" });
    } }, features, { now });
    const locker = await f.bootstrap.connect();
    try {
      await saveHistory(f);
      const { rows: [lock] } = await locker.query("SELECT pg_backend_pid() AS pid");
      await locker.query("BEGIN");
      await locker.query(`LOCK TABLE lantern.${table} IN ACCESS EXCLUSIVE MODE`);
      const disconnected = gate();
      f.server.prependOnceListener("request", (_request, response) => {
        response.once("close", disconnected.resolve);
      });
      const controller = new AbortController();
      const pending = fetch(f.origin + route, {
        method: "POST", body: JSON.stringify(body), signal: controller.signal,
        headers: { Origin: f.origin, Cookie: "lantern-session=member", "Content-Type": "application/json" },
      });
      let waiting = false;
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        const result = await f.bootstrap.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))",
          [lock.pid],
        );
        waiting = !!result.rowCount;
        if (!waiting) await delay(10);
      }
      assert.ok(waiting, "the request reached the database lookup");
      controller.abort();
      await assert.rejects(pending, { name: "AbortError" });
      await disconnected.promise;
      await locker.query("ROLLBACK");

      // The retry must reach inference once and the abandoned lookup must never send its data.
      assert.equal((await f.request("member", route, "POST", body)).status, 200);
      assert.equal(calls, 1);
    } finally {
      await locker.query("ROLLBACK");
      locker.release();
      await f.close();
    }
  });
}

test("oversized combined history offers manual drafting and can be retried after shortening the input", async () => {
  let calls = 0;
  const f = await coachingFixture({ async suggest(_prompt, _payload, validate) {
    calls++;
    return validate({ directions: [] });
  } }, features, { now });
  try {
    const goals = Array.from({ length: 10 }, (_, index) => ({
      text: index + " " + "caption ".repeat(120).trim(), links: [],
    }));
    const weekly = await f.request("member", "/api/weeks/2026-11-30/plans", "POST", { version: 0, goals });
    assert.equal(weekly.status, 201);
    const sections = Array.from({ length: 12 }, (_, index) => ({
      ...draft.sections[0], objective: index + " " + "handoff ".repeat(1240).trim(),
    }));
    const created = await f.request("member", "/api/focuses", "POST", { ...draft, sections });
    assert.equal(created.status, 201);
    const focus = await created.json();
    const path = "/api/focuses/" + focus.id;

    const overLimit = await f.request("member", ideas, "POST", {});
    assert.equal(overLimit.status, 400);
    assert.match((await overLimit.json()).error, /too (long|large).*write (it |your objective )?(yourself|manually)/i);
    assert.equal(calls, 0);
    assert.deepEqual(await (await f.request("member", path)).json(), focus);

    const shortened = await f.request("member", path, "PUT", { ...draft, version: focus.version });
    assert.equal(shortened.status, 200);
    assert.equal((await f.request("member", ideas, "POST", {})).status, 200);
    assert.equal(calls, 1);
  } finally { await f.close(); }
});

test("four active turns across the two routes leave the next member free to retry when a slot opens", async () => {
  const full = gate(), resume = gate();
  let calls = 0;
  const f = await coachingFixture({ async suggest(_prompt, payload, validate) {
    calls++;
    if (calls === 4) full.resolve();
    if (calls <= 4) await resume.promise;
    return validate(JSON.parse(payload).stage ? { objective: "Improve caption handoffs" } : { directions: [] });
  } }, features, { now });
  const turns: Promise<Response>[] = [];
  try {
    const fifth = randomUUID();
    await f.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,'fifth','fifth@example.test','Fifth')", [fifth]);
    await f.admin.query("INSERT INTO approved_emails(email) VALUES('fifth@example.test')");
    await f.admin.query("INSERT INTO memberships(user_id, department_id, role) SELECT $1, department_id, 'member' FROM memberships WHERE user_id=$2", [fifth, f.ids.member]);
    await f.admin.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [hash("fifth"), fifth]);
    await saveHistory(f, "lead");
    turns.push(f.request("lead", ideas, "POST", {}));
    for (const member of ["member", "peer", "outsider"]) {
      turns.push(f.request(member, coach, "POST", coachingStep));
    }
    await Promise.race([full.promise, Promise.race(turns).then(r => assert.fail("Expected four active turns, got HTTP " + r.status))]);
    assert.equal((await f.request("fifth", coach, "POST", coachingStep)).status, 429);
    assert.equal(calls, 4);
    resume.resolve();
    for (const response of await Promise.all(turns)) assert.equal(response.status, 200);
    assert.equal((await f.request("fifth", coach, "POST", coachingStep)).status, 200);
  } finally {
    resume.resolve();
    await Promise.allSettled(turns);
    await f.close();
  }
});
