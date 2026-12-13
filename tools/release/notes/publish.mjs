import { isDeepStrictEqual } from 'node:util';

export async function publish(plan, store) {
  if (plan.publishable !== true) throw Error('This run is preview only. Review a full backfill first.');
  const current = await store.read();
  if (isDeepStrictEqual(current.feed, plan.feed)) return;
  if (current.head !== plan.base) throw Error('This preview is stale. Generate a new one.');
  const existing = await store.list();
  const missing = [];
  for (const release of plan.releases) {
    const { tag_name: tag, target_commitish: sha } = release;
    if (!/^prod-(?:enabled-[1-9]\d*|(?:history-)?[a-f0-9]{40})$/.test(tag) ||
        !/^[a-f0-9]{40}$/.test(sha) || release.make_latest !== 'false') throw Error('Unexpected release target.');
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
