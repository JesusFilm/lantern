import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startSlackScheduler} from './slack-scheduler.js';

test('the scheduler runs immediately, avoids overlapping ticks and waits for its active tick when stopped',async t=>{
 t.mock.timers.enable({apis:['setInterval']});
 let calls=0,finish:()=>void=()=>{},stopped=false;
 const pending=new Promise<void>(resolve=>{finish=resolve;});
 const stop=startSlackScheduler({tick:async()=>{calls++;await pending;return{failures:0};}});
 assert.equal(calls,1);
 t.mock.timers.tick(120000);assert.equal(calls,1,'a slow provider does not start overlapping runs');
 const stopping=stop().then(()=>{stopped=true;});
 await Promise.resolve();assert.equal(stopped,false);
 finish();await stopping;
 t.mock.timers.tick(120000);assert.equal(calls,1,'stopping cancels future ticks');
});

test('a thrown scheduler failure is observable on each failing tick', async t => {
  t.mock.timers.enable({apis:['setInterval']});
  let errors = 0;
  const stop = startSlackScheduler({async tick(){throw Error();}}, undefined, () => { errors++; });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(60_000);
  await stop();
  assert.equal(errors, 2);
});
