export interface WhatsNewEntry {
  url: string;
  id: string;
  type: 'feature' | 'improvement' | 'fix';
  title: string;
  summary: string;
  date: string;
  action?: { label: string; url: string };
  body: ({ type: 'markdown'; markdown: string } | { type: 'image'; index: number })[];
  images: { url: string; alt: string; recordingUrl?: string }[];
}

export interface WhatsNewFeed {
  version: 1;
  product: 'Lantern';
  entries: WhatsNewEntry[];
}
