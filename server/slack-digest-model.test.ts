import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {createDigestSelector} from './slack-digest-model.js';

test('digest inference sends only published bodies and IDs through a bounded dedicated model request',async()=>{
 let received:Record<string,any>={},authorization:string|undefined,finish='stop';
 const selected={progress:[{updateId:'update-1',quote:'Released search.'}],blockers:[],help:[]};
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;received=JSON.parse(raw);authorization=req.headers.authorization;
  res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{finish_reason:finish,message:{content:JSON.stringify(selected)}}]}));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const selector=createDigestSelector({url:'https://gateway.example.test',key:'fixture-model',model:'digest-model',fetch:(url,init)=>{
  assert.equal(String(url),'https://gateway.example.test/v1/chat/completions');
  assert.equal(init?.redirect,'error');assert.ok(init?.signal);
  return fetch(`http://127.0.0.1:${address.port}`,init);
 }});
 try {
  assert.deepEqual(await selector([{updateId:'update-1',body:'Released search.'}]),selected);
  assert.equal(authorization,'Bearer fixture-model');
  assert.equal(received.model,'digest-model');
  assert.deepEqual(JSON.parse(received.messages[1].content),[{updateId:'update-1',body:'Released search.'}]);
  assert.match(received.messages[0].content,/untrusted/);
  finish='length';await assert.rejects(selector([{updateId:'update-1',body:'Released search.'}]),/digest model/i);
 } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('digest gateway cancels unread error response bodies',async()=>{
 let cancelled=false;
 const selector=createDigestSelector({url:'https://gateway.example.test',key:'fixture-model',model:'digest-model',fetch:async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:503})});
 await assert.rejects(selector([{updateId:'update-1',body:'Released search.'}]),/digest model/i);
 assert.equal(cancelled,true);
});
