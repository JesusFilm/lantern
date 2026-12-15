// Throwaway comparison on /whats-new?variant=A|B|C|D. Which layout helps members find a change and try it?
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { WhatsNewEntry as Entry } from '../shared/whats-new.js';
import './whats-new-prototype.css';

const layouts = { A: 'Timeline', B: 'Spotlight', C: 'Reader', D: 'Highlights' };
type Layout = keyof typeof layouts;
type Props = {
  entries: Entry[];
  target: string;
  Update: ComponentType<{ entry: Entry; targeted: boolean }>;
};

function sample(id: string, date: string, type: Entry['type'], title: string, summary: string,
  markdown: string, picture?: [string, string], action?: Entry['action']): Entry {
  return {
    id, date, type, title, summary, action, url: '#' + id,
    images: picture ? [{ url: '/docs/manual/screenshots/' + picture[0] + '.png', alt: picture[1] }] : [],
    body: [{ type: 'markdown', markdown }, ...(picture ? [{ type: 'image' as const, index: 0 }] : [])],
  };
}
const week = { label: 'Open My week', url: '/?page=week' };
const examples = [
  sample('daily', '2026-12-15', 'feature', 'A daily update, right beside your goals',
    'Share what moved forward and flag where you need help, all in one place.',
    'In **My week**, open **Updates**. Write a short note for today, then choose a status for each goal.',
    ['weekly-plan', 'Today’s update with a note and status options for two weekly goals.'], week),
  sample('history', '2026-12-10', 'improvement', 'Look back at last week',
    'See where you left off last Friday as you plan this week.',
    'Use the arrow beside the date to go back a week. Select a day under **Previous updates** to read your note.',
    ['weekly-history', 'Friday expanded to show a previous update and a completed goal.'], week),
  sample('guide', '2026-11-24', 'feature', 'A guide to your first position focus',
    'Follow a draft from your first objective through to confirmation.',
    'Open the **Guide** and choose **Start here**. Select a topic to see examples.',
    ['guide-start-1', 'Guide topics and the three steps to confirm a position focus.'],
    { label: 'Open the Guide', url: '/?page=guide' }),
  sample('theme', '2026-11-18', 'improvement', 'Let Lantern follow your theme',
    'Lantern can switch to dark mode automatically when your device does.',
    'In **Account**, set **Appearance** to **System**.',
    ['account-appearance', 'Appearance options in Account.'], { label: 'Open Account', url: '/?page=account' }),
];

