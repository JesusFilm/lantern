import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("PR paths select the guided and weekly-history live gates independently", () => {
  const script = fileURLToPath(new URL("./benchmark-scope.mjs", import.meta.url));
  function scope(...paths: string[]) {
    return execFileSync(process.execPath, [script], { encoding: "utf8", input: paths.join("\0") + "\0" }).trim();
  }
  for (const path of [
    "server/weekly-history-synthesis.ts", "server/weekly.ts", "server/weekly-http.ts", "shared/weekly-lookback.ts",
    "client/workspace/WeeklyLookback.tsx", "tools/weekly-history-prototype/trial-objective-ideas.ts",
    "tools/weekly-history-prototype/objective-idea-scenarios.ts", "tools/coach-eval/weekly-history.test.ts",
  ]) assert.equal(scope(path), "guided=false\nweekly=true", path);
  for (const path of ["server/coach-prompt.ts", "tools/coach-eval/benchmark.ts", "tools/coach-eval/gate.json"]) {
    assert.equal(scope(path), "guided=true\nweekly=false", path);
  }
  for (const path of [".github/workflows/coach-benchmark.yml", "server/coach-provider.ts", "tools/coach-eval/benchmark-scope.mjs"]) {
    assert.equal(scope(path), "guided=true\nweekly=true", path);
  }
  assert.equal(scope("server/coach-turn.ts", "server/weekly-history-synthesis.ts"), "guided=true\nweekly=true");
  assert.equal(scope("docs/PRD.md"), "guided=false\nweekly=false");
});
