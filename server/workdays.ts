import type {PoolClient} from 'pg';
import type {PayrollWorkSchedule,TeamWorkday} from '../shared/availability.js';

const nzDay = (now: Date) => new Intl.DateTimeFormat('en-CA', {timeZone:'Pacific/Auckland',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const weekday = (date: string) => (new Date(date+'T12:00:00Z').getUTCDay()+6)%7;
const offset = (date: string, start: string) => (Date.parse(date)-Date.parse(start))/86400_000;
const payrollDay = (schedule: PayrollWorkSchedule, date: string) => schedule.days[offset(date,schedule.startDate)];
const payrollStale = (observedAt: Date, now: Date) => now.getTime()-observedAt.getTime()>36*3600_000;

interface SavedPayrollSchedule {schedule: PayrollWorkSchedule; observedAt: Date}
/** Retain verified ownership across failed/legacy leave-only imports. Removing a mapping releases it. */
export async function payrollSchedules(client: PoolClient, departmentId: string) {
 const latest=await client.query<{schedule:PayrollWorkSchedule & {memberId:string};observedAt:Date}>(
  `SELECT DISTINCT ON(x.user_id) r AS schedule,i.observed_at AS "observedAt"
   FROM availability_imports i CROSS JOIN LATERAL jsonb_array_elements(i.records) r
   JOIN availability_mappings x ON x.department_id=i.department_id AND x.source=i.source
    AND x.user_id::text=r->>'memberId' AND x.external_person_id=r->>'externalPersonId'
   WHERE i.department_id=$1 AND i.source='ipayroll' AND r->>'kind'='work-schedule'
   ORDER BY x.user_id,i.observed_at DESC`,[departmentId]);
 const schedules=new Map<string,SavedPayrollSchedule>();
 for(const row of latest.rows)schedules.set(row.schedule.memberId,{schedule:row.schedule,observedAt:row.observedAt});
 return schedules;
}

export function payrollWeek(saved: SavedPayrollSchedule, now: Date) {
 const today=nzDay(now),monday=new Date(Date.parse(today)-weekday(today)*86400_000).toISOString().slice(0,10);
 const dates=Array.from({length:7},(_,day)=>new Date(Date.parse(monday)+day*86400_000).toISOString().slice(0,10));
 const day=payrollDay(saved.schedule,today),stale=payrollStale(saved.observedAt,now);
 const statusToday:TeamWorkday['status']=!day||stale?'unknown':day.workingHours>0?'working':'non-working';
 return {workdays:dates.flatMap((date,index)=> (payrollDay(saved.schedule,date)?.workingHours??0)>0?[index]:[]),
  workdaySchedule:{source:'ipayroll' as const,weekStart:monday,observedAt:saved.observedAt.toISOString(),stale,complete:dates.every(date=>!!payrollDay(saved.schedule,date)),statusToday}};
}

export async function teamWorkdays(client: PoolClient, departmentId: string, memberIds: string[], date: string): Promise<TeamWorkday[]> {
 const schedules=await payrollSchedules(client,departmentId);
 const manual=await client.query<{memberId:string;workdays:number[]}>(`SELECT user_id AS "memberId",workdays FROM slack_preferences WHERE department_id=$1`,[departmentId]);
 return memberIds.map(memberId=>{
  const payroll=schedules.get(memberId);
  if(payroll){
   const day=payrollDay(payroll.schedule,date),stale=payrollStale(payroll.observedAt,new Date());
   return {memberId,source:'ipayroll',status:!day||stale?'unknown':day.workingHours>0?'working':'non-working',stale,
    ...(day?{scheduledHours:day.workingHours}:{}),observedAt:payroll.observedAt.toISOString()};
  }
  const saved=manual.rows.find(row=>row.memberId===memberId&&row.workdays.length>0);
  return {memberId,status:saved?saved.workdays.includes(weekday(date))?'working':'non-working':'unknown',source:saved?'manual':null,stale:false};
 });
}
