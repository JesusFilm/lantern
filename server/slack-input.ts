import {createHmac,timingSafeEqual} from 'node:crypto';
import {Router,raw,type Request,type Response} from 'express';
import type {Pool} from 'pg';
import type {SlackConnection} from './slack-bot.js';
import {AccessError} from './membership.js';
import {resolveFeatureConfig,type FeatureConfig} from './features.js';
import {slackUpdateForms} from './slack-update-forms.js';

function record(value:unknown):value is Record<string,unknown> {return !!value&&typeof value==='object'&&!Array.isArray(value);}

function field(value:unknown,...keys:string[]):unknown {
 for(const key of keys){if(!record(value))return undefined;value=value[key];}
 return value;
}

/** Slack has its own raw-body credential boundary, before browser JSON/origin handling. */
export function slackInputRoutes(db:Pool,options:{slack?:SlackConnection;features?:FeatureConfig;now?:()=>Date}) {
 const router=Router(),connection=options.slack,now=options.now??(()=>new Date()),features=options.features??resolveFeatureConfig({},'production');
 const forms=connection?slackUpdateForms(db,connection,features,now):undefined;
 router.use('/integrations/slack',raw({type:'application/x-www-form-urlencoded',limit:'64kb'}));
 function signed(req:Request) {
  if(!connection?.signingSecret)throw new AccessError(404,'Not found.');
  const timestamp=req.get('X-Slack-Request-Timestamp'),signature=req.get('X-Slack-Signature');
  if(!timestamp||!/^\d{10,12}$/.test(timestamp)||Math.abs(now().getTime()/1000-Number(timestamp))>300||!signature||!/^v0=[a-f0-9]{64}$/.test(signature)||!Buffer.isBuffer(req.body))
   throw new AccessError(401,'A valid Slack signature is required.');
  const expected='v0='+createHmac('sha256',connection.signingSecret).update('v0:'+timestamp+':').update(req.body).digest('hex');
  if(!timingSafeEqual(Buffer.from(expected),Buffer.from(signature)))throw new AccessError(401,'A valid Slack signature is required.');
  return new URLSearchParams(req.body.toString('utf8'));
 }
 function workspace(team:unknown,app:unknown) {
  if(team!==connection!.workspaceId||app!==connection!.appId)throw new AccessError(403,'This Slack workspace or app is not connected.');
 }
 function failure(res:Response,error:unknown,submission=false) {
  const status=error instanceof AccessError?error.status:503;
  const message=error instanceof AccessError?error.message:'The update could not be saved. Your text is still here; try again.';
  if(submission&&[400,409,503].includes(status))res.json({response_action:'errors',errors:{update:message}});
  else res.status(status).json({error:message});
 }
 async function open(slackId:unknown,trigger:unknown) {
  if(typeof trigger!=='string'||!trigger||trigger.length>1000)throw new AccessError(400,'Open an update form from Slack.');
  const view=await forms!.open(slackId);
  await connection!.client.openView(trigger,view);
 }
 router.post('/integrations/slack/commands',async(req,res)=>{
  try {
   const fields=signed(req);workspace(fields.get('team_id'),fields.get('api_app_id'));
   if(fields.get('command')!=='/lantern')throw new AccessError(400,'Use /lantern to post an update.');
   await open(fields.get('user_id'),fields.get('trigger_id'));res.sendStatus(200);
  } catch(error) {failure(res,error);}
 });
 router.post('/integrations/slack/actions',async(req,res)=>{
  let submission=false;
  try {
   const fields=signed(req);let payload:unknown;
   try {payload=JSON.parse(fields.get('payload')??'');}catch {throw new AccessError(400,'Invalid Slack payload.');}
   if(!record(payload))throw new AccessError(400,'Invalid Slack payload.');
   workspace(field(payload,'team','id'),payload.api_app_id);
   if(payload.type==='block_actions'&&Array.isArray(payload.actions)&&payload.actions.length===1&&field(payload.actions[0],'action_id')==='lantern-update') {
    await open(field(payload,'user','id'),payload.trigger_id);res.json({});return;
   }
   if(payload.type!=='view_submission'||field(payload,'view','callback_id')!=='lantern-update')throw new AccessError(400,'Unsupported Slack action.');
   submission=true;
   const formId=field(payload,'view','private_metadata'),body=field(payload,'view','state','values','update','body','value');
   if(typeof formId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(formId))throw new AccessError(400,'Open a new update form with /lantern.');
   if(typeof body!=='string')throw new AccessError(400,'Write an update using 1–4,000 characters.');
   await forms!.submit(field(payload,'user','id'),formId,body);res.json({});
  } catch(error) {failure(res,error,submission);}
 });
 return router;
}
