import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { repository } from './history.mjs';

const execute = promisify(execFile);
const options = { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 };

export async function github(path) {
  const { stdout } = await execute('gh', ['api', '--paginate', '--slurp', 'repos/' + repository + '/' + path], options);
  return JSON.parse(stdout);
}

async function evidence(artifact) {
  if (artifact.expired || !Number.isSafeInteger(artifact.id)) throw Error('Expired or invalid production evidence.');
  const { stdout } = await execute('gh', ['api', 'repos/' + repository + '/actions/artifacts/' + artifact.id + '/zip'],
    { encoding: 'buffer', timeout: 30_000, maxBuffer: 128_000 });
  // Read only the named JSON entry. Never extract artifact files into the checkout.
  const script = "import sys,io,zipfile; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); sys.stdout.buffer.write(z.open('production-evidence.json').read(32001))";
  return JSON.parse(execFileSync('python3', ['-c', script], { input: stdout, maxBuffer: 32_000 }));
}

export async function readHistory({ api = github, download = evidence, main, cursor, recent = false }) {
  const pages = await api('actions/workflows/promote.yml/runs?per_page=100');
  const runs = pages.flatMap(p => p.workflow_runs).filter(run => run.conclusion === 'success' &&
    (!cursor || (run.id !== cursor.run && run.updated_at > cursor.at)));
  const artifacts = (await api('actions/artifacts?per_page=100')).flatMap(p => p.artifacts)
    .filter(a => a.name.startsWith('production-evidence-'));
  const candidates = (recent ? runs.sort((x, y) => y.updated_at.localeCompare(x.updated_at)).slice(0, 2) : runs)
    .map(run => {
      const matches = artifacts.filter(a => a.workflow_run.id === run.id);
      if (matches.length !== 1) throw Error('Missing or ambiguous evidence for run ' + run.id);
      return { run, artifact: matches[0] };
    });
  const deliveries = [];
  for (let start = 0; start < candidates.length; start += 4) {
    deliveries.push(...await Promise.all(candidates.slice(start, start + 4).map(async pair =>
      ({ ...pair, evidence: await download(pair.artifact) }))));
  }
  const pulls = (await api('pulls?state=closed&base=main&per_page=100')).flat()
    .filter(p => p.merged_at)
    .map(p => ({ number: p.number, title: p.title, body: p.body ?? '', labels: p.labels,
      baseRefName: p.base.ref, state: 'MERGED', mergeCommit: { oid: p.merge_commit_sha }, mergedAt: p.merged_at }));
  const issues = (await api('issues?state=all&per_page=100')).flat().filter(i => !i.pull_request);
  return { main, deliveries, pulls, issues };
}
