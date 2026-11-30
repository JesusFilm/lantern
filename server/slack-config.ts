import type {DigestModelConfig} from './slack-digest-model.js';

export interface SlackRuntimeConfig {
 token:string;workspaceId:string;appId:string;signingSecret:string;digest:DigestModelConfig;goalCoachingMemberIds:ReadonlySet<string>;
}

export function resolveSlackConfig(env:NodeJS.ProcessEnv):SlackRuntimeConfig|undefined {
 const {SLACK_BOT_TOKEN:token,SLACK_WORKSPACE_ID:workspaceId,SLACK_APP_ID:appId,SLACK_SIGNING_SECRET:signingSecret,
  SLACK_DIGEST_BASE_URL:baseUrl,SLACK_DIGEST_API_KEY:key,SLACK_DIGEST_MODEL:model}=env;
 const goalIds=env.SLACK_GOAL_COACHING_MEMBER_IDS?.trim()?env.SLACK_GOAL_COACHING_MEMBER_IDS.split(',').map(value=>value.trim().toLowerCase()):[];
 if(goalIds.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))throw new Error('Invalid Slack goal coaching member IDs.');
 const values=[token,workspaceId,appId,signingSecret,baseUrl,key,model];
 if(values.every(value=>value===undefined)&&!goalIds.length)return undefined;
 try {
  if(!token||!token.startsWith('xoxb-')||!workspaceId||!/^T[A-Z0-9]+$/.test(workspaceId)||!appId||!/^A[A-Z0-9]+$/.test(appId)
   ||!signingSecret||!/^[a-f0-9]{32}$/i.test(signingSecret)||!baseUrl||!key||!model
   ||values.some(value=>!value||/\s/.test(value)||value.length>4096))throw new Error();
  const url=new URL(baseUrl);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error();
  return {token,workspaceId,appId,signingSecret,goalCoachingMemberIds:new Set(goalIds),digest:{url:baseUrl.replace(/\/$/,''),key,model}};
 } catch {throw new Error('Invalid Slack configuration. Set all bot, signing and dedicated HTTPS digest settings.');}
}
