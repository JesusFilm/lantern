import {createSlackBot,type SlackConnection} from './slack-bot.js';
import {slackBotSettingsStore} from './slack-bot-settings.js';
import {Router, type Request} from 'express';
import type {Pool} from 'pg';
import type {SlackPreferences,SlackBotSettings} from '../shared/slack.js';
import {requireFeature, type FeatureConfig} from './features.js';
import {AccessError} from './membership.js';
import {slackPreferencesStore} from './slack-preferences.js';

export function slackSettingsRoutes(db: Pool, requireUser: (req: Request) => Promise<{id:string;email:string}>, features: FeatureConfig, ownerEmail?:string,connection?:SlackConnection,origin?:string,now?:()=>Date) {
  const router = Router(), store = slackPreferencesStore(db,now);
  async function member(req: Request) {
    const user = await requireUser(req);
    requireFeature(features,'slack-updates',user.email);
    return user.id;
  }
  router.get('/api/slack/preferences', async(req,res) => {res.json(await store.get(await member(req)));});
  router.put('/api/slack/preferences', async(req,res) => {
    const id = await member(req), body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some(key => !['timezone','workdays','notificationsEnabled'].includes(key)))
      throw new AccessError(400,'Supply only timezone, workdays and notification preference.');
    res.json(await store.put(id,body as SlackPreferences));
  });
  const bot=slackBotSettingsStore(db,ownerEmail);
  router.get('/api/slack/bot',async(req,res)=>{res.json({...await bot.get(await member(req)),configured:!!connection});});
  router.put('/api/slack/bot',async(req,res)=>{
    const id=await member(req),body:unknown=req.body;
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['mode','channelId','engineerId'].includes(key)))
      throw new AccessError(400,'Supply only delivery mode, digest channel and engineer.');
    await bot.get(id);
    if((body as SlackBotSettings).mode !== 'off' && !connection)throw new AccessError(503,'Slack is not configured.');
    res.json({...await bot.put(id,body as SlackBotSettings),configured:!!connection});
  });
  router.post('/api/slack/bot/test',async(req,res)=>{
    const id=await member(req);
    await bot.get(id);
    if(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length)throw new AccessError(400,'The test sends only to your own Slack account.');
    if(!connection||!origin)throw new AccessError(503,'Slack is not configured.');
    res.json(await createSlackBot({db,connection,origin,ownerEmail,features,now}).test(id));
  });
  return router;
}
