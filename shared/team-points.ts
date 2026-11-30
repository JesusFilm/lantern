export const teamTimezone = 'Pacific/Auckland';
export function teamCalendarDay(now = new Date()): string {
  return localCalendarDay(now, teamTimezone);
}
export function localCalendarDay(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export interface TeamPointsMember {
  id: string;
  name: string;
  githubUsername: string | null;
  dailyPoints: number;
  weeklyPoints: number;
  rank: number | null;
  postedAt: string | null;
}
export interface TeamPoints {
  date: string;
  week: string;
  timezone: typeof teamTimezone;
  /** Next posting place, including places retained by former members. */
  nextPlace: number;
  podium: TeamPointsMember[];
  members: TeamPointsMember[];
}
