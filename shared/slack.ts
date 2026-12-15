export interface SlackPreferences {
  timezone: string;
  /** Manual writes require Monday=0 through Friday=4; payroll reads may include any day or none. */
  workdays: number[];
  /** Member preference writes require true. */
  notificationsEnabled: boolean;
}
export interface SlackAccountSettings extends SlackPreferences {
  connected: boolean;
  workdaySchedule?: {source:'ipayroll';weekStart:string;observedAt:string;stale:boolean;complete:boolean;statusToday:'working'|'non-working'|'unknown'};
}

export interface SlackBotSettings {
  mode: 'off' | 'engineer' | 'team';
  channelId: string;
  engineerId: string;
}
export interface SlackBotControl extends SlackBotSettings {
  configured: boolean;
  members: Array<{id:string;name:string}>;
}
