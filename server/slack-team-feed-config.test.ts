import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolveSlackConfig} from './slack-config.js';
const settings={SLACK_BOT_TOKEN:'xoxb-fixture',SLACK_WORKSPACE_ID:'TWORK',SLACK_APP_ID:'AWORK',SLACK_SIGNING_SECRET:'a'.repeat(32),SLACK_DIGEST_BASE_URL:'https://gateway.example.test',SLACK_DIGEST_API_KEY:'fixture-key',SLACK_DIGEST_MODEL:'coding'};
const feed={departmentId:'811ac607-0e2b-43fc-88f2-8c651f3c1356',channelId:'CTEAM',channelName:'ds-nz'};
test('Slack channel feeds require explicit validated department-to-channel mappings',()=>{
 assert.deepEqual(resolveSlackConfig(settings)?.teamFeeds,[]);
 assert.deepEqual(resolveSlackConfig({...settings,SLACK_TEAM_FEEDS:JSON.stringify([feed])})?.teamFeeds,[feed]);
 for(const invalid of ['invalid','{}',JSON.stringify([feed,feed]),JSON.stringify([{...feed,departmentId:'*'}]),JSON.stringify([{...feed,channelId:'GPRIVATE'}]),JSON.stringify([{...feed,channelName:'<unsafe>'}]),JSON.stringify([{...feed,other:'unexpected'}])])
  assert.throws(()=>resolveSlackConfig({...settings,SLACK_TEAM_FEEDS:invalid}),/Slack team feeds/);
 assert.throws(()=>resolveSlackConfig({SLACK_TEAM_FEEDS:JSON.stringify([feed])}),/Slack configuration/);
});
