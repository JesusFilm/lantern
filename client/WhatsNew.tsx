import { ArrowLeft, ArrowRight, Link2, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import type { WhatsNewEntry, WhatsNewFeed } from '../shared/whats-new.js';
import { api, ApiError } from './workspace/api.js';
import { useAppearance } from './workspace/appearance.js';
import './whats-new.css';

const calendar = new Intl.DateTimeFormat('en-NZ', { dateStyle: 'long', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('en-NZ', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const labels = { feature: 'New feature', improvement: 'Improvement', fix: 'Fix' };
const fragment = () => location.hash.slice(1);

function Screenshot({ url, alt }: WhatsNewEntry['images'][number]) {
  const [failed, setFailed] = useState(false);
  if (failed) return alt ? <p className="update-missing">Screenshot unavailable — {alt}</p> : null;
  return <img className="update-image" src={url} alt={alt} onError={() => setFailed(true)} />;
}

function Illustration(image: WhatsNewEntry['images'][number]) {
  const [state, setState] = useState<'poster' | 'playing' | 'failed'>('poster');
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (state === 'playing') player.current?.focus({ preventScroll: true });
  }, [state]);
  if (!image.recordingUrl) return <Screenshot {...image} />;

  return <figure className="update-recording">
    {state === 'poster' && <button type="button" aria-label={'Play recording: ' + image.alt}
      onClick={() => setState('playing')}>
      <Screenshot {...image} alt="" />
      <span><Play aria-hidden="true" size={16} fill="currentColor" /> Play recording</span>
    </button>}
    {state === 'playing' && <video ref={player} controls playsInline muted autoPlay
      aria-label={image.alt} poster={image.url} src={image.recordingUrl} onError={() => setState('failed')} />}
    {state === 'failed' && <>
      <Screenshot {...image} alt="" />
      <p role="status">Recording unavailable.</p>
    </>}
    <figcaption>{image.alt}</figcaption>
  </figure>;
}

function Update({ entry, target, onCopy }: { entry: WhatsNewEntry; target: string; onCopy: (url: string) => Promise<void> }) {
  const targeted = entry.id === target;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const article = ref.current;
    if (!article || !targeted) return;
    article.focus({ preventScroll: true });
    article.scrollIntoView();
    // Earlier screenshots can push the target below the viewport as they load.
    const above = [...document.images].filter(image =>
      image.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING);
    const align = () => {
      if (document.activeElement === article) article.scrollIntoView();
    };
    above.forEach(image => image.addEventListener('load', align));
    return () => {
      above.forEach(image => image.removeEventListener('load', align));
    };
  }, [target, targeted]);

  return <div className="update-expanded">
    <article ref={ref} id={entry.id} tabIndex={-1} aria-label={entry.title}>
      <div className="update-meta">
        <time dateTime={entry.date}>{calendar.format(new Date(entry.date))}</time>
        <span>{labels[entry.type]}</span>
      </div>
      <h3 className="update-title" aria-label={entry.title}>
        <button type="button" onClick={() => void onCopy(entry.url)} aria-label={'Copy link to ' + entry.title}>
          {entry.title} <Link2 aria-hidden="true" size={20} />
        </button>
      </h3>
      <p className="update-summary">{entry.summary}</p>
      {entry.body.map((block, index) => block.type === 'markdown'
        ? <Markdown key={index} components={{ h1: 'h4', h2: 'h4', h3: 'h4' }} skipHtml>{block.markdown}</Markdown>
        : <Illustration key={entry.images[block.index]!.recordingUrl ?? entry.images[block.index]!.url} {...entry.images[block.index]!} />)}
      {entry.action && <a className="update-action" href={entry.action.url}>
        {entry.action.label} <ArrowRight size={18} aria-hidden="true" />
      </a>}
    </article>
  </div>;
}

function Timeline({ entries, target }: { entries: WhatsNewEntry[]; target: string }) {
  const copyAttempt = useRef(0);
  const [notice, setNotice] = useState<{ text: string }>();
  const [fading, setFading] = useState(false);
  useEffect(() => {
    if (!notice) return;
    setFading(false);
    const fade = window.setTimeout(() => setFading(true), 3000);
    const timer = window.setTimeout(() => setNotice(undefined), 3500);
    return () => { window.clearTimeout(fade); window.clearTimeout(timer); };
  }, [notice]);
  async function copyLink(url: string) {
    const attempt = ++copyAttempt.current;
    setNotice(undefined);
    setFading(false);
    try {
      const permalink = new URL(url);
      const link = new URL(permalink.pathname + permalink.search + permalink.hash, location.origin).href;
      // HTTP local previews need the browser's selection-based clipboard path.
      if (navigator.clipboard) await navigator.clipboard.writeText(link);
      else {
        const field = document.createElement('textarea');
        field.value = link;
        field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        const focused = document.activeElement;
        document.body.append(field);
        try {
          field.select();
          if (!document.execCommand('copy')) throw new Error('Copy failed');
        } finally {
          field.remove();
          if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
        }
      }
      if (attempt === copyAttempt.current) setNotice({ text: 'Link copied' });
    } catch {
      if (attempt === copyAttempt.current) setNotice({ text: 'Couldn’t copy link. Please try again.' });
    }
  }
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
    {notice && <div className={`update-copy-notice${fading ? " is-fading" : ""}`} role="status">{notice.text}</div>}
    {target && !entries.some(entry => entry.id === target) && <p role="status">This update is unavailable.</p>}
    {[...months].map(([label, updates]) => <section key={label} className="update-month">
      <h2>{label}</h2>
      <div>{updates.map(entry => <Update key={entry.id} entry={entry} target={target} onCopy={copyLink} />)}</div>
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
