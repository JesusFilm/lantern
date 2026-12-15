import { ArrowLeft, ArrowRight, Link2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import type { WhatsNewEntry, WhatsNewFeed } from '../shared/whats-new.js';
import { api, ApiError } from './workspace/api.js';
import { useAppearance } from './workspace/appearance.js';
import './whats-new.css';

const calendar = new Intl.DateTimeFormat('en-NZ', { dateStyle: 'long', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('en-NZ', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const labels = { feature: 'New feature', improvement: 'Improvement', fix: 'Fix' };
const fragment = () => location.hash.slice(1);

function Screenshot({ url, alt }: WhatsNewEntry['images'][number]) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="update-missing">Screenshot unavailable — {alt}</p>;
  return <img className="update-image" src={url} alt={alt} onError={() => setFailed(true)} />;
}

function Preview({ entry }: { entry: WhatsNewEntry }) {
  const [failed, setFailed] = useState(false);
  const image = entry.images[0];
  return <a className="update-preview" href={'#' + entry.id}>
    <div>
      <div className="preview-meta">
        <span className={entry.type}>{labels[entry.type]}</span>
        <time dateTime={entry.date}>{shortDate.format(new Date(entry.date))}</time>
      </div>
      <h3>{entry.title}</h3>
      <p>{entry.summary}</p>
      <strong>See how <ArrowRight aria-hidden="true" size={16} /></strong>
    </div>
    {image && !failed && <figure>
      <img src={image.url} alt="" onError={() => setFailed(true)} />
    </figure>}
  </a>;
}

function Update({ entry, target }: { entry: WhatsNewEntry; target: string }) {
  const targeted = entry.id === target;
  const wasOpen = useRef(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const article = ref.current;
    if (!article) return;
    const restore = wasOpen.current && !target;
    wasOpen.current = targeted;
    if (!targeted) {
      if (restore) {
        const preview = article.querySelector('a');
        preview?.focus({ preventScroll: true });
        preview?.scrollIntoView({ block: 'center' });
      }
      return;
    }
    article.focus({ preventScroll: true });
    article.scrollIntoView();
    // Earlier screenshots can push the target below the viewport as they load.
    const above = [...document.images].filter(image =>
      image.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING);
    const align = () => {
      if (document.activeElement === article) article.scrollIntoView();
    };
    above.forEach(image => image.addEventListener('load', align));
    return () => above.forEach(image => image.removeEventListener('load', align));
  }, [target, targeted]);

  if (!targeted) return <article ref={ref} id={entry.id} aria-label={entry.title}>
    <Preview entry={entry} />
  </article>;

  return <div className="update-expanded">
    <article ref={ref} id={entry.id} tabIndex={-1} aria-label={entry.title}>
      <div className="update-meta">
        <time dateTime={entry.date}>{calendar.format(new Date(entry.date))}</time>
        <span>{labels[entry.type]}</span>
      </div>
      <h3 aria-label={entry.title}>
        <a href={entry.url} aria-label={'Permalink to ' + entry.title}>
          {entry.title} <Link2 aria-hidden="true" size={20} />
        </a>
      </h3>
      <p className="update-summary">{entry.summary}</p>
      {entry.body.map((block, index) => block.type === 'markdown'
        ? <Markdown key={index} components={{ h1: 'h4', h2: 'h4' }} skipHtml>{block.markdown}</Markdown>
        : <Screenshot key={entry.images[block.index]!.url} {...entry.images[block.index]!} />)}
      {entry.action && <a className="update-action" href={entry.action.url}>
        {entry.action.label} <ArrowRight size={18} aria-hidden="true" />
      </a>}
    </article>
    <a href="#">Show less</a>
  </div>;
}

function Timeline({ entries, target }: { entries: WhatsNewEntry[]; target: string }) {
  const months = new Map<string, WhatsNewEntry[]>();
  for (const entry of entries) {
    // Keep existing links readable without listing fixes in the timeline.
    if (entry.type === 'fix' && entry.id !== target) continue;
    const label = month.format(new Date(entry.date));
    const group = months.get(label);
    if (group) group.push(entry);
    else months.set(label, [entry]);
  }

  if (!target && !months.size) return <p role="status">No updates yet.</p>;
  return <>
    {target && !entries.some(entry => entry.id === target) && <p role="status">This update is unavailable.</p>}
    {[...months].map(([label, updates]) => <section key={label} className="update-month">
      <h2>{label}</h2>
      <div>{updates.map(entry => <Update key={entry.id} entry={entry} target={target} />)}</div>
    </section>)}
  </>;
}

type Result = WhatsNewFeed | 'loading' | 'failed' | 'forbidden' | 'expired';

export function WhatsNew() {
  useAppearance();
  const [target, setTarget] = useState(fragment);
  const [result, setResult] = useState<Result>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    document.title = 'What’s New in Lantern';
    const updateTarget = () => setTarget(fragment());
    window.addEventListener('hashchange', updateTarget);
    return () => window.removeEventListener('hashchange', updateTarget);
  }, []);
  useEffect(() => {
    let active: AbortController;
    function refresh() {
      active?.abort();
      active = new AbortController();
      const { signal } = active;
      api<WhatsNewFeed>('/whats-new.json', 'GET', undefined, signal).then(feed => {
        if (signal.aborted) return;
        setResult(feed?.version === 1 && Array.isArray(feed.entries) ? feed : 'failed');
      }).catch(error => {
        if (signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) setResult('expired');
        else if (error instanceof ApiError && error.status === 403) setResult('forbidden');
        else setResult('failed');
      });
    }
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      setResult('loading');
      refresh();
    }
    refresh();
    window.addEventListener('pageshow', restore);
    window.addEventListener('focus', refresh);
    return () => {
      active.abort();
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('focus', refresh);
    };
  }, [attempt]);

  return (
    <main className="updates">
      <header>
        <a href="/"><img src="/lantern.svg" width="32" alt="" />Lantern</a>
        <a className="updates-back" href="/"><ArrowLeft size={16} aria-hidden="true" /> Back to Lantern</a>
      </header>
      <h1>What’s New in Lantern</h1>
      {result === 'loading' && <p role="status">Loading updates…</p>}
      {result === 'expired' && <p role="alert">Your session has expired. <a href="/whats-new">Sign in again</a></p>}
      {result === 'forbidden' && <p role="alert">Active department membership is required.</p>}
      {result === 'failed' && <div role="alert">
        Couldn’t load updates. <button onClick={() => {
          setResult('loading');
          setAttempt(n => n + 1);
        }}>Try again</button>
      </div>}
      {typeof result === 'object' && <Timeline entries={result.entries} target={target} />}
    </main>
  );
}
