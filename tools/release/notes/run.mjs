import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { github, readHistory } from './github.mjs';
import { feedStore } from './store.mjs';
import { approvedArtifact, artifactName, prepare, reviewSummary } from './workflow.mjs';
import { publish } from './publish.mjs';
import { repository } from './history.mjs';

const env = process.env;
const store = feedStore();
const output = env.NOTES_OUTPUT || 'output/release-notes';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 << 20 }).trim();
const attempt = env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT;

async function generate(mode) {
  if (!['preview', 'backfill'].includes(mode)) throw Error('Choose preview or backfill.');
  if (git('rev-parse', '--is-shallow-repository') === 'true') throw Error('Full main history is required.');
  const { qwen } = await import('./qwen.mjs');
  const current = store.read();
  const main = git('rev-list', '--first-parent', '--reverse', 'HEAD').split('\n');
  const source = await readHistory({ main, cursor: current.feed?._lantern.cursor, recent: !current.feed && mode === 'preview' });
  const plan = await prepare(source, current, mode, {
    files: sha => git('diff', '--name-only', sha + '^', sha, '--').split('\n'),
    ask: qwen(),
  });
  const summary = reviewSummary(plan, env.GITHUB_RUN_ID ? attempt : undefined);
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'plan.json'), JSON.stringify(plan, null, 2));
  writeFileSync(join(output, 'feed.json'), JSON.stringify(plan.feed, null, 2) + '\n');
  writeFileSync(join(output, 'preview.md'), summary);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, 'automatic=' + plan.automatic + '\n');
  console.log('Prepared %d releases and %d feed items.', plan.releases.length, plan.feed.items.length);
}

async function publishPreview() {
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main') throw Error('Publish from main only.');
  const automatic = env.GITHUB_EVENT_NAME === 'workflow_run';
  const approval = automatic ? attempt : env.PREVIEW_REFERENCE;
  if (!/^[1-9]\d*-[1-9]\d*$/.test(approval ?? '')) throw Error('Expected a preview run ID and attempt.');
  const [id, number] = approval.split('-');
  let name = artifactName(attempt);
  if (!automatic) {
    const path = 'actions/runs/' + id + '/attempts/' + number;
    const [run] = await github(path);
    const jobs = run.conclusion === 'success' ? [] : (await github(path + '/jobs')).flatMap(page => page.jobs);
    name = approvedArtifact(run, approval, jobs);
  }
  execFileSync('gh', ['run', 'download', id, '--repo', repository, '--name', name, '--dir', output], { stdio: 'pipe' });
  const plan = JSON.parse(readFileSync(join(output, 'plan.json'), 'utf8'));
  if (automatic && (!plan.base || !plan.automatic || plan.rollbacks.length || env.AUTO_PUBLISH !== 'true')) throw Error('Automatic publishing is disabled.');
  await publish(plan, store);
  console.log('Release feed is up to date.');
}

try {
  const mode = process.argv[2] || 'preview';
  if (mode === 'publish') await publishPreview();
  else await generate(mode);
} catch (error) {
  // Subprocess errors can contain credentials, repository data or raw provider responses.
  console.error(error.code || error instanceof SyntaxError ? 'Release notes failed. Check GitHub access, history and provider settings.' : error.message);
  process.exitCode = 1;
}
