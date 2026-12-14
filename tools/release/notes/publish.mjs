import { isDeepStrictEqual } from 'node:util';

import { validatePublication } from './feed.mjs';

/** @param {import('./feed.mjs').Publication} plan */
export async function publish(plan, store) {
  if (plan.publishable !== true) throw Error('This run is preview only. Review a full backfill first.');
  const current = await store.read();
  if (isDeepStrictEqual(current.feed, plan.feed)) return;
  if (current.head !== plan.base) throw Error('This preview is stale. Generate a new one.');
  if (!validatePublication(plan, current.feed)) throw Error('Invalid publication plan.');
  const existing = await store.list();
  const accounted = new Set((current.feed?.items ?? []).map(item => item._lantern.tag));
  for (const release of plan.releases) accounted.add(release.tag_name);
  for (const { tag_name } of existing) {
    if (/^prod-(?:history-)?[a-f0-9]{40}$/.test(tag_name) && !accounted.has(tag_name)) {
      throw Error('Recover unfinished publication ' + tag_name + ' with its original preview before continuing.');
    }
  }
  const missing = [];
  for (const release of plan.releases) {
    const { tag_name: tag, target_commitish: sha } = release;
    const target = await store.tag(tag);
    if (target && target !== sha) throw Error('Conflicting release tag ' + tag);
    const found = existing.find(item => item.tag_name === tag);
    if (!found) missing.push(release);
    else if (!target || found.draft || found.prerelease || found.name !== release.name ||
      found.body?.replaceAll('\r\n', '\n') !== release.body) throw Error('Release conflict for ' + tag);
  }
  if (plan.releases.length) {
    const checkManual = async () => {
      if (!/^manual-[1-9][0-9]*$/.test(await store.latest())) throw Error('Check the QA manual Latest release before continuing.');
    };
    await checkManual();
    for (const release of missing) await store.create(release);
    await checkManual();
  }
  // Commit last. A retry after an interrupted batch can reuse matching releases.
  await store.save(plan.feed, plan.base);
}
