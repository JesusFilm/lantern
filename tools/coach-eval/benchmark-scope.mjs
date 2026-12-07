import { readFileSync } from "node:fs";

// CI supplies git diff --no-renames --name-only -z, including deleted paths.
const paths = readFileSync(0, "utf8").split("\0");
const sharedInputs = new Set([
  ".github/workflows/coach-benchmark.yml",
  "tools/coach-eval/benchmark-scope.mjs",
  "tools/coach-eval/env.ts",
  "server/coach-provider.ts",
  "shared/coach.ts",
  "shared/focus.ts",
  "client/workspace/ObjectiveEditor.tsx",
]);
const weeklyCheckerTest = "tools/coach-eval/weekly-history.test.ts";
const guided = paths.some(path =>
  sharedInputs.has(path) ||
  (path.startsWith("tools/coach-eval/") && path !== weeklyCheckerTest) ||
  /^server\/(coach-(turn|prompt|guidance|contract)|guide-content|synthetic-direction|local-initiatives)\.ts$/.test(path) ||
  /^shared\/(direction|guide)\.ts$/.test(path)
);
const weekly = paths.some(path =>
  sharedInputs.has(path) || path === weeklyCheckerTest ||
  /^tools\/weekly-history-prototype\/(trial-objective-ideas(\.test)?|objective-idea-scenarios)\.ts$/.test(path) ||
  /^server\/(weekly-history-synthesis|weekly-http|weekly|coach-admission|coach-test-support|slack-preferences)\.ts$/.test(path) ||
  /^shared\/weekly(-lookback)?\.ts$/.test(path) ||
  path === "client/workspace/WeeklyLookback.tsx"
);
console.log("guided=" + guided);
console.log("weekly=" + weekly);
