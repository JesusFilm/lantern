import type {DigestModelConfig} from './slack-digest-model.js';
import type {SlackTeamFeed} from './slack-bot.js';

export interface SlackRuntimeConfig {
 token:string;workspaceId:string;appId:string;signingSecret:string;digest:DigestModelConfig;goalCoachingMemberIds:ReadonlySet<string>;teamFeeds:SlackTeamFeed[];
}

export function resolveSlackConfig(env:NodeJS.ProcessEnv):SlackRuntimeConfig|undefined {
 const {SLACK_BOT_TOKEN:token,SLACK_WORKSPACE_ID:workspaceId,SLACK_APP_ID:appId,SLACK_SIGNING_SECRET:signingSecret,
  SLACK_DIGEST_BASE_URL:baseUrl,SLACK_DIGEST_API_KEY:key,SLACK_DIGEST_MODEL:model}=env;
 const goalIds=env.SLACK_GOAL_COACHING_MEMBER_IDS?.trim()?env.SLACK_GOAL_COACHING_MEMBER_IDS.split(',').map(value=>value.trim().toLowerCase()):[];
 if(goalIds.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))throw new Error('Invalid Slack goal coaching member IDs.');
 const values=[token,workspaceId,appId,signingSecret,baseUrl,key,model];
 if(values.every(value=>value===undefined)&&!goalIds.length&&!env.SLACK_TEAM_FEEDS?.trim())return undefined;
 let teamFeeds:SlackTeamFeed[]=[];
 try{
  const parsed:unknown=env.SLACK_TEAM_FEEDS?.trim()?JSON.parse(env.SLACK_TEAM_FEEDS):[];
  if(!Array.isArray(parsed)||parsed.length>20)throw new Error();
  const departments=new Set<string>();
  for(const value of parsed){
   if(!value||typeof value!=='object'||Object.keys(value).sort().join(',')!=='channelId,channelName,departmentId'
    ||typeof value.departmentId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.departmentId)
    ||typeof value.channelId!=='string'||!/^C[A-Z0-9]+$/.test(value.channelId)
    ||typeof value.channelName!=='string'||!/^[-_a-z0-9]{1,80}$/.test(value.channelName)||departments.has(value.departmentId))throw new Error();
   departments.add(value.departmentId);teamFeeds.push(value);
  }
 }catch{throw new Error('Invalid Slack team feeds. Supply explicit public channel mappings for unique departments.');}
 try {
  if(!token||!token.startsWith('xoxb-')||!workspaceId||!/^T[A-Z0-9]+$/.test(workspaceId)||!appId||!/^A[A-Z0-9]+$/.test(appId)
   ||!signingSecret||!/^[a-f0-9]{32}$/i.test(signingSecret)||!baseUrl||!key||!model
   ||values.some(value=>!value||/\s/.test(value)||value.length>4096))throw new Error();
  const url=new URL(baseUrl);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error();
  return {token,workspaceId,appId,signingSecret,goalCoachingMemberIds:new Set(goalIds),teamFeeds,digest:{url:baseUrl.replace(/\/$/,''),key,model}};
 } catch {throw new Error('Invalid Slack configuration. Set all bot, signing and dedicated HTTPS digest settings.');}
}
