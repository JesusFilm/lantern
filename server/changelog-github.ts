import type {
  DiscoverPullRequests,
  PullRequestLookup,
} from './changelog-pr.js';
import type { PullLink } from '../shared/changelog.js';
import { signGitHubAppToken } from './github.js';
import { discoveryCache } from './changelog-discovery-cache.js';
import { installationRequests, GitHubRequestError } from './changelog-github-requests.js';

interface AppCredentials {
  appId: string;
  installationId: string;
  privateKey: string;
}
interface InstallationToken {
  token: string;
  expires_at: string;
}
interface Candidate {
  number: number;
  repository_url: string;
}
interface SearchPage {
  items: Candidate[];
  incomplete_results: boolean;
  total_count: number;
}
interface Commit {
  author: { login: string } | null;
  committer: { login: string } | null;
}
interface Pull {
  title: string;
  merged: boolean;
  merged_at: string | null;
  commits: number;
  user: { login: string } | null;
  base: { ref: string; repo: { default_branch: string } };
}

export function changelogGitHub(
  credentials: AppCredentials,
  transport: typeof fetch = fetch,
) {
  const searchPage = discoveryCache<SearchPage>(100, page => !page.incomplete_results);
  const pullDetails = discoveryCache<Pull>(3000);
  const contributors = discoveryCache<{ logins: Set<string>; complete: boolean }>(6000, page => page.complete);
  let token: InstallationToken | undefined;
  const send = installationRequests(transport);
  async function request<T>(
    path: string,
    bearer: string,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<T> {
    try { return await send<T>(path, bearer, signal, body); }
    catch (error) {
      if (error instanceof GitHubRequestError && error.status === 401 && token?.token === bearer) token = undefined;
      throw error;
    }
  }

  let pending: Promise<string> | undefined;
  async function issue() {
    const jwt = await signGitHubAppToken(credentials);
    const path = '/app/installations/' + credentials.installationId + '/access_tokens';
    const permissions = { pull_requests: 'read', metadata: 'read' };
    try {
      token = await request<InstallationToken>(path, jwt, AbortSignal.timeout(10000), {
        permissions: { ...permissions, issues: 'read' },
      });
    } catch (error) {
      // Older installations can still supply PR context while Issues access awaits approval.
      if (!(error instanceof GitHubRequestError && error.status === 422)) throw error;
      token = await request<InstallationToken>(path, jwt, AbortSignal.timeout(10000), { permissions });
    }
    if (!token?.token) throw new Error('GitHub credential unavailable');
    return token.token;
  }
  function authorize() {
    if (token && Date.parse(token.expires_at) > Date.now() + 60000)
      return Promise.resolve(token.token);
    return (pending ??= issue().finally(() => {
      pending = undefined;
    }));
  }
  function pullPath(repository: string, number: string) {
    if (
      !/^[\w.-]+$/.test(repository) ||
      /^\.{1,2}$/.test(repository) ||
      !/^[1-9]\d*$/.test(number)
    )
      throw new Error('Invalid pull request');
    return '/repos/JesusFilm/' + repository + '/pulls/' + number;
  }
  async function getPull(path: string, auth: string, signal: AbortSignal) {
    const pr = await request<Pull>(path, auth, signal);
    if (
      !pr.title?.trim() ||
      typeof pr.merged !== 'boolean' ||
      !pr.base?.ref ||
      !pr.base.repo?.default_branch
    )
      throw new Error('Incomplete pull request');
    // Keep only discovery and verification fields from GitHub's full PR response.
    return {
      title: pr.title, merged: pr.merged, merged_at: pr.merged_at, commits: pr.commits,
      user: pr.user ? { login: pr.user.login } : null,
      base: { ref: pr.base.ref, repo: { default_branch: pr.base.repo.default_branch } },
    };
  }
  const pullRequest: PullRequestLookup = async (repository, number) => {
    const auth = await authorize();
    const pr = await getPull(pullPath(repository, number), auth, AbortSignal.timeout(10000)).catch(error => {
      if (error instanceof GitHubRequestError && error.status === 404) return null;
      throw error;
    });
    if (!pr) return null;
    return {
      title: pr.title,
      merged: pr.merged,
      base: pr.base.ref,
      defaultBranch: pr.base.repo.default_branch,
    };
  };

  const discoverPullRequests: DiscoverPullRequests = async (
    username,
    week,
    timeZone,
    onPartialFailure,
  ) => {
    const signal = AbortSignal.timeout(30000);
    const auth = await authorize();
    const start = Date.parse(week),
      end = start + 7 * 86400000;
    const day = (instant: number) =>
      new Date(instant).toISOString().slice(0, 10);
    const localDay = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    // GitHub searches UTC dates. Include both boundary days before comparing local dates.
    const query =
      'org:JesusFilm is:pr is:merged merged:' +
      day(start - 86400000) +
      '..' +
      day(end);
    const links = new Map<string, PullLink>();
    const login = username.toLowerCase();
    let partial = false;
    let upstreamFailure = false;
    async function inspect(item: Candidate) {
      const repository =
        /^https:\/\/api\.github\.com\/repos\/JesusFilm\/([\w.-]+)$/i.exec(
          item.repository_url,
        )?.[1];
      if (!repository) throw new Error('Unexpected repository');
      const path = pullPath(repository, String(item.number));
      const pr = await pullDetails(path, () => getPull(path, auth, signal));
      const mergedAt = Date.parse(pr.merged_at ?? '');
      if (!pr.merged || pr.base.ref !== pr.base.repo.default_branch) return;
      const mergedDay = localDay.format(mergedAt);
      if (mergedDay < week || mergedDay >= day(end)) return;
      let matches = pr.user?.login.toLowerCase() === login;
      if (!Number.isInteger(pr.commits) || pr.commits < 0)
        throw new Error('Missing commit count');
      // GitHub exposes at most 250 commits through the read-only PR interface.
      for (
        let offset = 0;
        !matches && offset < Math.min(pr.commits, 250);
        offset += 100
      ) {
        const url = path + '/commits?per_page=100&page=' + (1 + offset / 100);
        const page = await contributors(url, async () => {
          const commits = await request<Commit[]>(url, auth, signal);
          const logins = new Set<string>();
          for (const { author, committer } of commits) {
            if (author) logins.add(author.login.toLowerCase());
            if (committer) logins.add(committer.login.toLowerCase());
          }
          return { logins, complete: commits.length >= Math.min(100, pr.commits - offset, 250 - offset) };
        });
        matches = page.logins.has(login);
        if (!matches && !page.complete) partial = true;
      }
      if (!matches && pr.commits > 250) partial = true;
      if (matches)
        return {
          url:
            'https://github.com/JesusFilm/' +
            repository +
            '/pull/' +
            item.number,
          title: pr.title,
        };
    }
    try {
      for (let page = 1; page <= 10; page++) {
        const params = new URLSearchParams({
          q: query,
          per_page: '100',
          page: String(page),
          sort: 'created',
          order: 'asc',
        });
        const path = '/search/issues?' + params;
        const batch = await searchPage(path, async () => {
          const result = await request<SearchPage>(path, auth, signal);
          const items = result.items.map(({ number, repository_url }) => ({ number, repository_url }));
          return { items, total_count: result.total_count, incomplete_results: result.incomplete_results
            || items.length < Math.min(100, result.total_count - (page - 1) * 100) };
        });
        partial ||= batch.incomplete_results || batch.total_count > 1000;
        for (let i = 0; i < batch.items.length; i += 5) {
          signal.throwIfAborted();
          const results = await Promise.allSettled(
            batch.items.slice(i, i + 5).map(inspect),
          );
          for (const result of results) {
            if (result.status === 'rejected') {
              partial = true;
              if (!(result.reason instanceof GitHubRequestError && result.reason.status === 404)) upstreamFailure = true;
            } else if (result.value) links.set(result.value.url, result.value);
          }
        }
        if (page * 100 >= batch.total_count) break;
        if (batch.items.length < 100) {
          partial = true;
          break;
        }
      }
    } catch {
      if (!links.size) return { status: 'unavailable', links: [] };
      upstreamFailure = true;
      partial = true;
    }
    if (upstreamFailure) onPartialFailure?.();
    return {
      status: partial ? 'partial' : 'complete',
      links: [...links.values()],
    };
  };
  async function pullContext(url: string) {
    const match = /^https:\/\/github\.com\/JesusFilm\/([\w.-]+)\/pull\/(\d+)$/i.exec(url);
    if (!match) throw new Error('Invalid discovered PR');
    const path = pullPath(match[1]!, match[2]!);
    const auth = await authorize(), signal = AbortSignal.timeout(15000);
    const pr = await request<{body:string|null; base:{repo:{description:string|null}}}>(path,auth,signal);
    const body = pr.body ?? '';
    const numbers = [...new Set(Array.from(body.matchAll(/(?:^|\s)#([1-9]\d*)\b/g), m => m[1]!))];
    for (const ref of body.matchAll(/https:\/\/github\.com\/JesusFilm\/([\w.-]+)\/issues\/([1-9]\d*)\b/gi)) {
      if (ref[1]!.toLowerCase() === match[1]!.toLowerCase() && !numbers.includes(ref[2]!)) numbers.push(ref[2]!);
    }
    let partial = numbers.length > 10 || body.length > 8000;
    const issues = await Promise.all(numbers.slice(0,10).map(async number => {
      try {
        const issue = await request<{title:string; body:string|null}>(path.replace(/\/pulls\/\d+$/, '/issues/'+number),auth,signal);
        if ((issue.body?.length ?? 0) > 4000) partial = true;
        return issue.title+'\n'+(issue.body??'').slice(0,4000);
      } catch { partial=true; return ''; }
    }));
    return {body:body.slice(0,8000),project:pr.base.repo.description??'',issues:issues.filter(Boolean),partial};
  }
  return { pullRequest, discoverPullRequests, pullContext };
}