function Switcher({ layout, change }: { layout: Layout; change: (layout: Layout) => void }) {
  function cycle(step: number) {
    const keys = Object.keys(layouts) as Layout[];
    change(keys[(keys.indexOf(layout) + step + keys.length) % keys.length]!);
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        cycle(event.key === 'ArrowLeft' ? -1 : 1);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return <nav className="wn-switch" aria-label="Prototype layouts">
    <button aria-label="Previous layout" onClick={() => cycle(-1)}><ChevronLeft /></button>
    <div aria-live="polite"><small>Prototype · Sample data</small>{layout} · {layouts[layout]}</div>
    <button aria-label="Next layout" onClick={() => cycle(1)}><ChevronRight /></button>
  </nav>;
}

function Meta({ entry }: { entry: Entry }) {
  return <div className="wn-meta"><span className={entry.type}>
    {{ feature: 'New feature', improvement: 'Improvement', fix: 'Fix' }[entry.type]}
  </span><time dateTime={entry.date}>{new Date(entry.date).toLocaleDateString('en-NZ',
    { day: 'numeric', month: "short", year: "numeric", timeZone: 'UTC' })}</time></div>;
}

function Timeline({ entries, target, Update }: Props) {
  return <div className="wn-line">{entries.map(entry =>
    <section key={entry.id}><Meta entry={entry}/><Update entry={entry} targeted={target === entry.id}/></section>
  )}</div>;
}

const filters = [
  ['all', 'All'], ['feature', 'New features'], ['improvement', 'Improvements'],
] as const;

function Spotlight({ entries, target, Update }: Props) {
  const [filter, setFilter] = useState<string | null>(() => new URLSearchParams(location.search).get('type'));
  const selected = entries.find(entry => entry.id === target);
  const previous = useRef('');
  useEffect(() => {
    if (selected) window.scrollTo(0, 0);
    else if (previous.current) {
      const link = document.getElementById('return-' + previous.current);
      link?.focus({ preventScroll: true });
      link?.scrollIntoView({ block: 'center' });
    }
    previous.current = selected?.id ?? '';
  }, [selected?.id]);
  useEffect(() => {
    const sync = () => setFilter(new URLSearchParams(location.search).get('type'));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  if (selected) return <div className="wn-story">
    <a href="#">← Back to updates</a><Update entry={selected} targeted={false}/>
  </div>;
  const lead = entries.find(entry => entry.type === 'feature') ?? entries[0];
  if (!lead) return null;
  const others = entries.filter(entry => entry !== lead);
  const active = others.some(entry => entry.type === filter) ? filter : 'all';
  const visible = others.filter(entry => active === 'all' || entry.type === active);
  function choose(type: string) {
    const url = new URL(location.href);
    if (type === 'all') url.searchParams.delete('type');
    else url.searchParams.set('type', type);
    history.replaceState(history.state, '', url);
    setFilter(type);
  }
  return <>
    <a className="wn-lead" href={lead.url} id={'return-' + lead.id}>
      <div><Meta entry={lead}/><h2>{lead.title}</h2><p>{lead.summary}</p>
        <strong>Read the update <ArrowRight size={18}/></strong></div>
      {lead.images[0] && <figure><img src={lead.images[0].url} alt={lead.images[0].alt}/></figure>}
    </a>
    {others.length > 0 && <section aria-labelledby="more-updates">
      <div className="wn-archive">
        <h2 id="more-updates">More updates</h2>
        <div role="group" aria-label="Filter updates" className="wn-filters">
          {filters.map(([type, label]) => {
            const count = type === 'all' ? others.length : others.filter(entry => entry.type === type).length;
            return <button key={type} disabled={!count} aria-pressed={type === active} onClick={() => choose(type)}>
              {label} <span>{count}</span>
            </button>;
          })}
        </div>
      </div>
      <div className="wn-grid" aria-live="polite">{visible.map(entry =>
        <a key={entry.id} href={entry.url} id={'return-' + entry.id}>
          <Meta entry={entry}/><h3>{entry.title}</h3><p>{entry.summary}</p>
        </a>)}</div>
    </section>}
  </>;
}

function Highlights({ entries, target, Update }: Props) {
  const months = new Map<string, Entry[]>();
  for (const entry of entries) {
    const month = new Date(entry.date).toLocaleDateString('en-NZ', {
      month: 'long', year: 'numeric', timeZone: 'UTC',
    });
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(entry);
  }
  const previous = useRef(target);
  useEffect(() => {
    const last = previous.current;
    previous.current = target;
    if (target) return;
    const link = document.getElementById('preview-' + last);
    if (link) {
      link.focus({ preventScroll: true });
      link.scrollIntoView({ block: 'center' });
    }
  }, [target]);

  return <div className="wn-digest">
      {[...months].map(([month, updates]) => <section key={month}>
        <h2>{month}</h2>
        <div>{updates.map(entry => entry.id === target
          ? <div key={entry.id} className="wn-expanded">
              <Update entry={entry} targeted/>
              <a href="#">Show less</a>
            </div>
          : <a className="wn-preview" key={entry.id} id={'preview-' + entry.id} href={entry.url}>
              <div>
                <Meta entry={entry}/>
                <h3>{entry.title}</h3>
                <p>{entry.summary}</p>
                <strong>See how <ArrowRight size={16}/></strong>
              </div>
              {entry.images[0] &&
                <figure><img src={entry.images[0].url} alt="" onError={event => {
                  event.currentTarget.parentElement!.hidden = true;
                }}/></figure>}
            </a>)}</div>
      </section>)}
  </div>;
}

function Reader({ entries, target, Update }: Props) {
  const current = entries.find(entry => entry.id === target) ?? entries[0]!;
  return <div className="wn-reader">
    <div className="wn-index">{entries.map(entry =>
      <a key={entry.id} href={entry.url} aria-current={entry === current ? 'true' : undefined}>
        <Meta entry={entry}/>{entry.title}
      </a>)}</div>
    <select aria-label="Choose update" value={current.id} onChange={e => location.hash = e.target.value}>
      {entries.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
    </select>
    <Update key={current.id} entry={current} targeted={false}/>
  </div>;
}

export default function WhatsNewPrototype({ entries, target, Update }: Props) {
  const variant = new URLSearchParams(location.search).get('variant');
  const [layout, setLayout] = useState<Layout>(variant === 'B' || variant === 'C' || variant === 'D' ? variant : 'A');
  useEffect(() => {
    function sync() {
      const key = new URLSearchParams(location.search).get('variant');
      setLayout(key === 'B' || key === 'C' || key === 'D' ? key : 'A');
    }
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  const View = { A: Timeline, B: Spotlight, C: Reader, D: Highlights }[layout];
  const feed = [...examples, ...entries].filter(entry => entry.type !== 'fix')
    .sort((a,b) => b.date.localeCompare(a.date))
    .map(entry => ({ ...entry, url: '#' + entry.id }));
  function change(key: Layout) {
    const url = new URL(location.href);
    url.searchParams.set('variant', key);
    history.replaceState(history.state, '', url);
    setLayout(key);
    window.scrollTo(0, 0);
  }
  return <main className="updates wn">
    <header><a href="/"><img src="/lantern.svg" width="32" alt=""/>Lantern</a>
      <a href="/" className="updates-back"><ArrowLeft size={16}/>Back to Lantern</a></header>
    <h1>What’s New in Lantern</h1>
    {target && !feed.some(e => e.id === target) && <p role="status">This update is unavailable.</p>}
    <View entries={feed} target={target} Update={Update}/>
    <Switcher layout={layout} change={change}/>
  </main>;
}
