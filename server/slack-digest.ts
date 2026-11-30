import type {Pool} from 'pg';
import {AccessError} from './membership.js';

export interface DigestSource {updateId:string;body:string}
export type DigestSelector=(sources:DigestSource[])=>Promise<unknown>;
export interface DigestContent {text:string;blocks:Array<Record<string,unknown>>;sourceIds:string[]}
const categories=[['progress','Progress'],['blockers','Blockers'],['help','Requests for help']] as const;

function record(value:unknown):value is Record<string,unknown> {
 return !!value&&typeof value==='object'&&!Array.isArray(value);
}
function firstName(name:string) {
 const parts=name.split(/\s+/).filter(Boolean);
 return parts[0]==='Jian'&&parts[1]==='Wei'?'Jian Wei':parts[0]??'Team member';
}

/** Reads only published bodies; the model never receives identity or goal data. */
export async function prepareDigest(db:Pool,departmentId:string,start:Date,end:Date,date:string,selector?:DigestSelector):Promise<DigestContent> {
 const result=await db.query<DigestSource&{name:string}>(`SELECT DISTINCT ON (d.user_id,d.update_date) d.id AS "updateId",d.body,u.name
  FROM daily_updates d JOIN users u ON u.id=d.user_id
  JOIN memberships m ON m.user_id=d.user_id AND m.department_id=d.department_id AND m.deleted_at IS NULL
  JOIN approved_emails a ON a.email=lower(btrim(u.email))
  WHERE d.department_id=$1 AND d.created_at>$2 AND d.created_at<=$3
  ORDER BY d.user_id,d.update_date,d.created_at DESC,d.id DESC`,[departmentId,start,end]);
 const lines=['Daily team update · '+date];
 const blocks:Array<Record<string,unknown>>=[{type:'section',text:{type:'plain_text',text:lines[0]!}}];
 function plain(text:string) {lines.push(text);blocks.push({type:'section',text:{type:'plain_text',text}});}
 const written=result.rows.filter(source=>source.body.trim());
 if(!result.rows.length)plain('No updates posted since the previous digest.');
 else if(!written.length)plain('Goal statuses were saved, with no written updates.');
 else {
  if(!selector)throw new AccessError(503,'The digest model is not configured.');
  const input=written.map(({updateId,body})=>({updateId,body}));
  if(JSON.stringify(input).length>80000)throw new AccessError(503,'The digest input is too large.');
  const selected=await selector(input);
  if(!record(selected)||Object.keys(selected).sort().join(',')!=='blockers,help,progress')throw new AccessError(503,'The digest model returned an invalid selection.');
  let total=0;
  for(const [category,label] of categories) {
   const entries=selected[category];
   if(!Array.isArray(entries)||entries.length>5)throw new AccessError(503,'The digest model returned an invalid selection.');
   if(entries.length){lines.push('\n'+label);blocks.push({type:'section',text:{type:'mrkdwn',text:'*'+label+'*'}});}
   for(const entry of entries) {
    if(!record(entry)||Object.keys(entry).sort().join(',')!=='quote,updateId')throw new AccessError(503,'The digest model returned an invalid selection.');
    const source=written.find(source=>source.updateId===entry.updateId),quote=entry.quote;
    if(!source||typeof quote!=='string'||!quote.trim()||quote.length>180||!source.body.includes(quote)||++total>10)
     throw new AccessError(503,'The digest model returned an ungrounded selection.');
    plain('• '+firstName(source.name)+': '+quote.split(/\s+/).join(' ').trim());
   }
  }
  if(!total)plain('No highlights selected.');
 }
 const text=lines.join('\n');
 if(text.length>2900)throw new AccessError(503,'The digest is too large.');
 return {text,blocks,sourceIds:result.rows.map(source=>source.updateId)};
}
