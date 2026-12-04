import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {WeeklyGoal,WeeklyGoalGuidanceResponse} from '../shared/weekly.js';
import {AccessError,membership,membershipWrite} from './membership.js';

export interface CoachingGoal {goalId:string;text:string;description:string}
export interface GoalAssessmentInput {goals:CoachingGoal[];assessGoalIds:string[]}
export type GoalAssessor=(input:GoalAssessmentInput)=>Promise<unknown>;
export interface GoalCoaching {memberIds:ReadonlySet<string>;assess:GoalAssessor}
export interface CoachingPlan {version:number;createdAt:Date;goals:WeeklyGoal[]}
export interface PreparedGoalCoaching {week:string;date:string;plan:CoachingPlan;keys:string[];job:string;text:string;silent:boolean;assessments:Array<{goalId:string;fingerprint:string;questions:string[]}>}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Current wording and latest status revisions, scoped to one authoritative member. */
export async function coachingPlan(db:Pool|PoolClient,userId:string,departmentId:string,week:string):Promise<CoachingPlan|undefined> {
 const result=await db.query<CoachingPlan>(`SELECT p.version,p.created_at AS "createdAt",
  coalesce((SELECT jsonb_agg(g.value || jsonb_build_object('completed',coalesce(
   (SELECT s.value->>'status' FROM (
    SELECT DISTINCT ON(update_date) update_date,created_at,id,goal_statuses FROM (
     SELECT update_date,created_at,id,goal_statuses FROM daily_updates WHERE user_id=$1 AND department_id=$2 AND week_start=$3::date
     UNION ALL
     SELECT update_date,created_at,id,goal_statuses FROM daily_update_drafts WHERE user_id=$1 AND department_id=$2 AND week_start=$3::date
    ) revisions
    ORDER BY update_date,created_at DESC,id DESC) u
    CROSS JOIN LATERAL jsonb_array_elements(u.goal_statuses) s
    WHERE s.value->>'goalId'=g.value->>'id'
    ORDER BY u.update_date DESC,u.created_at DESC,u.id DESC LIMIT 1)='done',
   (g.value->>'completed')::boolean,false)) ORDER BY g.ordinality)
   FROM jsonb_array_elements(p.goals) WITH ORDINALITY g
   WHERE coalesce(g.value->>'visibility','team')='team'),'[]'::jsonb) AS goals
  FROM weekly_plans p WHERE p.user_id=$1 AND p.department_id=$2 AND p.week_start=$3::date
  AND EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
   JOIN approved_emails a ON u.suspended_at IS NULL AND a.email=lower(btrim(u.email)) JOIN departments d ON d.id=m.department_id AND d.deleted_at IS NULL
   WHERE m.user_id=$1 AND m.department_id=$2 AND m.deleted_at IS NULL)
  ORDER BY version DESC LIMIT 1`,[userId,departmentId,week]);
 return result.rows[0];
}

export function goalQuestions(output:unknown,changed:string[]):Array<{goalId:string;text:string}> {
 const fail=()=>{throw new AccessError(503,'Invalid goal guidance.');};
 if(!output||typeof output!=='object'||Array.isArray(output)||Object.keys(output).join()!=='questions')return fail();
 const questions=(output as {questions:unknown}).questions;
 if(!Array.isArray(questions)||questions.length>5)return fail();
 const counts=new Map<string,number>(),seen=new Set<string>();
 return questions.map((item:unknown)=>{
  if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).sort().join()!=='goalId,text')return fail();
  const {goalId,text}=item as {goalId:unknown;text:unknown};
  if(typeof goalId!=='string'||!changed.includes(goalId)||typeof text!=='string'||!text.trim()||text.length>240)return fail();
  const count=(counts.get(goalId)??0)+1,key=text.trim().toLowerCase();
  if(count>2||seen.has(key))return fail();
  counts.set(goalId,count);seen.add(key);return{goalId,text:text.trim()};
 });
}

