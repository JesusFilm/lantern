export interface Product {
  id: string;
  name: string;
}
export interface PullLink {
  url: string;
  title: string;
}
export interface ChangelogGoal {
  id: string;
  text: string;
  description?: string;
  restricted: boolean;
}
export interface EntryDraft {
  week: string;
  productId: string;
  title: string;
  changed: string;
  benefit: string;
  links: string[];
  goalIds?: string[];
}
export interface ChangelogEntry extends Omit<EntryDraft, 'links' | 'goalIds'> {
  id: string;
  revision: number;
  goals: ChangelogGoal[];
  authorId: string;
  author: string;
  product: string;
  links: PullLink[];
}
export interface ChangelogView {
  products: Product[];
  entries: ChangelogEntry[];
}

export interface DiscoveryResults {
  status: 'complete' | 'partial' | 'unavailable' | 'missing-username';
  links: PullLink[];
}
