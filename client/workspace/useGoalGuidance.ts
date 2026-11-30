import {useEffect,useState} from 'react';
import {api,ApiError} from './api.js';
import type {WeeklyGoalGuidanceResponse} from '../../shared/weekly.js';

/** Reading guidance never starts inference; the bot owns the assessment schedule. */
export function useGoalGuidance(week:string,version:number|undefined,enabled:boolean) {
 const [saved,setSaved]=useState<{week:string;data:WeeklyGoalGuidanceResponse}>();
 const [failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(!enabled||version===undefined)return;
  const controller=new AbortController();
  setFailed(false);
  let loading=false;
  async function load() {
   if(loading)return;
   loading=true;
   try {
    const data=await api<WeeklyGoalGuidanceResponse>(`/api/weeks/${week}/goal-guidance`,'GET',undefined,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
    if(!controller.signal.aborted){setSaved({week,data});setFailed(false);}
   } catch(error) {
    if(!controller.signal.aborted){setSaved(undefined);setFailed(!(error instanceof ApiError&&error.status===404));}
   } finally {loading=false;}
  }
  void load();
  const interval=window.setInterval(()=>void load(),30000);
  return()=>{controller.abort();window.clearInterval(interval);};
 },[week,version,enabled,retry]);
 return{goals:enabled&&saved?.week===week?saved.data.goals:[],failed:enabled&&failed,retry:()=>setRetry(value=>value+1)};
}
