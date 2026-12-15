export const availabilitySources = ['ipayroll', 'slack', 'google-calendar'] as const;
export type AvailabilitySource = typeof availabilitySources[number];
export const availabilitySourceLabels: Record<AvailabilitySource, string> = { ipayroll: 'iPayroll', slack: 'Slack', 'google-calendar': 'Google Calendar' };
export type AvailabilityKind = 'leave' | 'remote' | 'offline' | 'out-of-office' | 'birthday';
export interface AvailabilityRecord {
  sourceId: string;
  externalPersonId: string;
  kind: AvailabilityKind;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  sourceUrl?: string;
  partialDuration?: { amount: number; unit: 'hours' | 'days' };
}
export interface AvailabilityNotice extends AvailabilityRecord {
  memberId: string;
  source: AvailabilitySource;
  observedAt: string;
  importedAt: string;
  evidence: AvailabilityEvidence[];
}
export interface AvailabilityEvidence extends Pick<AvailabilityRecord, 'kind' | 'startDate' | 'endDate' | 'startTime' | 'endTime' | 'sourceUrl' | 'partialDuration'> {
  source: AvailabilitySource;
  observedAt: string;
}
export interface AvailabilityView {
  date: string;
  notices: AvailabilityNotice[];
  sources: Array<{ source: AvailabilitySource; observedAt: string | null; stale: boolean }>;
}
export interface TeamAvailabilityView {
  date: string;
  notices: Array<Pick<AvailabilityNotice, 'memberId' | 'source' | 'kind' | 'startDate' | 'endDate' | 'startTime' | 'endTime' | 'sourceUrl' | 'partialDuration' | 'observedAt' | 'evidence'>>;
  sources: AvailabilityView['sources'];
}
export interface AvailabilityMapping { source: AvailabilitySource; externalPersonId: string; memberId: string }
export interface AvailabilitySettings {
  members: Array<{ id: string; name: string }>;
  mappings: AvailabilityMapping[];
}
