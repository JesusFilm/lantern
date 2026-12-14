import { changesSince, repository } from './history.mjs';
import { preview } from './feed.mjs';

export async function prepare(source, current, mode, options) {
  const backfill = mode === 'backfill';
  if (backfill && current.feed) throw Error('Feed already initialized. Use preview to catch up.');
  let previous = current.feed;
  if (!previous && !backfill) {
    // Preview just the latest production interval until the full archive has been reviewed.
    const sorted = source.deliveries.toSorted((a, b) => a.artifact.created_at.localeCompare(b.artifact.created_at));
    if (sorted.length < 2) throw Error('Need two deployments to preview. Run backfill first.');
    const { cursor } = changesSince({ ...source, deliveries: sorted.slice(-2, -1) });
    previous = { items: [], _lantern: { cursor } };
  }
  const plan = await preview(source, previous, options);
  const automatic = Boolean(current.feed) && !plan.rollbacks.length;
  return { ...plan, base: current.head, publishable: backfill || Boolean(current.feed), automatic };
}

export const artifactName = reference => 'lantern-notes-' + reference;

export function approvedArtifact(run, approval, jobs = []) {
  const recovered = run.event === 'workflow_run' && ['failure', 'cancelled'].includes(run.conclusion) &&
    jobs.some(job => job.run_id === run.id && job.run_attempt === run.run_attempt &&
      job.name === 'preview' && job.conclusion === 'success');
  if (run.repository.full_name !== repository || run.head_repository.full_name !== repository ||
      run.path !== '.github/workflows/release-notes.yml' || run.head_branch !== 'main' ||
      !['workflow_dispatch', 'workflow_run'].includes(run.event) || (!recovered && run.conclusion !== 'success') ||
      run.status !== 'completed' || approval !== run.id + '-' + run.run_attempt) {
    throw Error('Expected a trusted preview run and attempt.');
  }
  return artifactName(approval);
}

export function reviewSummary(plan, reference) {
  const links = numbers => numbers.map(n => '[#' + n + '](https://github.com/' + repository + '/pull/' + n + ')').join(', ') || 'none';
  return [
    '# Lantern release notes preview', '',
    ...(plan.rollbacks.length ? ['Review recovered rollback runs before publication — ' + plan.rollbacks.join(', '), ''] : []),
    ...plan.releases.flatMap(r => ['## ' + r.name, '', r.body, '']),
    'Skipped — ' + links(plan.skipped), '',
    !reference ? 'Local preview only.' : plan.publishable ? 'Preview reference for publication — ' + reference :
      'Preview only. Review the initial backfill before publishing.',
    '',
  ].join('\n');
}
