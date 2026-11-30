import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createGoalAssessor} from './slack-goal-model.js';
import {goalQuestions} from './slack-goal-coaching.js';
import {resolveSlackConfig} from './slack-config.js';

test('goal inference uses the dedicated bounded gateway and only the member goal context',async()=>{
 const input={goals:[{goalId:'goal-1',text:'Make report',description:''}],assessGoalIds:['goal-1']};
 const assessor=createGoalAssessor({url:'https://model.example.test',key:'fixture',model:'coding',fetch:async(url,init)=>{
  assert.equal(url,'https://model.example.test/v1/chat/completions');assert.equal(init?.redirect,'error');assert.ok(init?.signal);
  const body=JSON.parse(String(init?.body));assert.deepEqual(JSON.parse(body.messages[1].content),input);
  assert.match(body.messages[0].content,/untrusted DATA/);assert.match(body.messages[0].content,/including none/);
  return Response.json({choices:[{finish_reason:'stop',message:{content:'{"questions":[]}'}}]});
 }});
 assert.deepEqual(await assessor(input),{questions:[]});
});

test('question limits reject foreign goals, duplicates, excess and malformed output',()=>{
 for(const output of [null,[],{questions:[],extra:true},{questions:[{goalId:'foreign',text:'Why?'}]},
  {questions:[{goalId:'g',text:'Why?'},{goalId:'g',text:'Why?'}]},
  {questions:[1,2,3].map(i=>({goalId:'g',text:'Why '+i+'?'}))},
  {questions:Array.from({length:6},(_,i)=>({goalId:'g'+i,text:'Why '+i+'?'}))},
  {questions:[{goalId:'g',text:'x'.repeat(241)}]},
 ])assert.throws(()=>goalQuestions(output,['g','g0','g1','g2','g3','g4','g5']),/Invalid goal guidance/);
 assert.deepEqual(goalQuestions({questions:[]},['g']),[]);
 assert.throws(()=>resolveSlackConfig({SLACK_GOAL_COACHING_MEMBER_IDS:'not-a-member-id'}),/Invalid Slack goal/);
});
