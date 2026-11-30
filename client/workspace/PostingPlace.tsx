import { Crown } from 'lucide-react';

export function PostingPlace({ rank }: { rank?: number }) {
  if (!rank || rank > 3) return null;
  const label = `${rank === 1 ? '1st' : rank === 2 ? '2nd' : '3rd'} to post`;
  return <span className={`posting-place posting-place-${rank}`} role="img" aria-label={label} title={label}>
    <Crown size={30} strokeWidth={1.5} aria-hidden="true" />
    <span aria-hidden="true">{rank}</span>
  </span>;
}
