import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { coachingFixture, draft } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";

test("starting a focus counts the member's saved documents and uses the local calendar half", async () => {
  const f = await coachingFixture(undefined, undefined, { now: () => new Date("2027-06-30T15:00:00Z") });
  const path = "/api/focuses/start";
  const command = (timeZone = "Pacific/Auckland") => ({ requestId: randomUUID(), timeZone });
  try {
    for (const role of ["peer", "outsider", "member"]) {
      assert.equal((await f.request(role, "/api/focuses", "POST", { ...draft, end: "2028-01-01" })).status, 201);
    }
    const one = command();
    const start = (body: object) => f.request("member", path, "POST", body);
    const results = await Promise.all([start(one), start(one), start(command("America/New_York"))]);
    for (const result of results) assert.ok(result.ok, String(result.status));
    const [first, replay, other] = await Promise.all(results.map(result => result.json()));
    assert.deepEqual(first, replay);
    assert.notEqual(first.id, other.id);
    assert.deepEqual([first.title, other.title].sort(), ["member · Focus 2", "member · Focus 3"]);
    assert.deepEqual([first.start, first.end, first.status, first.sections], ["2027-07-01", "2027-12-31", "draft", []]);
    assert.deepEqual([other.start, other.end], ["2027-01-01", "2027-06-30"]);
    for (const body of [{ ...one, userId: f.ids.peer }, command("invalid/zone"), { ...one, requestId: "bad" }]) {
      assert.equal((await start(body)).status, 400);
    }
    assert.equal((await f.request("peer", "/api/focuses/" + first.id)).status, 404);
    const peerStart = await f.request("peer", path, "POST", one);
    assert.ok(peerStart.ok, "request IDs are scoped to the member");
    assert.notEqual((await peerStart.json()).id, first.id);
    assert.equal((await fetch(f.origin + path, { method: "POST", headers: {Origin: f.origin} })).status, 401);
    assert.equal((await (await f.request("member", "/api/focuses")).json()).length, 3);
  } finally { await f.close(); }
});

test("the one-click creation route is hidden when the flag is off", async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, "production"));
  try {
    assert.equal((await f.request("member", "/api/focuses/start", "POST", { requestId: randomUUID(), timeZone: "UTC" })).status, 404);
    assert.deepEqual(await (await f.request("member", "/api/focuses")).json(), []);
  } finally { await f.close(); }
});
