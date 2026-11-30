export interface SlackPreferences {
  timezone: string;
  /** Monday=0 through Sunday=6. An empty list pauses reminders. */
  workdays: number[];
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
