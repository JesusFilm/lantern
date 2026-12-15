import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCatalogue } from "../../server/whats-new-catalogue.js";
import { watch } from "node:fs";
import { readSource } from "./whats-new-source.js";
import { generateAnnouncement } from "./whats-new-generate.js";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "lantern-pr-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "whats-new"));
  await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { "whats-new:check": "node --import tsx server/check-whats-new.ts" } }));
  for (const name of ["server", "node_modules"]) await symlink(join(process.cwd(), name), join(root, name));
  return root;
}

const appearance = {
  revision: "a".repeat(40), state: "MERGED" as const,
  title: "Add appearance settings and align department lists",
  body: "Choose Light, Dark and System in Account. Internal notes person@example.test",
  added: ['<h2>Appearance</h2>'],
};

test("a past PR uses current fictional controls, preserves its chosen date and refuses a rerun", async t => {
  const root = await fixture(t);
  const created: string[] = [];
  const watcher = watch(root, (_, file) => { if (file) created.push(file); });
  t.after(() => watcher.close());
  const args = ["--pr", "78", "--date", "2027-03-02"];
  const report = await generateAnnouncement(args, root, async () => appearance);
  const [entry] = await buildCatalogue(join(root, "whats-new"));
  assert.equal(entry!.id, "pr-78");
  assert.equal(entry!.date, "2027-03-02");
  assert.match(entry!.summary, /Light, Dark or System/);
  assert.equal(entry!.action?.url, "/?page=account");
  assert.match(entry!.images[0]!.alt, /Appearance/);
  assert.match(entry!.images[0]!.alt, /Light.*Dark.*System/);
  assert.doesNotMatch(JSON.stringify(entry), /example.test|①|department lists/);
  assert.match(report, /a{40}/);
  const image = join(root, "whats-new/pr-78/account-appearance.webp");
  const before = await readFile(image);
  await assert.rejects(generateAnnouncement(args, root, async () => appearance), /exists/);
  assert.deepEqual(await readFile(image), before);
  assert.ok(!created.some(file => file.startsWith(".draft-")), "staged images must stay outside the dev server root");
});


test("open PR uses only the reviewed local head and exercises the proposed UI", async t => {
  const root = await fixture(t);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  const commit = () => {
    git("add", "client", "server");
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
  assert.match(report, new RegExp("OPEN PR #412 at " + head));
  const [draft] = await buildCatalogue(join(root, "whats-new"));
  assert.equal(draft!.id, "pr-412");
  assert.equal(draft!.images[0]!.filename, "whats-new.webp");
  assert.doesNotMatch(draft!.summary, /flag/);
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
