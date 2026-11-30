export interface SlackPreferences {
  timezone: string;
  /** At least one weekday: Monday=0 through Friday=4. */
  workdays: number[];
  /** Member preference writes require true. */
  notificationsEnabled: boolean;
}
export interface SlackAccountSettings extends SlackPreferences {
  connected: boolean;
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
