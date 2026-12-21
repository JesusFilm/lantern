import { lstat, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { expect } from "@playwright/test";
import { chapters } from "./content.js";
import { isSupplied, type Shot, type Slide } from "./manual.js";
import { captureMedia } from "./whats-new.js";
import { readSource } from "./whats-new-source.js";

type Source = {
  revision: string;
  current?: string;
  state: "OPEN" | "MERGED";
  title: string;
  body: string;
  added: string[];
  removed?: string[];
};

type Feature = Extract<Slide, { kind: "feature" }>;
type Match = { slide: Feature; shot: Shot; label: string; summary: string };

function namedControls(slide: Feature) {
  return Array.from(slide.tryIt.join(" ").matchAll(/\*\*([^*]+)\*\*/g), m => m[1]!);
}

function normalize(text: string) {
  return text.toLowerCase().replaceAll("’", "'").replace(/[^a-z0-9']+/g, " ").trim();
}

// PR text is evidence for selecting a workflow, never public copy or executable instructions.
function selectWorkflow(source: Source): Match {
  const matches: Match[] = [];
  const description = " " + normalize(source.title + "\n" + source.body) + " ";
  for (const slide of chapters.flatMap(chapter => chapter.slides)) {
    if (slide.kind !== "feature" || !slide.roles.includes("Member")) continue;
    const summary = slide.summary.split(/(?<=\.)\s+/)
      .filter(sentence => !/\b(flags?|staging|production|pilot only)\b/i.test(sentence))
      .join(" ").replaceAll("**", "");
    if (!summary) continue;
    const labels = [slide.title, ...namedControls(slide)];
    const label = labels.find(text => {
      const phrase = normalize(text).replace(/ in lantern$/, "");
      if (phrase.length < 5 || !description.includes(" " + phrase + " ")) return false;
      const renders = (line: string) => line.includes(">" + text + "<") || line.includes('aria-label="' + text + '"');
      return source.added.some(renders) && !source.removed?.some(renders);
    });
    if (!label) continue;
    const shots = slide.shots.filter((s): s is Shot => !isSupplied(s) && s.persona === "member" &&
      s.mode?.kind !== "frames" && !s.guidance && !s.objectiveIdeas && !s.publishing);
    const shot = shots.find(s => s.caption.toLowerCase().includes(label.toLowerCase())) ?? shots[0];
    if (shot) matches.push({ slide, shot, label, summary });
  }
  if (matches.length !== 1) throw new Error("Cannot verify one current member workflow. Review the PR and QA scenes.");
  return matches[0]!;
}

export async function generateAnnouncement(args: string[], root: string, load: (pr: string) => Promise<Source>) {
  const { values: { pr, date = new Date().toLocaleDateString("sv-SE") } } = parseArgs({
    args, options: { pr: { type: "string" }, date: { type: "string" } },
  });
  if (!pr || !/^[1-9]\d*$/.test(pr)) throw new Error("Usage: npm run whats-new:generate -- --pr NUMBER [--date YYYY-MM-DD]");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date) throw Error("Choose a valid calendar date (YYYY-MM-DD).");
  const id = "pr-" + pr;
  const directory = join(root, "whats-new");
  if (!(await lstat(directory)).isDirectory()) throw new Error("Unsafe announcement directory.");
  if ((await readdir(directory)).includes(id)) throw new Error(id + " already exists. Review it manually.");
  const source = await load(pr);
  const match = selectWorkflow(source);
  const { shot, label } = match;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(shot.id)) throw Error("Unsafe screenshot name.");
  let alt = match.slide.title + " — " + shot.caption;
  const scene: Shot = {
    ...shot, highlight: undefined,
    act: async (page, ids) => {
      await shot.act?.(page, ids);
      await expect(shot.ready(page)).toBeVisible();
      const control = page.getByText(label, { exact: true }).or(page.getByLabel(label, { exact: true })).first();
      await expect(control).toBeVisible();
      await expect(control).toBeInViewport();
      const group = page.getByRole("group", { name: label, exact: true });
      if (await group.count() === 1) {
        const choices = [];
        for (const name of namedControls(match.slide)) {
          if (await group.getByText(name, { exact: true }).isVisible()) choices.push(name);
        }
        if (choices.length) alt = label + " options include " + choices.join(", ") + ".";
      }
    },
  };
  const assets = await captureMedia([scene]).catch(cause => {
    throw Error("Review the current UI and capture setup for " + shot.id + ". Could not verify " + label + ".", { cause });
  });
  const brief = {
    pr: { number: Number(pr), state: source.state, revision: source.revision },
    uiRevision: source.current ?? source.revision,
    date,
    control: label,
    qa: { title: match.slide.title, summary: match.summary, steps: match.slide.tryIt },
    destination: typeof shot.path === "string" && /^\/\?page=[a-z-]+$/.test(shot.path) ? shot.path : undefined,
    screenshot: { file: shot.id + ".webp", description: alt },
  };
  const output = await mkdtemp(join(tmpdir(), "lantern-brief-"));
  try {
    await writeFile(join(output, brief.screenshot.file), assets.get(brief.screenshot.file)!);
    await writeFile(join(output, "brief.json"), JSON.stringify(brief, null, 2) + "\n");
    return output;
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.main) {
  try {
    const root = process.cwd();
    const output = await generateAnnouncement(process.argv.slice(2), root, pr => readSource(pr, root));
    console.log("Review brief.json and the screenshot in", output);
    console.log("Write original copy using docs/development/whats-new.md, then run npm run whats-new:check.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Brief generation failed.");
    process.exitCode = 1;
  }
}
