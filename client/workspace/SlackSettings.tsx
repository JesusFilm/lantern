import {useEffect,useState} from 'react';
import type {SlackAccountSettings} from '../../shared/slack.js';
import {api,ApiError} from './api.js';
import './slack.css';

const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const zones=['UTC',...Intl.supportedValuesOf('timeZone')];
export function SlackSettings({onSaved}:{onSaved?:(timezone:string)=>void}) {
 const [value,setValue]=useState<SlackAccountSettings>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  void api<SlackAccountSettings>('/api/slack/preferences','GET',undefined,controller.signal).then(setValue).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
  return()=>controller.abort();
 },[retry]);
 async function save(next:SlackAccountSettings) {
  setValue(next);
  setBusy(true);setError('');setSaved(false);
  try {
   const persisted=await api<SlackAccountSettings>('/api/slack/preferences','PUT',{timezone:next.timezone,workdays:next.workdays,notificationsEnabled:true});
   setValue(persisted);setSaved(true);onSaved?.(persisted.timezone);
  } catch(e) {setError((e as Error).message);if(e instanceof ApiError&&e.status===409)setRetry(value=>value+1);} finally {setBusy(false);}
 }
 return <section className="read-section slack-settings" aria-label="Slack updates">
  <h2>Slack updates</h2>
  <p className="muted">Share progress, surface blockers, and help each other improve. We’ll remind you hourly from 10 am to 4 pm on your workdays until you share today’s update.</p>
  {value ? <form onSubmit={event=>{event.preventDefault();}}>
   {value.connected&&<p className="muted">Connected to Slack.</p>}
   <label htmlFor="slack-timezone">Timezone</label>
   <select id="slack-timezone" value={value.timezone} disabled={busy} onChange={event=>{void save({...value,timezone:event.target.value});}}>
    {(!zones.includes(value.timezone)?[value.timezone,...zones]:zones).map(zone=><option key={zone} value={zone}>{zone.replaceAll('_',' ')}</option>)}
   </select>
   <p className="muted">Sets your reminder hours and the date of your daily update.</p>
   <fieldset disabled={busy||!!value.workdaySchedule} aria-describedby={value.workdaySchedule?'payroll-workdays':undefined}><legend>Workdays</legend>
   {value.workdaySchedule&&<p id="payroll-workdays" className="muted slack-workdays-note">Managed by iPayroll. Week of {new Date(value.workdaySchedule.weekStart+'T12:00:00Z').toLocaleDateString('en-NZ',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'})} (Pacific/Auckland).
    {value.workdaySchedule.stale?' The last sync is overdue.':!value.workdaySchedule.complete?' Unsynced days have unknown work status.':''}</p>}
   <div className="slack-workdays">{days.slice(0,value.workdaySchedule?7:5).map((day,index)=><label key={day}><input type="checkbox" disabled={!value.workdaySchedule&&value.workdays.length===1&&value.workdays.includes(index)} checked={value.workdays.includes(index)} onChange={event=>{void save({...value,workdays:event.target.checked?[...value.workdays,index]:value.workdays.filter(item=>item!==index)});}}/>{day}</label>)}</div></fieldset>
   {busy&&<p role="status">Saving…</p>}
   {saved&&<p role="status">Slack settings saved.</p>}
  </form> : !error&&<p role="status">Loading Slack settings…</p>}
  {error&&<p role="alert">{error} <button disabled={busy} onClick={()=>{if(value)void save(value);else {setError('');setRetry(value=>value+1);}}}>Retry</button></p>}
 </section>;
}
