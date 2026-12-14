import { execFileSync } from 'node:child_process';
import { github } from './github.mjs';
import { repository } from './history.mjs';

const branch = 'refs/heads/release-feed';

// Use a one-file tree with no checkout or index changes on the runner.
export function feedStore(cwd = process.cwd()) {
  function run(command, args, input) {
    return execFileSync(command, args, {
      cwd, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000, maxBuffer: 16 << 20,
    }).trim();
  }
  function remote(ref) {
    // Annotated and signed tags advertise their target commit as ref^{}.
    const peeled = ref + '^{}';
    const lines = run('git', ['ls-remote', 'origin', ref, peeled]).split('\n');
    const refs = new Map(lines.map(line => line.split('\t').reverse()));
    return refs.get(peeled) ?? refs.get(ref) ?? '';
  }
  return {
    read() {
      const head = remote(branch);
      if (!head) return { head: null, feed: null };
      run('git', ['fetch', '--no-tags', 'origin', branch]);
      const feed = JSON.parse(run('git', ['show', head + ':feed.json']));
      if (!feed._lantern?.cursor || !Array.isArray(feed.items)) throw Error('Invalid release-feed branch.');
      return { head, feed };
    },
    save(feed, base) {
      const blob = run('git', ['hash-object', '-w', '--stdin'], JSON.stringify(feed, null, 2) + '\n');
      const tree = run('git', ['mktree'], '100644 blob ' + blob + '\tfeed.json\n');
      const commit = run('git', ['-c', 'user.name=github-actions[bot]', '-c',
        'user.email=41898282+github-actions[bot]@users.noreply.github.com',
        'commit-tree', tree, ...(base ? ['-p', base] : []), '-m', 'Update Lantern release feed']);
      run('git', ['push', 'origin', commit + ':' + branch]);
    },
    latest: async () => (await github('releases/latest'))[0].tag_name,
    list: async () => (await github('releases?per_page=100')).flat(),
    tag: name => remote('refs/tags/' + name),
    create: release => run('gh', ['api', '--method', 'POST', 'repos/' + repository + '/releases', '--input', '-'],
      JSON.stringify(release)),
  };
}
