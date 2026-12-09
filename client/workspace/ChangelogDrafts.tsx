import { ProductDialog } from './ChangelogProductDialog.js';
import { useEffect, useRef, useState } from 'react';
import {
  changeTypes,
  type EntryDraft,
  type Product,
  type DraftEvent,
} from '../../shared/changelog.js';
import { GoalPicker } from './ChangelogGoals.js';
import { api, ApiError, reportApiException } from './api.js';
import { monday } from './week-dates.js';

type ReviewEntry = EntryDraft & { publicationKey: string };
const stages = {
  discovery: 'Finding your merged pull requests…',
  context: 'Gathering project and issue context…',
  writing: 'Writing drafts with Qwen…',
};
export function ChangelogDrafts({
  week,
  products,
  onClose,
}: {
  week: string;
  products: Product[];
  onClose: () => void;
}) {
  const [catalogue, setCatalogue] = useState(products),
    [adding, setAdding] = useState<string>();
  const [attempt, retry] = useState(0),
    [event, setEvent] = useState<DraftEvent>({ stage: 'discovery' });
  const [entries, setEntries] = useState<ReviewEntry[]>([]),
    [username, setUsername] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const retained = useRef<Extract<DraftEvent, { stage: 'result' }>>(undefined);
  const reviewed = useRef<string[][]>([]);
  const regeneratingLinks = useRef<string[]>([]);
  const regenerating = useRef(new Set<string>());
  const edits = useRef(new Map<string, Partial<EntryDraft>>());
  const unassigned =
    event.stage === 'result'
      ? event.links.filter(
          (pr) =>
            !entries.some((entry) =>
              entry.links.some((url) => url.trim() === pr.url),
            ),
        )
      : [];
  function incomplete(entry: ReviewEntry) {
    return !entry.title.trim() || !entry.changed.trim() || !entry.benefit.trim() ||
      entry.links.some(url => retained.current?.incompleteContext.includes(url.trim()));
  }
  function retryDrafting() {
    regenerating.current = new Set(entries.filter(incomplete).map(entry => entry.publicationKey));
    regeneratingLinks.current = entries.filter(entry => regenerating.current.has(entry.publicationKey))
      .flatMap(entry => entry.links.map(url => url.trim()));
    reviewed.current = entries.map(entry => regenerating.current.has(entry.publicationKey)
      ? [] : entry.links.map(url => url.trim()));
    retry((n) => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    async function run() {
      setError('');
      setEvent({ stage: 'discovery' });
      const response = await fetch('/api/changelog/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          week,
          reviewed: reviewed.current,
          regenerating: regeneratingLinks.current,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new ApiError('Drafting is unavailable.', response.status);
      if (!response.body)
        throw Error('Drafting is unavailable.');
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let pending = '',
        finished = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += value;
        const lines = pending.split('\n');
        pending = lines.pop()!;
        for (const line of lines) {
          const next: DraftEvent = JSON.parse(line);
          if (controller.signal.aborted) return;
          if (next.stage === 'error' && retained.current) {
            setError(next.message);
            setEvent(retained.current);
          } else setEvent(next);
          if (next.stage === 'error') finished = true;
          if (next.stage === 'result') {
            finished = true;
            next.links = Array.from(
              new Map(
                [...(retained.current?.links ?? []), ...next.links].map(
                  (pr) => [pr.url, pr],
                ),
              ).values(),
            );
            const replaced = new Set(next.entries.flatMap(entry => entry.links));
            next.incompleteContext = Array.from(new Set([
              ...next.incompleteContext,
              ...(retained.current?.incompleteContext ?? []).filter(url =>
                !replaced.has(url),
              ),
            ]));
            if (next.writingFailed)
              setError('Drafting could not finish. Try again or write manually.');
            retained.current = next;
            setEntries(previous => {
              const generated = next.entries.map(entry => {
                const sources = previous.filter(old => regenerating.current.has(old.publicationKey) &&
                  old.links.some(url => entry.links.includes(url.trim())));
                const patch = sources.reduce<Partial<EntryDraft>>((saved, old) => ({
                  ...saved, ...edits.current.get(old.publicationKey),
                }), {});
                for (const field of ['title', 'changed', 'benefit'] as const) {
                  if (!patch[field]?.trim()) delete patch[field];
                }
                delete patch.links;
                if (sources.some(old => old.goalIds !== undefined))
                  patch.goalIds = [...new Set(sources.flatMap(old => old.goalIds ?? []))];
                const publicationKey = crypto.randomUUID();
                edits.current.set(publicationKey, patch);
                return {...entry, ...patch, publicationKey};
              });
              return [
                ...previous.flatMap((entry, index) => {
                  if (!regenerating.current.has(entry.publicationKey))
                    return [{...entry, links:[...entry.links, ...(next.attached[index] ?? [])]}];
                  const links = entry.links.filter(url => !replaced.has(url.trim()));
                  return links.length ? [{...entry, links}] : [];
                }),
                ...generated,
              ];
            });
          }
        }
      }
      if (!finished)
        throw Error('The drafting connection ended. Please retry.');
    }
    void run().catch((e) => {
      if (!controller.signal.aborted) {
        reportApiException(e, controller.signal);
        if (retained.current) {
          setEvent(retained.current);
          setError(e.message);
        } else setEvent({ stage: 'error', message: e.message });
      }
    });
    return () => controller.abort();
  }, [week, attempt]);
  function update(key: string, patch: Partial<EntryDraft>) {
    edits.current.set(key, {...edits.current.get(key), ...patch});
    setEntries((previous) =>
      previous.map((entry) =>
        entry.publicationKey === key ? { ...entry, ...patch } : entry,
      ),
    );
  }
  async function publish() {
    setError('');
    setBusy(true);
    try {
      await api('/api/changelog/batches', 'POST', {
        entries: entries.map((entry) => ({
          ...entry,
          links: entry.links.map((url) => url.trim()).filter(Boolean),
        })),
      });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  async function saveUsername() {
    setBusy(true);
    setError('');
    try {
      await api('/api/integrations/github/profile', 'PATCH', { username });
      retry((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="changelog">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void publish();
        }}
      >
        <div className="changelog-actions">
          <h1>Review weekly updates</h1>
          <button
            disabled={busy || !entries.length || event.stage !== 'result'}
          >
            Publish all
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            Discard all
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {event.stage === 'error' ? (
          <p role="alert">{event.message}</p>
        ) : event.stage !== 'result' ? (
          <p role="status">{stages[event.stage]}</p>
        ) : (
          <>
            {event.status === 'missing-username' && (
              <>
                <label>
                  GitHub username
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || !username.trim()}
                  onClick={() => void saveUsername()}
                >
                  Save and continue
                </button>
              </>
            )}
            {(event.status === 'partial' ||
              event.incompleteContext.length > 0) && (
              <p role="status">
                Some pull requests or supporting context could not be retrieved.
              </p>
            )}
            {event.status === 'unavailable' && (
              <p role="status">PR discovery is unavailable.</p>
            )}
            {event.status === 'complete' && !event.links.length && (
              <p>No matching pull requests this week.</p>
            )}
            {event.reassessmentFailed && (
              <p role="status">
                Qwen could not finish checking the remaining PRs. Your drafts
                are available below.
              </p>
            )}
            {unassigned.length > 0 && (
              <aside>
                <h2>Pull requests still to assign</h2>
                <p>Add a link to a related draft or write a separate entry.</p>
                {unassigned.map((pr) => (
                  <p key={pr.url}>
                    <a href={pr.url} target="_blank" rel="noopener noreferrer">{pr.title}</a>
                  </p>
                ))}
              </aside>
            )}
            {entries.map((entry) => {
              const edit = (patch: Partial<EntryDraft>) =>
                update(entry.publicationKey, patch);
              return (
                <fieldset
                  aria-label={entry.title}
                  className="read-section"
                  key={entry.publicationKey}
                  disabled={busy}
                >
                  <div className="draft-title">
                    <label>
                      Title
                      <input
                        required
                        value={entry.title}
                        onChange={(e) => edit({ title: e.target.value })}
                      />
                    </label>
                    <label>
                      Change type
                      <select
                        value={entry.changeType ?? ''}
                        onChange={(e) =>
                          edit({
                            changeType:
                              changeTypes.find(
                                (type) => type === e.target.value,
                              ) ?? null,
                          })
                        }
                      >
                        <option value="">Unassigned</option>
                        {changeTypes.map((type) => (
                          <option key={type}>{type}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Product
                    <select
                      aria-label="Product"
                      required
                      value={entry.productId}
                      onChange={(e) => edit({ productId: e.target.value })}
                    >
                      <option value="">Unassigned product</option>
                      {catalogue.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => setAdding(entry.publicationKey)}
                  >
                    Add product
                  </button>
                  <label>
                    Week starting
                    <input
                      type="date"
                      required
                      value={entry.week}
                      onChange={(e) => {
                        const next = e.target.value && monday(e.target.value);
                        if (next !== entry.week)
                          edit({ week: next, goalIds: [] });
                      }}
                    />
                  </label>
                  <label>
                    What changed
                    <textarea
                      required
                      value={entry.changed}
                      onChange={(e) => edit({ changed: e.target.value })}
                    />
                  </label>
                  <label>
                    Why it helps
                    <textarea
                      required
                      value={entry.benefit}
                      onChange={(e) => edit({ benefit: e.target.value })}
                    />
                  </label>
                  {event.links
                    .filter((pr) => entry.links.includes(pr.url))
                    .map((pr) => (
                      <p key={pr.url}>
                        <a href={pr.url} target="_blank" rel="noopener noreferrer">{pr.title}</a>
                      </p>
                    ))}
                  <label>
                    Pull request links
                    <textarea
                      required
                      value={entry.links.join('\n')}
                      onChange={(e) =>
                        edit({ links: e.target.value.split('\n') })
                      }
                    />
                  </label>
                  {entry.week && (
                    <GoalPicker
                      key={entry.week}
                      week={entry.week}
                      selected={entry.goalIds ?? []}
                      linked={[]}
                      onChange={(goalIds) => edit({ goalIds })}
                    />
                  )}
                </fieldset>
              );
            })}
          </>
        )}
        {(!entries.length || entries.some(incomplete) ||
          unassigned.length > 0 ||
          (event.stage === 'result' &&
            (event.status === 'partial' || event.status === 'unavailable'))) &&
          (event.stage === 'error' ||
            (event.stage === 'result' &&
              event.status !== 'missing-username')) && (
            <button type="button" onClick={retryDrafting}>
              Retry drafting
            </button>
          )}
      </form>
      {adding && (
        <ProductDialog
          onClose={() => setAdding(undefined)}
          onAdd={(product) => {
            setCatalogue((current) =>
              current.some((p) => p.id === product.id)
                ? current
                : [...current, product],
            );
            update(adding, { productId: product.id });
            setAdding(undefined);
          }}
        />
      )}
    </section>
  );
}
