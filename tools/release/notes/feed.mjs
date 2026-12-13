import { changesSince, home, repository } from './history.mjs';
import { draftNotes, released } from './draft.mjs';

const releaseDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', dateStyle: 'short' });
const pullUrl = number => home + '/pull/' + number;

function feedItem({ prs, deployment, text }) {
  const id = pullUrl(prs[0]);
  return {
    id, url: id, content_text: text, date_published: deployment.at,
    _lantern: { prs, sha: deployment.sha, evidence_url: home + '/actions/runs/' + deployment.run },
  };
}

function release(tag, sha, items) {
  const body = items.map(item => {
    const links = item._lantern.prs.map(n => '[#' + n + '](' + pullUrl(n) + ')');
    return '- ' + item.content_text + ' ' + links.join(' ');
  }).join('\n');
  return {
    tag_name: tag, target_commitish: sha, make_latest: 'false', generate_release_notes: false,
    name: 'Lantern · ' + (tag.startsWith('prod-history-') ? 'Release history' : releaseDate.format(new Date(items[0].date_published))),
    body,
  };
}

export async function preview(source, previous, options) {
  const prior = previous?._lantern;
  const { cursor, changes } = changesSince(source, prior?.cursor);
  if (!cursor) throw Error('No verified production deployment.');
  const pending = [], enabled = new Set();
  for (const entry of prior?.pending ?? []) {
    const pr = source.pulls.find(p => p.number === entry.number);
    if (!pr) throw Error('Missing pending PR ' + entry.number);
    if (released(pr, source.issues) || pr.labels.some(l => ['skip-release', 'release-note-approved'].includes(l.name))) {
      enabled.add(pr.number);
      changes.push({ ...pr, deployment: entry.deployment });
    } else pending.push(entry);
  }
  const { notes, skipped, held } = await draftNotes(changes, { ...options, issues: source.issues });
  const items = notes.map(feedItem).reverse().sort((a, b) => b.date_published.localeCompare(a.date_published));
  const groups = new Map();
  for (const item of items) {
    const { prs, sha } = item._lantern;
    let tag = 'prod-' + sha;
    if (!prior) tag = 'prod-history-' + cursor.sha;
    else if (enabled.has(prs[0])) {
      tag = 'prod-enabled-' + prs[0];
      item.date_published = options.now ?? new Date().toISOString();
    }
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push(item);
  }
  const releases = Array.from(groups, ([tag, group]) => release(tag,
    !prior || tag.startsWith('prod-enabled-') ? cursor.sha : group[0]._lantern.sha, group));
  const feed = {
    version: 'https://jsonfeed.org/version/1.1', title: 'Lantern release notes',
    home_page_url: home + '/releases',
    feed_url: 'https://raw.githubusercontent.com/' + repository + '/release-feed/feed.json',
    items: [...items, ...(previous?.items ?? [])].sort((a, b) => b.date_published.localeCompare(a.date_published)),
    _lantern: { cursor, pending: [...pending, ...held] },
  };
  return { feed, releases, skipped };
}
