import { changesSince, home, repository } from './history.mjs';
import { isDeepStrictEqual } from 'node:util';
import { draftNotes, validText } from './draft.mjs';

const releaseDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', dateStyle: 'short' });
/** @typedef {{sha: string, run: number, attempt: number, at: string}} Deployment */
/** @typedef {{prs: number[], text: string, deployment: Deployment}} Note */
/** @typedef {{base: string|null, publishable: boolean, automatic: boolean} & Awaited<ReturnType<typeof preview>>} Publication */
const pullUrl = number => home + '/pull/' + number;

function feedItem({ prs, deployment, text }) {
  const id = pullUrl(prs[0]);
  return {
    id, url: id, content_text: text, date_published: deployment.at,
    _lantern: { prs, sha: deployment.sha, attempt: deployment.attempt, evidence_url: home + '/actions/runs/' + deployment.run },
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
  const { cursor, changes, rollbacks } = changesSince(source, previous?._lantern.cursor);
  if (!cursor) throw Error('No verified production deployment.');
  const { notes, skipped } = await draftNotes(changes, { ...options, issues: source.issues });
  // Preserve the verified source inventory separately from the model output.
  // The writer can then check coverage without re-running Qwen or reading newer PRs.
  const excluded = new Set(skipped);
  const included = changes.filter(pr => !excluded.has(pr.number)).map(pr => [pr.number, pr.deployment]);
  const inventory = structuredClone({ cursor, rollbacks, skipped, included: Object.fromEntries(included) });
  return { ...project(previous, cursor, notes.reverse()), skipped, rollbacks, inventory };
}

/** @param {Deployment} cursor @param {Note[]} notes */
function project(previous, cursor, notes) {
  const prior = previous?._lantern;
  const items = notes.map(feedItem).sort((a, b) => b.date_published.localeCompare(a.date_published));
  const groups = Map.groupBy(items, item => prior ? item._lantern.sha : cursor.sha);
  const releases = Array.from(groups, ([sha, group]) => {
    const tag = (prior ? 'prod-' : 'prod-history-') + sha;
    for (const item of group) item._lantern.tag = tag;
    return release(tag, sha, group);
  });
  const feed = {
    version: 'https://jsonfeed.org/version/1.1', title: 'Lantern release notes',
    home_page_url: home + '/releases',
    feed_url: 'https://raw.githubusercontent.com/' + repository + '/release-feed/feed.json',
    items: [...items, ...(previous?.items ?? [])].sort((a, b) => b.date_published.localeCompare(a.date_published)),
    _lantern: { cursor },
  };
  return { feed, releases };
}

const positiveId = n => Number.isSafeInteger(n) && n > 0;
function validDeployment({ sha, run, attempt, at }) {
  return typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha) && positiveId(run) && positiveId(attempt) &&
    typeof at === 'string' && Number.isFinite(Date.parse(at)) && at.endsWith('Z');
}

// Only the new notes may extend the stored history. Rebuild every URL, tag and
// release payload instead of trusting the artifact's write parameters.
export function validatePublication({ feed, releases, inventory, skipped, rollbacks }, previous) {
  try {
    const cursor = feed._lantern.cursor;
    const prior = previous?._lantern.cursor;
    if (!validDeployment(cursor) || (prior && cursor.at < prior.at)) return false;
    const added = feed.items.length - (previous?.items.length ?? 0);
    if (added < 0) return false;
    const seen = new Set(previous?.items.flatMap(i => i._lantern.prs));
    const notes = [], included = {};
    for (const item of feed.items.slice(0, added)) {
      const { prs, sha, attempt, evidence_url } = item._lantern;
      const deployment = { sha, attempt, at: item.date_published, run: Number(evidence_url.split('/').at(-1)) };
      if (!validText(item.content_text) || !Array.isArray(prs) || !prs.length || !validDeployment(deployment) ||
          deployment.at > cursor.at || (prior && deployment.at <= prior.at)) return false;
      for (const n of prs) {
        if (!positiveId(n) || seen.has(n)) return false;
        seen.add(n);
        included[n] = deployment;
      }
      notes.push({ prs, text: item.content_text, deployment });
    }
    return isDeepStrictEqual(inventory, { cursor, rollbacks, skipped, included }) &&
      isDeepStrictEqual({ feed, releases }, project(previous, cursor, notes));
  } catch {
    return false;
  }
}