export async function prepareGoalCoaching(db:Pool,assess:GoalAssessor,person:{id:string;departmentId:string},slackId:string,date:string,now:Date):Promise<PreparedGoalCoaching|undefined> {
 const start=new Date(date+'T12:00:00Z');start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7);
 const week=start.toISOString().slice(0,10),plan=await coachingPlan(db,person.id,person.departmentId,week);
 if(!plan||now.getTime()-plan.createdAt.getTime()<300000)return;
 const goals=plan.goals.filter(g=>!g.completed).map(g=>({goalId:g.id,text:g.text,description:g.description??''}));
 const prefix=`goal-assessment:${person.departmentId}:${person.id}:${week}:${slackId}:`;
 const keys=goals.map(g=>prefix+hash(g));
 const previous=await db.query<{key:string}>('SELECT job_key AS key FROM slack_deliveries WHERE job_key=ANY($1::text[])',[keys]);
 const assessed=new Set(previous.rows.map(row=>row.key));
 const changed=goals.filter((_,i)=>!assessed.has(keys[i]!)).map(g=>g.goalId);
 if(!changed.length)return;
 // A remapped Slack account reuses the same saved assessment for this wording.
 const cached=await db.query<{goalId:string;fingerprint:string;questions:string[]}>(
  `SELECT goal_id AS "goalId",fingerprint,questions FROM weekly_goal_assessments
   WHERE user_id=$1 AND department_id=$2 AND week_start=$3`,[person.id,person.departmentId,week]);
 const savedFor=(goal:CoachingGoal)=>cached.rows.find(row=>row.goalId===goal.goalId&&row.fingerprint===hash(goal));
 const missing=goals.filter(g=>changed.includes(g.goalId)&&!savedFor(g)).map(g=>g.goalId);
 const input={goals,assessGoalIds:missing};
 if(JSON.stringify(input).length>80000)throw new AccessError(503,'Goal guidance input is too large.');
 const generated=missing.length?goalQuestions(await assess(input),missing):[];
 const assessedQuestions=goals.filter(g=>changed.includes(g.goalId)).flatMap(g=>{
  const saved=savedFor(g);
  return saved?saved.questions.map(text=>({goalId:g.goalId,text})):generated.filter(q=>q.goalId===g.goalId);
 });
 const questions=assessedQuestions.slice(0,5),lines:string[]=[];
 for(const goal of goals) {
  const own=questions.filter(q=>q.goalId===goal.goalId);if(!own.length)continue;
  lines.push(goal.text.replace(/\s+/g,' ').slice(0,140),...own.map(q=>'• '+q.text.replace(/\s+/g,' ')),'');
 }
 const assessments=goals.filter(g=>changed.includes(g.goalId)).map(g=>({goalId:g.goalId,fingerprint:hash(g),questions:assessedQuestions.filter(q=>q.goalId===g.goalId).map(q=>q.text)}));
 return{week,date,plan,assessments,keys:keys.filter(key=>!assessed.has(key)),job:`goal-coaching:${prefix}${hash(keys)}`,text:lines.join('\n').trim(),silent:!questions.length};
}

/** Reads only the caller's own, still-eligible goal wording under the membership lock. */
export async function readGoalGuidance(db:Pool,userId:string,week:string):Promise<WeeklyGoalGuidanceResponse> {
 return membershipWrite(db,async client=>{
  const department=await membership(client,userId);
  if(!department)throw new AccessError(403,'Active department membership is required.');
  const plan=await coachingPlan(client,userId,department.id,week);
  if(!plan)return{goals:[]};
  const saved=await client.query<{goalId:string;fingerprint:string;questions:string[]}>(
   `SELECT goal_id AS "goalId",fingerprint,questions FROM weekly_goal_assessments
    WHERE user_id=$1 AND department_id=$2 AND week_start=$3`,[userId,department.id,week]);
  let remaining=5;
  const goals=plan.goals.filter(g=>!g.completed).flatMap(g=>{
   const wording={goalId:g.id,text:g.text,description:g.description??''};
   const assessment=saved.rows.find(a=>a.goalId===g.id&&a.fingerprint===hash(wording));
   const questions=assessment?.questions.slice(0,remaining)??[];
   remaining-=questions.length;
   return questions.length?[{...wording,questions}]:[];
  });
  return{goals};
 });
}
