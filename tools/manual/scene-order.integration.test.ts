import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);

async function capture(preview: string, scene: string, shots: string) {
  await run(process.execPath, ["--import", "tsx", "tools/manual/generate.ts", `--only=${shots}`, `--preview-dir=${preview}`]);
  return readFile(join(preview, `${scene}.png`));
}

test("manual scenes have the same pixels across repeated captures", { timeout: 180_000 }, async (t) => {
  const preview = await mkdtemp(join(tmpdir(), "lantern-manual-preview-test-"));
  t.after(() => rm(preview, { recursive: true, force: true }));
  const scenes = ["member-confirm-dialog", "confirm-unrequested"];

  for (const scene of scenes) {
    const images: Buffer[] = [];
    for (let index = 0; index < 6; index++) {
      images.push(await capture(preview, scene, index % 2 ? `sign-in,${scene}` : scene));
    }
    assert.ok(images.every((image) => image.equals(images[0]!)), `${scene} must have identical pixels on repeated captures`);
  }
});

test("the Monday carry-over capture is identical alone and after the previous week’s completed goals", { timeout: 90_000 }, async (t) => {
  const preview = await mkdtemp(join(tmpdir(), "lantern-manual-carry-over-"));
  t.after(() => rm(preview, { recursive: true, force: true }));
  const monday = "weekly-goal-import";
  const alone = await capture(preview, monday, monday);
  const afterSunday = await capture(preview, monday, "weekly-carry-over-source," + monday);
  assert.deepEqual(afterSunday, alone);
});
