import {useEffect,useState} from 'react';
import type {SlackAccountSettings} from '../../shared/slack.js';
import {api} from './api.js';
import './slack.css';

const days=['Monday','Tuesday','Wednesday','Thursday','Friday'];
const zones=['UTC',...Intl.supportedValuesOf('timeZone')];
export function SlackSettings({onSaved}:{onSaved?:()=>void}) {
 const [value,setValue]=useState<SlackAccountSettings>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  void api<SlackAccountSettings>('/api/slack/preferences','GET',undefined,controller.signal).then(setValue).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
  return()=>controller.abort();
 },[retry]);
 async function save() {
  if(!value)return;
  setBusy(true);setError('');setSaved(false);
  try {
   const next=await api<SlackAccountSettings>('/api/slack/preferences','PUT',{timezone:value.timezone,workdays:value.workdays,notificationsEnabled:value.notificationsEnabled});
   setValue(next);setSaved(true);onSaved?.();
  } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
 }
 return <section className="read-section slack-settings" aria-label="Slack updates">
  <h2>Slack updates</h2>
  <p className="muted">Reminders run hourly from 10 am to 4 pm on your workdays and stop after you post your daily update.</p>
  {value ? <form onSubmit={event=>{event.preventDefault();void save();}}>
   <p className="muted">{value.connected?'Connected to Slack.':'Your Slack account connects automatically when the team bot is enabled.'}</p>
   <label htmlFor="slack-timezone">Timezone</label>
   <select id="slack-timezone" value={value.timezone} disabled={busy} onChange={event=>{setValue({...value,timezone:event.target.value});setSaved(false);}}>
    {(!zones.includes(value.timezone)?[value.timezone,...zones]:zones).map(zone=><option key={zone} value={zone}>{zone.replaceAll('_',' ')}</option>)}
   </select>
   <p className="muted">Sets your reminder hours and the date of your daily update.</p>
   <fieldset disabled={busy}><legend>Workdays</legend><div className="slack-workdays">{days.map((day,index)=><label key={day}><input type="checkbox" checked={value.workdays.includes(index)} onChange={event=>{setValue({...value,workdays:event.target.checked?[...value.workdays,index]:value.workdays.filter(item=>item!==index)});setSaved(false);}}/>{day}</label>)}</div></fieldset>
   <label className="slack-enable"><input type="checkbox" checked={value.notificationsEnabled} disabled={busy} onChange={event=>{setValue({...value,notificationsEnabled:event.target.checked});setSaved(false);}}/>Receive update reminders</label>
   <button className="primary" type="submit" disabled={busy}>{busy?'Saving…':'Save Slack settings'}</button>
   {saved&&<p role="status">Slack settings saved.</p>}
  </form> : !error&&<p role="status">Loading Slack settings…</p>}
  {error&&<p role="alert">{error} {!value&&<button onClick={()=>{setError('');setRetry(value=>value+1);}}>Retry</button>}</p>}
 </section>;
}
