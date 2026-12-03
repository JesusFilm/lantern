import type { GoalStatus, WeeklyGoalDraft } from "../../shared/weekly.js";
import { createDatabase } from "../../server/database.js";
import { localAccount } from "../../server/local-access.js";
import { membership, membershipWrite } from "../../server/membership.js";
import { memberCalendarDay } from "../../server/slack-preferences.js";
import { weeklyStore } from "../../server/weekly.js";
import { focusStore } from "../../server/focus.js";

import { seedPlanningHistory } from "./planning-history.js";

const url = new URL(process.env.DATABASE_URL!);
const planning = url.pathname === "/lantern_planning_trial_320" && url.username === "lh320_planning_runtime";
const caption = url.pathname === "/lantern_weekly_history_320" && url.username === "lh320_runtime";
if (process.env.LANTERN_ENV !== "local" || url.hostname !== "127.0.0.1" || !(planning || caption))
  throw Error("Use the dedicated local prototype database.");
const db = createDatabase(url.href);
const goal = (text: string, description: string, visibility: WeeklyGoalDraft["visibility"] = "team", completed = false): WeeklyGoalDraft =>
  ({text,description,visibility,completed,links:[]});
const weeks: {offset:number;goals:WeeklyGoalDraft[];statuses:GoalStatus[];update:string}[] = [
  {offset:-14,goals:[
    goal("Trace two stalled subtitle handoffs","Follow the River and Cedar clips from translation to caption review. Note where reviewers looked for the pronunciation sheet."),
    goal("Return the festival loan kit","One-off closeout after the screening. The recorder and both radio mics are back at the depot; the receipt closes the loan.","team",true)
  ],statuses:["on-track","done"],update:"Both review threads asked for the pronunciation sheet. Depot receipt filed."},
  {offset:-7,goals:[
    goal("Try a cue sheet with one caption reviewer","Use the Cedar clip to try a one-page cue sheet with speaker names, pronunciation references and a named contact."),
    goal("Sketch a dubbing dashboard","An early idea. The dubbing pilot has since been paused while the studio reviews its remit; no dashboard build agreed.","private")
  ],statuses:["on-track","blocked"],update:"A reviewer marked two missing speaker names. Dashboard work is on hold."},
  {offset:0,goals:[
    goal("Watch a reviewer use the handoff packet","Ask a second caption reviewer to find the speaker notes for the Willow trailer without my walkthrough. Record where they get stuck.","lead"),
    goal("Check whether the studio still needs the dashboard","At the next planning conversation, ask whether the paused dubbing pilot has an owner. Keep the build off the schedule.")
  ],statuses:["on-track","blocked"],update:"Willow packet is ready for a walkthrough. No decision on the dubbing pilot."}
];
// Additional fictional engineering work for the second trial. Stable IDs preserve trial edits on reseed.
const engineeringWork = [
  {offset:-14,id:"968fae51-23ad-4b32-9c80-8ebf006c0b01",text:"Watch QA reproduce a sign-in bug",description:"QA rebuilds the same test accounts for each retest. Observe where the setup instructions leave them guessing."},
  {offset:-7,id:"968fae51-23ad-4b32-9c80-8ebf006c0b02",text:"Try reusable test accounts with QA",description:"Pair with a tester to reset a fictional member and lead before replaying the sign-in issue."},
  {offset:0,id:"968fae51-23ad-4b32-9c80-8ebf006c0b03",text:"Ask QA to rerun the test setup independently",description:"Let a tester start from a fresh checkout and record which account setup steps still require an engineer."},
  {offset:-7,id:"968fae51-23ad-4b32-9c80-8ebf006c0b04",text:"Review two confusing release alerts",description:"On-call engineers saw both a delayed deploy and a failed one reported as failed. Trace which signals distinguish the two."},
  {offset:0,id:"968fae51-23ad-4b32-9c80-8ebf006c0b05",text:"Try clearer release notifications",description:"Show the on-call engineer example delayed and failed deploy messages. Ask which needs action and why."},
];
const shift = (day: string, days: number) => new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10);
try {
  const id = await localAccount(db);
  const dept = (await membership(db,id))!;
  const today = await memberCalendarDay(db,id,new Date());
  const monday = shift(today,-((new Date(today).getUTCDay()+6)%7));
  const focuses = focusStore(db);
  const existing = await focuses.list(id,dept.id);
  const title = planning ? "Team planning pilot" : "Caption review · discovery trial";
  const focus = existing.find(f => f.title === title) ?? await focuses.create(id,dept.id,{
    title,start:monday,end:shift(monday,175),sections:[]
  });
  if (planning) await seedPlanningHistory(db, id);
  else await membershipWrite(db,async client => {
    const store = weeklyStore(db,undefined,client);
    for (const data of weeks) {
      const week = shift(focus.start,data.offset);
      if ((await store.get(id,week)).plans.length) continue;
      const plan = (await store.savePlan(id,week,{version:0,goals:data.goals})).plans[0]!;
      const date = shift(week,Math.min(2,Math.floor((Date.parse(today)-Date.parse(week))/86400000)));
      await store.addUpdate(id,week,{date,body:data.update,planVersion:plan.version,
        goalStatuses:plan.goals.map((g,i) => ({goalId:g.id,status:data.statuses[i]!}))});
    }
    for (const {offset,id:goalId,text,description} of engineeringWork) {
      const week = shift(focus.start,offset);
      const {plans} = await store.get(id,week);
      if (plans.some(plan => plan.goals.some(g => g.id === goalId))) continue;
      await store.changeGoal(id,week,plans.at(-1)!.version,goalId,true,{text,description,visibility:"team"});
    }
  });
  console.log(title+" · /?focus="+focus.id);
} finally { await db.end(); }
