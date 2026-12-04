import assert from "node:assert/strict";
import { test } from "node:test";
import { chapters } from "./content.js";
import { isSupplied } from "./manual.js";
import { startWorld } from "./world.js";

test("manual objective ideas cite the member's two dated plans, including a private goal", async (t) => {
  const world = await startWorld("public", { objectiveIdeas: true });
  t.after(() => world.close());
  const cookie = "lantern-session=" + world.session("member");
  const week = await fetch(world.origin + "/api/weeks/2026-10-26", { headers: { Cookie: cookie } });
  assert.equal(week.status, 200);
  assert.equal((await week.json()).plans[0].goals[0].visibility, "private");
  const response = await fetch(world.origin + "/api/weekly-lookback/directions", {
    method: "POST",
    headers: { Origin: world.origin, Cookie: cookie, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(response.status, 200);
  const { directions } = await response.json();
  assert.deepEqual(directions[0].sources, [
    { week: "2026-11-02", title: "Publish the release recovery guide" },
    { week: "2026-10-26", title: "Rehearse a rollback with the on-call engineer" },
  ]);
});

test("every objective-ideas slide tells QA when the feature reaches production", () => {
  const missing = chapters.flatMap(chapter => chapter.slides).filter(slide =>
    slide.kind === "feature" &&
    slide.shots.some(shot => !isSupplied(shot) && shot.objectiveIdeas) &&
    !slide.summary.replaceAll("**", "").includes("objective-ideas is hidden in production until release")
  );
  assert.deepEqual(missing.map(slide => slide.title), []);
});
