export const teamTimezone = 'Pacific/Auckland';
export function teamCalendarDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: teamTimezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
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
  podium: TeamPointsMember[];
  members: TeamPointsMember[];
}
