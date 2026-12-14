import { changesSince, home, repository } from './history.mjs';
import { draftNotes } from './draft.mjs';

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
  const { notes, skipped } = await draftNotes(changes, { ...options, issues: source.issues });
  const items = notes.map(feedItem).reverse().sort((a, b) => b.date_published.localeCompare(a.date_published));
  const groups = Map.groupBy(items, item => prior ? item._lantern.sha : cursor.sha);
  const releases = Array.from(groups, ([sha, group]) =>
    release((prior ? 'prod-' : 'prod-history-') + sha, sha, group));
  const feed = {
    version: 'https://jsonfeed.org/version/1.1', title: 'Lantern release notes',
    home_page_url: home + '/releases',
    feed_url: 'https://raw.githubusercontent.com/' + repository + '/release-feed/feed.json',
    items: [...items, ...(previous?.items ?? [])].sort((a, b) => b.date_published.localeCompare(a.date_published)),
    _lantern: { cursor },
  };
  return { feed, releases, skipped };
}
