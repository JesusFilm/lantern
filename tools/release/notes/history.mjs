export const repository = 'JesusFilm/lantern';
export const home = 'https://github.com/' + repository;

function verify({ run, artifact, evidence }) {
  const attempt = run.run_attempt ?? 1;
  const name = 'production-evidence-' + evidence?.sha;
  if (run.repository.full_name !== repository || run.path !== '.github/workflows/promote.yml' ||
      run.head_branch !== 'main' || !['workflow_run', 'workflow_dispatch'].includes(run.event) ||
      run.status !== 'completed' || run.conclusion !== 'success' ||
      !artifact || artifact.expired || artifact.workflow_run.id !== run.id ||
      !(artifact.created_at >= run.run_started_at && artifact.created_at <= run.updated_at) ||
      !evidence || String(evidence.runId) !== String(run.id) || evidence.target !== 'production' ||
      evidence.readiness !== 'passed' || !evidence.deployment || !/^[0-9a-f]{40}$/.test(evidence.sha) ||
      (artifact.name !== name && artifact.name !== name + '-attempt-' + attempt)) {
    throw new Error('Invalid production evidence for run ' + run.id);
  }
  return { run: run.id, attempt, sha: evidence.sha, at: artifact.created_at };
}

export function changesSince({ main, deliveries, pulls }, cursor) {
  const merged = new Map(pulls.filter(p => p.state === 'MERGED' && p.baseRefName === 'main')
    .map(p => [p.mergeCommit.oid, p]));
  let position = cursor ? main.indexOf(cursor.sha) : -1;
  if (cursor && position < 0) throw new Error('Previous deployment missing from main history.');
  const changes = [], rollbacks = [];
  let rolledBack = false;
  for (const deployment of deliveries.map(verify).sort((x, y) => x.at.localeCompare(y.at))) {
    if (cursor && deployment.at <= cursor.at) continue;
    const end = main.indexOf(deployment.sha);
    if (end < 0) throw new Error('Deployment missing from main history.');
    // Keep the furthest verified commit so a recovery cannot re-credit old PRs.
    rolledBack = end < position;
    if (rolledBack) {
      rollbacks.push(deployment.run);
      continue;
    }
    for (const sha of main.slice(position + 1, end + 1)) {
      const pr = merged.get(sha);
      // The original foundation includes direct commits before the first production run.
      if (!pr && !cursor) continue;
      if (!pr || !pr.mergedAt || pr.mergedAt > deployment.at) throw new Error('Review unmatched commit ' + sha);
      changes.push({ ...pr, deployment });
    }
    position = end;
    cursor = deployment;
  }
  if (rolledBack) throw new Error('Production rollback still active. Retry after recovery.');
  return { changes, cursor, rollbacks };
}
