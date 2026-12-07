import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import type { ObjectiveKind } from "../shared/focus.js";
import { checkpoint, coachingFixture } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";

interface Period {
  name: string;
  start: string;
  end: string;
  midpoint: string;
  before: string;
  after: string;
  unpadded: string;
}

const kinds: ObjectiveKind[] = ["normal", "personal-development", "leadership"];
const duplicate = "Log recent deploy failures to identify common causes";

function variants(p: Period) {
  return [
    ["start", 201, p.start], ["end", 201, p.end], ["midpoint", 201, p.midpoint],
    ["duplicate", 400, p.start], ["start-minus-one", 400, p.before], ["end-plus-one", 400, p.after],
    ["omitted", 400, undefined], ["null", 201, null], ["empty", 400, ""],
    ["whitespace", 400, "   "], ["timestamp", 400, p.start + "T00:00:00Z"],
    ["integer", 400, Number(p.start.replaceAll("-", ""))], ["object", 400, { date: p.start }],
    ["array", 400, [p.start]], ["feb-30", 400, p.start.slice(0, 4) + "-02-30"],
    ["common-feb-29", 400, "2027-02-29"], ["non-zero-padded", 400, p.unpadded],
    ["year-below-range", 400, "1899-12-31"], ["five-digit-year", 400, "10000-01-01"],
    ["trailing-newline", 400, p.start + "\n"],
  ] as const;
}

type Variant = ReturnType<typeof variants>[number];
type Fixture = Awaited<ReturnType<typeof coachingFixture>>;

async function trial(f: Fixture, period: Period, kind: ObjectiveKind, mixed: boolean,
                     [family, status, targetDate]: Variant) {
  const id = randomUUID();
  const title = [period.name, kind, mixed ? "mixed" : "legacy", family].join("/");
  const text = family === "duplicate" ? duplicate : "Publish the deployment report";
  const target = {
    kind, objective: "Review deployment logs", goals: [duplicate, "Discuss patterns"],
    ...(mixed && { goalTargetDates: [{ goal: 1, targetDate: period.end }] }),
  };
  const sibling = {
    kind: "normal", objective: "Maintain the runbook", goals: ["Review the runbook"],
    ...(mixed && { goalTargetDates: [{ goal: 0, targetDate: period.start }] }),
  };
  const sections = [sibling, target];
  const privateProgress = {
    ...checkpoint, start: period.start, end: period.end, date: period.start, title,
    sourceVersion: 3, revision: randomUUID(), work: "Private notes for " + title,
  };
  // Seed mixed historical documents independently of the command under test.
  await f.admin.query(
    `WITH seeded AS (
       INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections,version)
       SELECT $1,m.user_id,m.department_id,$3,$4,$5,$6,3 FROM memberships m WHERE m.user_id=$2
       RETURNING id
     ) INSERT INTO coach_checkpoints(focus_id,document) SELECT id,$7 FROM seeded`,
    [id, f.ids.member, title, period.start, period.end, JSON.stringify(sections), JSON.stringify(privateProgress)],
  );

  const path = "/api/focuses/" + id;
  const get = async (url: string) => {
    const response = await f.request("member", url);
    assert.equal(response.status, 200, title + " GET " + url);
    return response.json();
  };
  const before = await get(path);
  assert.deepEqual(before.sections, sections);
  assert.equal(before.version, 3);
  const response = await f.request("member", path + "/sections/1/goals", "POST", {
    version: before.version, text, targetDate,
  });
  const body = await response.text();
  const after = await get(path);
  const reopened = await get("/api/coach/focuses/" + id);
  assert.deepEqual(reopened.focus, after);
  assert.deepEqual(reopened.checkpoint, privateProgress);
  if (status === 400) {
    assert.deepEqual(after, before);
  } else {
    const appended = {
      ...target, goals: [...target.goals, text],
      goalTargetDates: [...(target.goalTargetDates ?? []), { goal: 2, targetDate }],
    };
    assert.equal(response.status, status, title);
    assert.deepEqual(after, { ...before, updatedAt: after.updatedAt, version: 4, sections: [sibling, appended] });
    assert.deepEqual(JSON.parse(body), after);
  }
  assert.equal(response.status, status, title);
  return response.status;
}

test("SMART goal target dates obey the preregistered 1,200-case calendar matrix", async (t) => {
  const oracle = fileURLToPath(new URL("./fixtures/issue-93-calendar.py", import.meta.url));
  const periods: Period[] = JSON.parse((await promisify(execFile)("python3", [oracle])).stdout);
  const trials = periods.flatMap(period => kinds.flatMap(kind => [false, true].flatMap(mixed =>
    variants(period).map(variant => ({ period, kind, mixed, variant })))));
  assert.equal(trials.length, 1200);
  const features = resolveFeatureConfig({ LANTERN_FEATURES: "smart-goal-target-date=on" }, "local");
  const f = await coachingFixture(undefined, features, { now: () => new Date("2024-01-01T12:00:00Z") });
  const failures: string[] = [];
  const counts = new Map<string, { accepted: number; rejected: number; failed: number }>();
  try {
    // Two workers share only the fixture database and session. Each trial gets its own row.
    let next = 0;
    async function worker() {
      while (next < trials.length) {
        const { period, kind, mixed, variant } = trials[next++]!;
        const family = variant[0];
        const count = counts.get(family) ?? { accepted: 0, rejected: 0, failed: 0 };
        counts.set(family, count);
        try {
          const status = await trial(f, period, kind, mixed, variant);
          if (status === 201) count.accepted++;
          else count.rejected++;
        } catch (error) {
          count.failed++;
          if (failures.length < 5)
            failures.push([period.name, kind, mixed ? "mixed" : "legacy", family, String(error)].join(" / "));
        }
      }
    }
    await Promise.all([worker(), worker()]);
    for (const [family, { accepted, rejected, failed }] of counts)
      t.diagnostic(`${family}: ${accepted} verified accepts, ${rejected} verified rejects, ${failed} failed`);
    assert.deepEqual(failures, []);
    for (const [family, expected] of variants(periods[0]!))
      assert.deepEqual(counts.get(family), {
        accepted: expected === 201 ? 60 : 0, rejected: expected === 400 ? 60 : 0, failed: 0,
      }, family);
    const totals = [...counts.values()];
    assert.equal(totals.reduce((sum, count) => sum + count.accepted, 0), 240);
    assert.equal(totals.reduce((sum, count) => sum + count.rejected, 0), 960);
  } finally {
    await f.close();
  }
});
