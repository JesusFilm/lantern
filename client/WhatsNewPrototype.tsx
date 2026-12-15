// Throwaway comparison on /whats-new?variant=A|B|C. Which layout helps members find a change and try it?
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState, type ComponentType } from 'react';
import type { WhatsNewEntry as Entry } from '../shared/whats-new.js';
import './whats-new-prototype.css';

const layouts = { A: 'Timeline', B: 'Spotlight', C: 'Reader' };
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
    'Find an earlier update without leaving your weekly plan.',
    'Use the arrow beside the date to go back a week. Select a day under **Previous updates** to read your note.',
    ['weekly-history', 'Friday expanded to show a previous update and a completed goal.'], week),
  sample('dates', '2026-12-03', 'fix', 'Goal dates stay put',
    'Your target date stays the same when you change time zones.',
    'A goal due on Friday still shows Friday when you open it from another time zone.'),
  sample('guide', '2026-11-24', 'feature', 'A guide to your first position focus',
    'Follow a draft from your first objective through to confirmation.',
    'Open the **Guide** and choose **Start here**. Select a topic to see examples.',
    ['guide-start-1', 'Guide topics and the three steps to confirm a position focus.'],
    { label: 'Open the Guide', url: '/?page=guide' }),
  sample('theme', '2026-11-18', 'improvement', 'Let Lantern follow your theme',
    'Switch between light and dark with your device.',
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

function Spotlight({ entries, target, Update }: Props) {
  const selected = entries.find(entry => entry.id === target);
  if (selected) return <div className="wn-story">
    <a href="#">← All updates</a><Update entry={selected} targeted={false}/>
  </div>;
  const [lead, ...others] = entries;
  if (!lead) return null;
  return <>
    <a className="wn-lead" href={lead.url}>
      <div><Meta entry={lead}/><h2>{lead.title}</h2><p>{lead.summary}</p>
        <strong>Read the update <ArrowRight size={18}/></strong></div>
      {lead.images[0] && <figure><img src={lead.images[0].url} alt={lead.images[0].alt}/></figure>}
    </a>
    <h2 className="wn-recent">More updates</h2>
    <div className="wn-grid">{others.map(entry => <a key={entry.id} href={entry.url}>
      <Meta entry={entry}/><h3>{entry.title}</h3><p>{entry.summary}</p>
    </a>)}</div>
  </>;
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
  const [layout, setLayout] = useState<Layout>(variant === 'B' || variant === 'C' ? variant : 'A');
  useEffect(() => {
    function sync() {
      const key = new URLSearchParams(location.search).get('variant');
      setLayout(key === 'B' || key === 'C' ? key : 'A');
    }
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  const View = { A: Timeline, B: Spotlight, C: Reader }[layout];
  const feed = [...examples, ...entries].sort((a,b) => b.date.localeCompare(a.date))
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
