export interface PartialDuration {amount: number; unit: string}
export interface Workday {workingHours: number; workingDays: number}
export interface AvailabilityRecord {
  kind: string;
  externalPersonId: string;
  sourceId?: string;
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  sourceUrl?: string;
  partialDuration?: PartialDuration;
  days?: Workday[];
  reason?: string;
}
export interface Snapshot {
  source: string; complete: boolean; observedAt: string;
  coverageStart: string; coverageEnd: string; records: AvailabilityRecord[];
}
export interface Subject {externalPersonId: string; aliases?: string[]}
export interface Schedule {externalPersonId: string; startDate: string; endDate: string; days: Workday[]}
export interface PayrollEntry {
  id: string; employeeId: string; status: string; startDate: string; endDate: string;
  amount: number; unit: string; workingHours: number; workingDays: number;
  publicHoliday?: boolean; _category?: string;
}
export interface CalendarEvent {
  id?: string; status?: string; etag?: string | null; summary?: string; description?: string | null;
  start_date?: string | null; end_date?: string | null; start?: string | null; end?: string | null;
  transparency?: string; recurring_event_id?: string | null; recurrence?: string[] | null;
  locked?: boolean | null; end_time_unspecified?: boolean | null; display_url?: string; url?: string;
}
export interface SlackMessage {ts: string; user: string; text?: string; subtype?: string; bot_id?: string}
export interface SourceCollection {
  source: string; complete: boolean; observedAt: string; coverageStart: string; coverageEnd: string;
  next_page_token?: unknown; channelId?: string; subjects?: Subject[]; events?: CalendarEvent[];
  messages?: SlackMessage[]; entries?: PayrollEntry[]; schedules?: Schedule[];
}
export interface IdentityLookup {complete?: boolean; events?: CalendarEvent[]; next_page_token?: unknown}
export interface CalendarCollection {
  complete: boolean; coverageStart: string; coverageEnd: string; events: CalendarEvent[];
  next_page_token?: unknown; identityLookups?: Record<string, IdentityLookup | undefined>;
}
export interface EventFields {title: string; start_date: string; end_date: string; description: string; transparency: string}
export interface ConnectorArgs extends Partial<EventFields> {
  calendar_id?: string; link_id?: string; event_id?: string; time_min?: string; time_max?: string;
  query?: string; max_results?: number; next_page_token?: string;
  coverageStart?: string; coverageEnd?: string;
  attendees?: string[]; add_google_meet?: boolean; event_type?: string; notify?: boolean;
  reminders?: {use_default: boolean; overrides: unknown[]};
}
export interface Action {action: 'create' | 'update' | 'delete'; args: ConnectorArgs; expected?: Record<string, unknown>}
export interface Prepared {
  calendarId: string; observedAt: string; coverageStart: string; coverageEnd: string;
  timeMin: string; timeMax: string; desiredCount: number; identityKeys: string[];
}
export interface SessionPrepared extends Prepared {sessionId: string}
export interface Authority {sessionId: string; checkedObservedAt: string}
export interface PlanRequest extends Authority {command: 'plan'; collection: CalendarCollection}
export interface AuthorizeRequest extends Authority {command: 'authorize'; action: Action; event?: CalendarEvent}
export interface VerifyRequest extends Authority {command: 'verify'; collection: CalendarCollection}
export type SessionRequest = PlanRequest | AuthorizeRequest | VerifyRequest | {command: 'abort'};
export interface PlanReply {observedAt: string; sessionId: string; actions: Action[]}
export interface AuthorizeReply {observedAt: string; sessionId: string; authorized: Action}
export interface VerifyReply {status: 'passed'; observedAt: string; unverifiedFields?: string[]}
export type SessionReply = PlanReply | AuthorizeReply | VerifyReply | null;
export interface ConnectorResult extends CalendarEvent {
  source?: string; observedAt?: string; stale?: boolean; events?: CalendarEvent[];
  next_page_token?: unknown; complete?: boolean | null; isError?: unknown; error?: unknown; result?: unknown;
}
export interface Connector {call(method: string, args: ConnectorArgs): Promise<ConnectorResult>}
export interface RelayRequest {id: number; method: string; args: ConnectorArgs}
export interface RelayReply {id: number; ok: boolean; result?: ConnectorResult | null}
export interface CallerResult {status: 'passed'; writes: number; unverifiedFields?: string[]}
export interface Mapping {source: string; externalPersonId: string; memberId: string}
export interface SourceObservation {source: string; observedAt?: string | null; stale: boolean}
export interface TeamView {
  sources: SourceObservation[];
  workdays?: {memberId: string; source: string; observedAt: string; stale: boolean; status: string; scheduledHours?: number}[];
  notices: {memberId: string; evidence: {source: string; startDate: string; endDate: string; partialDuration?: PartialDuration}[]}[];
}
export interface PublisherConfig {origin: string; token: string}
export interface PayrollCredential {username: string; password: string; totp_key: string}
export interface PayrollCollection {entries: PayrollEntry[]; people: {externalPersonId: string; name: string}[]; schedules: Schedule[]}
export interface SourceLeave {
  requestId: string | number; status: string;
  fromDate: string; toDate?: string; leaveFromDate: string; leaveToDate?: string;
  leaveBalanceType: {leaveType?: string; unit: string};
  payElementDescription: string; payElement: string; taken: string | number;
  hours: string | number; days: string | number;
}
