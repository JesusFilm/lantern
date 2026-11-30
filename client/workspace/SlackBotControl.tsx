import {useEffect,useState} from 'react';
import type {SlackBotControl as Control} from '../../shared/slack.js';
import {api} from './api.js';
import './slack.css';

export function SlackBotControl() {
 const [value,setValue]=useState<Control>(),[error,setError]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  void api<Control>('/api/slack/bot','GET',undefined,controller.signal).then(setValue).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
  return()=>controller.abort();
 },[retry]);
 async function act(test=false) {
  if(!value)return;
  setBusy(true);setError('');setStatus('');
  try {
   if(test) {
    await api('/api/slack/bot/test','POST',{});
    setStatus('Test reminder and digest sent to your Slack DM.');
   } else {
    setValue(await api<Control>('/api/slack/bot','PUT',{mode:value.mode,channelId:value.channelId,engineerId:value.engineerId}));
    setStatus('Bot settings saved.');
   }
  } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
 }
 function change(next:Partial<Control>) {setValue(current=>current?{...current,...next}:current);setStatus('');}
 return <section className="read-section slack-settings slack-bot-control" aria-label="Slack bot control">
  <h2>Slack bot control</h2>
  <p className="muted">Choose who receives reminders. Team delivery posts the daily summary to your selected Slack channel.</p>
  {value ? <form onSubmit={event=>{event.preventDefault();void act();}}>
   {!value.configured&&<p role="status">Slack is not configured for this environment. Delivery is unavailable.</p>}
   <fieldset disabled={busy}>
    <label htmlFor="slack-mode">Delivery mode</label>
    <select id="slack-mode" value={value.mode} onChange={event=>change({mode:event.target.value as Control['mode']})}>
     <option value="off">Paused</option><option value="engineer" disabled={!value.configured}>Engineer testing</option><option value="team" disabled={!value.configured}>Whole team</option>
    </select>
    <label htmlFor="slack-engineer">Test engineer</label>
    <select id="slack-engineer" value={value.engineerId} onChange={event=>change({engineerId:event.target.value})}>{value.members.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}</select>
    <label htmlFor="slack-channel">Digest channel ID</label>
    <input id="slack-channel" value={value.channelId} required={value.mode==='team'} maxLength={80} onChange={event=>change({channelId:event.target.value})}/>
    <p className="muted">Copy the channel ID from Slack’s channel details. Invite Lantern to that channel before enabling team delivery.</p>
   </fieldset>
   <div className="slack-controls"><button className="primary" type="submit" disabled={busy}>Save bot settings</button><button type="button" disabled={busy||!value.configured} onClick={()=>void act(true)}>Send test to me</button></div>
   <p className="muted">The test sends a reminder and digest privately to your own Slack account.</p>
  </form>:!error&&<p role="status">Loading bot settings…</p>}
  {status&&<p role="status">{status}</p>}
  {error&&<p role="alert">{error} {!value&&<button onClick={()=>{setError('');setRetry(current=>current+1);}}>Retry</button>}</p>}
 </section>;
}
