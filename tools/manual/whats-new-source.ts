import { execFileSync } from "node:child_process";

type Pull = {
  title: string;
  body: string | null;
  state: string;
  merged: boolean;
  head: { sha: string };
  base: { sha: string };
  merge_commit_sha?: string;
};

function github(path: string) {
  return JSON.parse(execFileSync("gh", ["api", "repos/JesusFilm/lantern/" + path], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000,
  }));
}

function revision(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{40}$/.test(value)) throw Error("Missing PR revision.");
  return value;
}

// Never switch branches or run downloaded PR code. The engineer supplies a trusted checkout.
export async function readSource(pr: string, root: string, lookup: (path: string) => Pull = github) {
  let pull: Pull;
  try {
    pull = lookup("pulls/" + pr);
  } catch {
    throw Error("Cannot read Lantern PR #" + pr + ". Check the number and GitHub CLI authentication.");
  }
  if (!pull.merged && pull.state !== "open") throw Error("Select an open or merged Lantern PR.");
  const state = pull.merged ? "MERGED" : "OPEN";
  const source = revision(pull.merged ? pull.merge_commit_sha : pull.head.sha);
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024,
  });
  const paths = ["client", "shared", "server", "public", "index.html", "vite.config.ts", "tools/manual/content.ts"];
  let diff: string;
  let current: string;
  try {
    current = pull.merged ? revision(github("commits/main").sha) : source;
    if (pull.merged) git("merge-base", "--is-ancestor", source, current);
    git("diff", "--quiet", current, "--", ...paths);
    if (git("ls-files", "--others", "--exclude-standard", "--", ...paths)) throw Error();
    const range = pull.merged ? source + "^1.." + source : revision(pull.base.sha) + "..." + source;
    diff = git("diff", "--no-ext-diff", "--no-textconv", "-U0", range, "--", "client", ":(exclude)*.test.*");
  } catch {
    throw Error("Cannot verify checkout. Fetch and use the trusted " +
      (pull.merged ? "current main" : "PR head " + source) + " with clean product files and full history.");
  }
  const lines = diff.split("\n");
  const added = lines.filter(line => line.startsWith("+") && !line.startsWith("+++"));
  const removed = lines.filter(line => line.startsWith("-") && !line.startsWith("---"));
  return { title: pull.title, body: pull.body ?? "", state, revision: source, current, added, removed } as const;
}
