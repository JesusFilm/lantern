import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { watch } from "node:fs";
import { readSource } from "./whats-new-source.js";
import { generateAnnouncement } from "./whats-new-generate.js";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "lantern-pr-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "whats-new"));
  return root;
}

async function readBrief(t: TestContext, directory: string) {
  assert.ok(directory.startsWith(join(tmpdir(), "lantern-brief-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const brief = JSON.parse(await readFile(join(directory, "brief.json"), "utf8"));
  assert.deepEqual((await readdir(directory)).sort(), ["brief.json", brief.screenshot.file].sort());
  assert.equal((await sharp(join(directory, brief.screenshot.file)).metadata()).format, "webp");
  return brief;
}

const appearance = {
  revision: "a".repeat(40), state: "MERGED" as const,
  title: "Add appearance settings and align department lists",
  body: "Choose Light, Dark and System in Account. Internal notes person@example.test",
  added: ['<h2>Appearance</h2>'],
};

test("a past PR uses current fictional controls, produces only private evidence and protects published entries", async t => {
  const root = await fixture(t);
  const created: string[] = [];
  const watcher = watch(root, (_, file) => { if (file) created.push(file); });
  t.after(() => watcher.close());
  const args = ["--pr", "78", "--date", "2027-03-02"];
  const report = await generateAnnouncement(args, root, async () => appearance);
  const brief = await readBrief(t, report);
  assert.deepEqual(await readdir(join(root, "whats-new")), []);
  assert.equal(brief.date, "2027-03-02");
  assert.equal(brief.control, "Appearance");
  assert.match(brief.qa.summary, /Light, Dark or System/);
  assert.ok(brief.qa.steps.length);
  assert.equal(brief.destination, "/?page=account");
  assert.match(brief.screenshot.description, /Appearance.*Light.*Dark.*System/);
  assert.doesNotMatch(JSON.stringify(brief), /example.test|department lists/);
  assert.equal(brief.type, undefined);
  assert.equal(brief.title, undefined);
  assert.equal(brief.pr.revision, appearance.revision);
  const previous = join(root, "whats-new/pr-78");
  await mkdir(previous);
  const image = join(previous, "account-appearance.webp");
  const before = Buffer.from("historical");
  await writeFile(image, before);
  await assert.rejects(generateAnnouncement(args, root, async () => appearance), /exists/);
  assert.deepEqual(await readFile(image), before);
  assert.ok(!created.some(file => file.startsWith(".draft-")), "staged images must stay outside the dev server root");
});


test("open PR uses only the reviewed local head and exercises the proposed UI", async t => {
  const root = await fixture(t);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  const commit = () => {
    git("add", "client");
    git("-c", "user.name=Fixture", "-c", "user.email=test@example.test", "commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  await mkdir(join(root, "client"));
  const path = join(root, "client/WhatsNew.tsx");
  await writeFile(path, "<main/>");
  const base = commit();
  await writeFile(path, await readFile("client/WhatsNew.tsx"));
  const head = commit();
  const source = () => readSource("412", root, () => ({
    state: "open", merged: false, title: "Open What’s New by direct link", body: "Enter /whats-new",
    head: { sha: head }, base: { sha: base },
  }));
  const report = await generateAnnouncement(["--pr", "412"], root, source);
  const brief = await readBrief(t, report);
  assert.deepEqual(brief.pr, { number: 412, state: "OPEN", revision: head });
  assert.equal(brief.uiRevision, head);
  assert.equal(brief.screenshot.file, "whats-new.webp");
  assert.doesNotMatch(brief.qa.summary, /flag/);
  await writeFile(path, "<main/>");
  await assert.rejects(source(), /checkout/);
  await writeFile(path, '<h1 className="new-layout">What’s New in Lantern</h1>');
  const layout = commit();
  const unchanged = await readSource("413", root, () => ({
    state: "open", merged: false, title: "Fix What’s New alignment", body: "",
    head: { sha: layout }, base: { sha: head },
  }));
  await assert.rejects(generateAnnouncement(["--pr", "413"], root, async () => unchanged), /Cannot verify/);
});

test("unavailable and removed PR workflows leave no entry", async t => {
  const root = await fixture(t);
  const args = ["--pr", "88"];
  await assert.rejects(generateAnnouncement(args, root, () => readSource("88", root, () => {
    throw Error("private diagnostic");
  })), /^Error: Cannot read Lantern PR #88/);
  await assert.rejects(generateAnnouncement(args, root, async () => ({
    ...appearance, added: ["<h2>Removed switch</h2>"],
  })), /Cannot verify/);
  await assert.rejects(generateAnnouncement(args, root, async () => ({
    ...appearance, title: "Fix disappearance of the toolbar", body: "",
  })), /Cannot verify/);
  assert.deepEqual(await readdir(join(root, "whats-new")), []);
});

test("failed verification of the current screen cleans up without changing history", async t => {
  const root = await fixture(t);
  const previous = join(root, "whats-new", "older");
  await mkdir(previous);
  await writeFile(join(previous, "previous.webp"), "historical");
  const title = "Writing lessons and examples";
  await assert.rejects(generateAnnouncement(["--pr", "100"], root, async () => ({
    ...appearance, title, body: "", added: ["<h2>" + title + "</h2>"],
  })), /Review the current.*guide-objectives/);
  assert.deepEqual(await readdir(join(root, "whats-new")), ["older"]);
  assert.equal(await readFile(join(previous, "previous.webp"), "utf8"), "historical");
  assert.ok(!(await readdir(root)).some(file => file.startsWith(".draft-")));
});
