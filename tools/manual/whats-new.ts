import { linkSync, lstatSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { chromium, type Browser } from "@playwright/test";
import sharp from "sharp";
import { build } from "vite";
import { launchOptions } from "./capture.js";
import { recordScene } from "./whats-new-record.js";
import { photograph } from "./photograph.js";
import { announcementScenes, type AnnouncementShot } from "./whats-new-scenes.js";
import { startWorld, type ManualWorld } from "./world.js";

function checkEntry(entry: string) {
  for (const directory of [dirname(entry), entry])
    if (!lstatSync(directory).isDirectory()) throw new Error(`Unsafe directory: ${directory}`);
  if (!lstatSync(join(entry, "index.md")).isFile()) throw new Error(`Unsafe index.md in ${entry}`);
}

function existingAsset(destination: string, overwrite: boolean) {
  const file = lstatSync(destination, { throwIfNoEntry: false });
  if (file && !file.isFile()) throw new Error(`Unsafe screenshot or recording: ${destination}`);
  if (file && !overwrite) throw new Error(`${destination} exists. Use --overwrite to replace it.`);
  return !!file;
}

// Stage on the same filesystem. Link new files exclusively and retain each old
// inode until the entire batch has been published, so a later failure is reversible.
function publish(entry: string, assets: Map<string, Buffer>, overwrite: boolean) {
  checkEntry(entry);
  const stage = mkdtempSync(join(entry, ".capture-"));
  const undo: (() => void)[] = [];
  try {
    for (const [name, data] of assets) writeFileSync(join(stage, name), data);
    for (const name of assets.keys()) {
      const destination = join(entry, name);
      const staged = join(stage, name);
      if (existingAsset(destination, overwrite)) {
        const backup = staged + ".previous";
        linkSync(destination, backup);
        renameSync(staged, destination);
        undo.push(() => renameSync(backup, destination));
      } else {
        linkSync(staged, destination);
        undo.push(() => rmSync(destination));
      }
    }
  } catch (error) {
    // If rollback itself fails, retain the staged backups for manual recovery.
    for (const restore of undo.reverse()) restore();
    rmSync(stage, { recursive: true });
    throw error;
  }
  rmSync(stage, { recursive: true });
}

export async function captureAnnouncement(args: string[], root: string, scenes = announcementScenes) {
  const [id, option] = args;
  if (!id || args.length > 2 || (option !== undefined && option !== "--overwrite"))
    throw new Error("Usage: npm run whats-new:capture -- <id> [--overwrite]");
  const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  if (!slug.test(id)) throw new Error("Invalid announcement ID.");
  const shots = scenes.get(id);
  if (!shots?.length) throw new Error(`Unknown announcement scene: ${id}.`);
  if (shots.some((shot) => shot.mode?.kind === "frames"))
    throw new Error("Each screenshot requires a single frame. Crop the scene or register separate shots.");
  const names = shots.map((shot) => shot.id);
  if (names.some((name) => !slug.test(name)) || new Set(names).size !== names.length)
    throw new Error(`Invalid or duplicate screenshot name for ${id}.`);
  const entry = join(root, "whats-new", id);
  const overwrite = option === "--overwrite";
  checkEntry(entry);
  for (const shot of shots) {
    existingAsset(join(entry, shot.id + ".webp"), overwrite);
    if (shot.record) existingAsset(join(entry, shot.id + ".webm"), overwrite);
  }
  publish(entry, await captureMedia(shots), overwrite);
}

export async function captureMedia(shots: readonly AnnouncementShot[]) {
  const assets = new Map<string, Buffer>();
  const client = await mkdtemp(join(tmpdir(), "lantern-capture-"));
  let browser: Browser | undefined;
  let world: ManualWorld | undefined;
  try {
    await build({ logLevel: "warn", build: { outDir: client, emptyOutDir: true } });
    browser = await chromium.launch(launchOptions);
    world = await startWorld(client);
    for (const shot of shots) {
      let image: Buffer;
      if (shot.record) {
        const clip = await recordScene(browser, world, shot, shot.record);
        assets.set(shot.id + ".webm", clip.video);
        image = clip.poster;
      } else {
        const [frame] = await photograph(browser, world, shot);
        image = frame!.image;
      }
      const data = await sharp(image).webp({ quality: 85 }).toBuffer();
      if (data.length > 500 * 1024) throw new Error(`${shot.id}.webp exceeds 500 KiB. Crop the scene before retrying.`);
      assets.set(shot.id + ".webp", data);
    }
  } finally {
    await world?.close();
    await browser?.close();
    await rm(client, { recursive: true, force: true });
  }
  return assets;
}

if (import.meta.main) await captureAnnouncement(process.argv.slice(2), process.cwd());
