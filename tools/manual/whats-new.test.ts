import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import sharp from "sharp";
import { captureAnnouncement } from "./whats-new.js";
import { announcementScenes, type AnnouncementShot } from "./whats-new-scenes.js";

const id = "collapsible-sidebar";
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "lantern-announcements-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entry = join(root, "whats-new", id);
  await mkdir(entry, { recursive: true });
  await writeFile(join(entry, "index.md"), `---
id: ${id}
title: More room to write
date: 2026-12-15
type: improvement
summary: Collapse the sidebar to make room for a focus.
---

Choose **Collapse sidebar** above your profile.

![The narrow sidebar beside a list of focuses](collapsed.webp)
`);
  return { root, entry, image: join(entry, "collapsed.webp") };
}

test("the named synthetic Lantern scene creates an optimized WebP before the referenced file exists", async (t) => {
  const { root, image } = await fixture(t);
  const other = join(root, "whats-new", "earlier");
  await mkdir(other);
  await writeFile(join(other, "collapsed.webp"), "historical");
  await captureAnnouncement([id], root);
  const bytes = await readFile(image);
  assert.ok(bytes.length <= 500 * 1024);
  const metadata = await sharp(bytes).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 2880);
  assert.equal(metadata.height, 1800);
  assert.equal(await readFile(join(other, "collapsed.webp"), "utf8"), "historical");
});

test("only named scenes, known options and safe, distinct output stems are accepted", async (t) => {
  const { root } = await fixture(t);
  for (const args of [[], [id, "--force"], [id, "--overwrite", "extra"]]) {
    await assert.rejects(captureAnnouncement(args, root), /Usage/);
  }
  await assert.rejects(captureAnnouncement(["unknown"], root), /Unknown/);
  const shot = { persona: "member", id: "screen", ready: () => { throw new Error("unexpected capture"); } } as const;
  await assert.rejects(captureAnnouncement(["../bad"], root, new Map([["../bad", [shot]]])), /Invalid/);
  for (const stem of ["../outside", "a/b", "/bad", "a\\b", "screen", ""]) {
    await assert.rejects(captureAnnouncement([id], root, new Map([[id, [shot, { ...shot, id: stem }]]])), /Invalid/);
  }
});

test("capture requires an entry and rejects symlinks at each level even with overwrite", async (t) => {
  const { root, entry, image } = await fixture(t);
  const index = join(entry, "index.md");
  const capture = () => captureAnnouncement([id, "--overwrite"], root);
  await rm(index);
  await assert.rejects(capture, /index.md/);
  await writeFile(index, "example");
  await writeFile(image, "historical");
  for (const path of [image, index, entry, join(root, "whats-new")]) {
    await rename(path, path + "-old");
    await symlink(path + "-old", path);
    await assert.rejects(capture, /Unsafe/);
    await rm(path);
    await rename(path + "-old", path);
  }
  assert.equal(await readFile(image, "utf8"), "historical");
});

test("historical captures can be replaced only with --overwrite", async (t) => {
  const { root, image } = await fixture(t);
  await writeFile(image, "historical");
  await assert.rejects(captureAnnouncement([id], root), /--overwrite/);
  assert.equal(await readFile(image, "utf8"), "historical");
  await captureAnnouncement([id, "--overwrite"], root);
  assert.equal((await sharp(image).metadata()).format, "webp");
});

test("a failed second scene leaves the whole set intact", async (t) => {
  const { root, entry, image } = await fixture(t);
  const phone = join(entry, "phone.webp");
  await writeFile(image, "first original");
  await writeFile(phone, "second original");
  const [first] = announcementScenes.get(id)!;
  const second = { ...first!, id: "phone", act: async () => { throw new Error("scene failed"); } };
  await assert.rejects(captureAnnouncement([id, "--overwrite"], root, new Map([[id, [first!, second]]])), /scene failed/);
  assert.equal(await readFile(image, "utf8"), "first original");
  assert.equal(await readFile(phone, "utf8"), "second original");
});

test("a late output conflict rolls back earlier replacements", async (t) => {
  const { root, entry, image } = await fixture(t);
  await writeFile(image, "original");
  const [first] = announcementScenes.get(id)!;
  const second = {
    id: "phone", persona: "member", device: "phone",
    act: async () => { await mkdir(join(entry, "phone.webp")); },
    ready: (page) => page.getByRole("button", { name: "Open menu" }),
  } satisfies AnnouncementShot;
  await assert.rejects(captureAnnouncement([id, "--overwrite"], root, new Map([[id, [first!, second]]])), /EISDIR|Unsafe/);
  assert.ok((await readFile(image)).equals(Buffer.from("original")));
});

test("an oversized screenshot cannot replace a reviewed image", async (t) => {
  const { root, image } = await fixture(t);
  await writeFile(image, "original");
  const noisy = {
    id: "collapsed", persona: "member",
    act: async (page) => {
      await page.getByRole("button", { name: "Collapse sidebar" }).waitFor();
      await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = innerWidth;
        canvas.height = innerHeight;
        const context = canvas.getContext("2d")!;
        const pixels = context.createImageData(canvas.width, canvas.height);
        for (let i = 0; i < pixels.data.length; i += 65536)
          crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
        context.putImageData(pixels, 0, 0);
        document.body.replaceChildren(canvas);
      });
    },
    ready: (page) => page.locator("canvas"),
  } satisfies AnnouncementShot;
  await assert.rejects(captureAnnouncement([id, "--overwrite"], root, new Map([[id, [noisy]]])), /500 KiB/);
  assert.ok((await readFile(image)).equals(Buffer.from("original")));
});

test("one filename cannot silently discard additional scroll frames", async (t) => {
  const { root } = await fixture(t);
  const [shot] = announcementScenes.get(id)!;
  const frames: AnnouncementShot = { ...shot!, mode: { kind: "frames" } };
  await assert.rejects(captureAnnouncement([id], root, new Map([[id, [frames]]])), /single frame/);
});

test("a recording publishes its poster and clip together and protects both on rerun", async t => {
  const { root } = await fixture(t);
  const name = "sidebar-recording";
  const folder = join(root, "whats-new", name);
  await mkdir(folder);
  await writeFile(join(folder, "index.md"), "example");
  await captureAnnouncement([name], root);
  const clip = join(folder, "sidebar.webm");
  const poster = join(folder, "sidebar.webp");
  assert.equal((await sharp(poster).metadata()).format, "webp");
  const original = await readFile(clip);
  assert.ok(original.length > 0);
  await rm(poster);
  await assert.rejects(captureAnnouncement([name], root), /--overwrite/);
  assert.deepEqual(await readFile(clip), original);
  await assert.rejects(readFile(poster), /ENOENT/);
});
