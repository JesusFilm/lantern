import {Router,type Request,type Response,type NextFunction} from 'express';
import type {Pool} from 'pg';
import {AccessError} from './membership.js';
import {requireFeature,type FeatureConfig} from './features.js';
import {teamAPITokenStore} from './team-api-tokens.js';
import {availabilityStore} from './availability.js';
import type {TeamAvailabilityView} from '../shared/availability.js';
import {teamPointsRoutes} from './team-points-http.js';
import {teamWeeklyRoutes} from './team-weekly-http.js';
import {githubAvatarRoutes} from './github-avatar-http.js';
import type {AvatarOptions} from './github-avatars.js';
import type {SlackConnection} from './slack-bot.js';
import {teamSlackFeed} from './team-slack-feed.js';
import {SlackRateLimitError} from './slack-client.js';

export function teamAPIRoutes(db:Pool,requireUser:(req:Request)=>Promise<{id:string;email:string}>,features:FeatureConfig,avatars?:AvatarOptions,localUserId?:string,now:()=>Date=()=>new Date(),slack?:SlackConnection){
 const router=Router(),tokens=teamAPITokenStore(db,localUserId);
 async function manager(req:Request){
  const user=await requireUser(req);requireFeature(features,'team-api',user.email);return user;
 }
 router.get('/api/team-api-tokens',async(req,res)=>{const user=await manager(req);res.json({tokens:await tokens.list(user.id)});});
 router.post('/api/team-api-tokens',async(req,res)=>{
  const user=await manager(req);
  if(!req.body||Array.isArray(req.body)||Object.keys(req.body).some(key=>key!=='name')||typeof req.body.name!=='string')throw new AccessError(400,'Supply only a name for this token.');
  res.status(201).json(await tokens.create(user.id,req.body.name));
 });
 router.delete('/api/team-api-tokens/:id',async(req,res)=>{
  const user=await manager(req),id=String(req.params.id);
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw new AccessError(400,'Choose a valid token.');
  await tokens.revoke(user.id,id);res.sendStatus(204);
 });
 async function bearer(req:Request){
  if(features.states.get('team-api')==='off')throw new AccessError(404,'Not found.');
  const match=/^Bearer (\S+)$/i.exec(req.headers.authorization??'');
  if(!match)throw new AccessError(401,'A team API bearer token is required.');
  const user=await tokens.authenticate(match[1]!);requireFeature(features,'team-api',user.email);return user;
 }
 router.use(teamWeeklyRoutes(db,bearer,'/api/v1/team-updates',false));
 router.get('/api/v1/team-availability',async(req,res)=>{
  const user=await bearer(req);
  requireFeature(features,'team-availability',user.email);
  if(Object.keys(req.query).some(key=>key!=='date') || typeof req.query.date!=='string')
    throw new AccessError(400,'Choose a valid calendar date.');
  const view=await availabilityStore(db).read(user.id,req.query.date,false,user.departmentId);
  const result:TeamAvailabilityView={date:view.date,workdays:view.workdays,sources:view.sources,notices:view.notices.map(notice=>({
    memberId:notice.memberId,source:notice.source,kind:notice.kind,startDate:notice.startDate,endDate:notice.endDate,
    startTime:notice.startTime,endTime:notice.endTime,sourceUrl:notice.sourceUrl,observedAt:notice.observedAt,evidence:notice.evidence,partialDuration:notice.partialDuration,
  }))};
  res.json(result);
 });
 const slackMessages=teamSlackFeed(db,slack,now);
 router.get('/api/v1/team-slack-messages',async(req,res)=>{
  res.set('Cache-Control','no-store');
  const actor=await bearer(req);
  if(Object.keys(req.query).length)throw new AccessError(400,'This feed does not accept query parameters.');
  try{res.json(await slackMessages(actor));}catch(error){
   if(error instanceof SlackRateLimitError)res.set('Retry-After',String(error.retryAfterSeconds));
   throw error;
  }
 });
 router.use(teamPointsRoutes(db,bearer,features,'/api/v1/team-points',now));
 router.use(githubAvatarRoutes(db,bearer,avatars,'/api/v1/github-avatars/:username'));
 router.use('/api/v1',(error:unknown,_req:Request,res:Response,next:NextFunction)=>{
  if(error instanceof AccessError && error.status===401)res.set('WWW-Authenticate','Bearer realm="Lantern team API"');
  next(error);
 });
 return router;
}
