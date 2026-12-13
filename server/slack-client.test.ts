import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {createSlackClient} from './slack-client.js';

test('channel history is bounded, read-only and excludes bot/system messages',async()=>{
 let output:unknown={ok:true,has_more:true,messages:[
  {user:'UMEMBER',ts:'1795482000.000001',text:'Hello &amp; welcome'},
  {user:'UMEMBER',ts:'1795482001.000001',text:'A file',subtype:'file_share'},
  {user:'UBOT',bot_id:'BBOT',ts:'1795482002.000001',text:'Automation'},
  {user:'UMEMBER',subtype:'channel_join',ts:'1795482003.000001',text:'Joined'},
 ]};
 const client=createSlackClient({token:'fixture-token',workspaceId:'TWORK',fetch:async(url,init)=>{
  assert.equal(String(url),'https://slack.com/api/conversations.history');assert.equal(init?.redirect,'error');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(init?.body))),{channel:'CTEAM',oldest:'1795480000',latest:'1795490000',limit:'100',inclusive:'true'});
  return Response.json(output);
 }});
 assert.ok(client.readChannelHistory);
 assert.deepEqual(await client.readChannelHistory('CTEAM','1795480000','1795490000'),{
  messages:[{user:'UMEMBER',ts:'1795482000.000001',text:'Hello &amp; welcome'},{user:'UMEMBER',ts:'1795482001.000001',text:'A file'}],hasMore:true,
 });
 for(const bad of [{ok:false,error:'missing_scope',detail:'fixture-token'},{ok:true,messages:[{user:'UMEMBER',ts:'bad',text:'x'}]},{ok:true,messages:Array(101).fill({})}]){
  output=bad;await assert.rejects(client.readChannelHistory('CTEAM','1795480000','1795490000'),error=>{assert.doesNotMatch(String(error),/fixture-token|missing_scope/);return true;});
 }
});

test('Slack transport uses bounded authenticated requests and accepts only active human accounts in its workspace',async()=>{
 const calls:Array<{path:string;authorization:string|undefined;body:unknown}>=[];
 let output:unknown={ok:true,user:{id:'UMEMBER',team_id:'TWORK',deleted:false,is_bot:false,profile:{email:'member@example.test'}}};
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  calls.push({path:req.url!,authorization:req.headers.authorization,body:req.headers['content-type']==='application/x-www-form-urlencoded'?Object.fromEntries(new URLSearchParams(raw)):JSON.parse(raw)});
  res.setHeader('content-type','application/json');res.end(JSON.stringify(output));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const client=createSlackClient({token:'fixture-token',workspaceId:'TWORK',fetch:(url,init)=>{
  assert.equal(init?.redirect,'error');assert.ok(init?.signal);
  return fetch(`http://127.0.0.1:${address.port}`+new URL(String(url)).pathname,init);
 }});
 try {
  assert.deepEqual(await client.lookupUserByEmail('member@example.test'),{id:'UMEMBER',workspaceId:'TWORK',email:'member@example.test'});
  assert.deepEqual(calls[0],{path:'/api/users.lookupByEmail',authorization:'Bearer fixture-token',body:{email:'member@example.test'}});
  output={ok:true,user:{id:'WMEMBER',team_id:'TWORK',profile:{email:'member@example.test'}}};
  assert.equal((await client.lookupUserByEmail('member@example.test'))?.id,'WMEMBER');
  for(const change of [{deleted:true},{is_bot:true},{is_app_user:true},{team_id:'TOTHER'}]) {
   output={ok:true,user:{id:'UMEMBER',team_id:'TWORK',profile:{email:'member@example.test'},...change}};
   assert.equal(await client.lookupUserByEmail('member@example.test'),null);
  }
  output={ok:false,error:'users_not_found'};assert.equal(await client.lookupUserByEmail('missing@example.test'),null);
  output={ok:true,channel:'DENGINEER',ts:'123.456'};
  assert.deepEqual(await client.postMessage({channel:'UMEMBER',text:'Reminder'}),{channel:'DENGINEER',ts:'123.456'});
  output={ok:false,error:'invalid_auth',detail:'fixture-token'};
  await assert.rejects(client.postMessage({channel:'UMEMBER',text:'Reminder'}),error=>{
   assert.doesNotMatch(String(error),/fixture-token|invalid_auth/);return true;
  });
 } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('Slack preserves confirmed rate-limit delay and cancels rejected response bodies',async()=>{
 let cancelled=false;
 const client=createSlackClient({token:'fixture-token',workspaceId:'TWORK',fetch:async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:429,headers:{'Retry-After':'120'}})});
 await assert.rejects(client.postMessage({channel:'UMEMBER',text:'Reminder'}),error=>{
  assert.ok(error&&typeof error==='object'&&'retryAfterSeconds' in error);assert.equal(error.retryAfterSeconds,120);return true;
 });
 assert.equal(cancelled,true);
});

test('Slack directory lookup verifies signed user IDs using the same active human workspace rules',async()=>{
 const calls:string[]=[];
 const client=createSlackClient({token:'fixture-token',workspaceId:'TWORK',fetch:async(url,init)=>{
  calls.push(String(url));assert.deepEqual(JSON.parse(String(init?.body)),{user:'UMEMBER'});
  return Response.json({ok:true,user:{id:'UMEMBER',team_id:'TWORK',profile:{email:'member@example.test'}}});
 }});
 assert.ok(client.lookupUserById);
 assert.deepEqual(await client.lookupUserById('UMEMBER'),{id:'UMEMBER',workspaceId:'TWORK',email:'member@example.test'});
 assert.deepEqual(calls,['https://slack.com/api/users.info']);
});

test('Slack modal transport pushes the goal editor and refreshes its parent with stable input IDs',async()=>{
 const calls:Array<{method:string;body:unknown}>=[];
 let ok=true;
 const client=createSlackClient({token:'fixture-token',workspaceId:'TWORK',fetch:async(url,init)=>{
  assert.equal(new URL(String(url)).origin,'https://slack.com');assert.equal(init?.redirect,'error');
  calls.push({method:new URL(String(url)).pathname,body:JSON.parse(String(init?.body))});
  return Response.json({ok,error:ok?undefined:'private remote error'});
 }});
 const view={type:'modal',blocks:[{type:'input',block_id:'update',element:{type:'plain_text_input',action_id:'body'}}]};
 await client.pushView!('trigger-1',view);await client.updateView!('VPARENT',view,'parent-hash');
 assert.deepEqual(calls,[{method:'/api/views.push',body:{trigger_id:'trigger-1',view}},{method:'/api/views.update',body:{view_id:'VPARENT',view,hash:'parent-hash'}}]);
 ok=false;
 await assert.rejects(client.updateView!('VPARENT',view),error=>{assert.doesNotMatch(String(error),/private remote error|fixture-token/);return true;});
});

test('a delayed modal refresh accepts Slack’s hash conflict without overwriting or retrying the newer view',async()=>{
 let calls=0;
 const client=createSlackClient({token:'fixture-token',workspaceId:'TWORK',fetch:async(_url,init)=>{
  calls++;assert.equal(JSON.parse(String(init?.body)).hash,'older-view-hash');
  return Response.json({ok:false,error:'hash_conflict'});
 }});
 await client.updateView!('VPARENT',{type:'modal'},'older-view-hash');assert.equal(calls,1);
});
