import assert from 'node:assert/strict';
import {test} from 'node:test';
import {slackReminder} from '../shared/slack-reminders.js';
import messages from '../shared/slack-reminders.json' with {type:'json'};

test('twenty distinct encouraging reminders rotate across consecutive workday hours and remain stable on retry',()=>{
 assert.equal(messages.length,20);assert.equal(new Set(messages).size,20);
 const delivered:string[]=[];
 for(const date of ['2026-11-30','2026-12-01','2026-12-02'])for(let hour=10;hour<=16;hour++) {
  const text=slackReminder('member',date,hour);
  assert.equal(text,slackReminder('member',date,hour));
  assert.ok(messages.includes(text));delivered.push(text);
 }
 assert.equal(new Set(delivered.slice(0,20)).size,20);
 assert.equal(delivered[0],delivered[20]);
 assert.notEqual(slackReminder('member','2026-11-30',10),slackReminder('peer','2026-11-30',10));
});

test('score encouragement is factual and optional; only available podium places are mentioned',()=>{
 assert.doesNotMatch(slackReminder('member','2026-11-30',10),/points|place \(/);
 for(const [place,points,label] of [[1,5,'first'],[2,3,'second'],[3,2,'third']] as const) {
  const text=slackReminder('member','2026-11-30',10,{weeklyPoints:8,nextPlace:place});
  assert.match(text,/8 points this week/);assert.ok(text.includes(`${label} place (${points} points)`));
 }
 const full=slackReminder('member','2026-11-30',10,{weeklyPoints:1,nextPlace:4});
 assert.match(full,/1 point this week/);assert.doesNotMatch(full,/podium|place \(/);
 const fresh=slackReminder('member','2026-11-30',10,{weeklyPoints:0,nextPlace:1});
 assert.match(fresh,/chance to learn/);assert.doesNotMatch(fresh,/behind|last|0 points/);
});
