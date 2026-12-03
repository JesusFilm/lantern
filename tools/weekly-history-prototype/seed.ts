import type { GoalStatus, WeeklyGoalDraft } from "../../shared/weekly.js";
import { createDatabase } from "../../server/database.js";
import { localAccount } from "../../server/local-access.js";
import { membership, membershipWrite } from "../../server/membership.js";
import { memberCalendarDay } from "../../server/slack-preferences.js";
import { weeklyStore } from "../../server/weekly.js";
import { focusStore } from "../../server/focus.js";

const url = new URL(process.env.DATABASE_URL!);
if (process.env.LANTERN_ENV !== "local" || url.hostname !== "127.0.0.1" || url.pathname !== "/lantern_weekly_history_320" || url.username !== "lh320_runtime")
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
const shift = (day: string, days: number) => new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10);
try {
  const id = await localAccount(db);
  const dept = (await membership(db,id))!;
  const today = await memberCalendarDay(db,id,new Date());
  const monday = shift(today,-((new Date(today).getUTCDay()+6)%7));
  const focuses = focusStore(db);
  const existing = await focuses.list(id,dept.id);
  const focus = existing.find(f => f.title === "Caption review · discovery trial") ?? await focuses.create(id,dept.id,{
    title:"Caption review · discovery trial",start:monday,end:shift(monday,175),sections:[]
  });
  await membershipWrite(db,async client => {
    const store = weeklyStore(db,undefined,client);
    for (const data of weeks) {
      const week = shift(focus.start,data.offset);
      if ((await store.get(id,week)).plans.length) continue;
      const plan = (await store.savePlan(id,week,{version:0,goals:data.goals})).plans[0]!;
      const date = shift(week,Math.min(2,Math.floor((Date.parse(today)-Date.parse(week))/86400000)));
      await store.addUpdate(id,week,{date,body:data.update,planVersion:plan.version,
        goalStatuses:plan.goals.map((g,i) => ({goalId:g.id,status:data.statuses[i]!}))});
    }
  });
  console.log("Rowan Vale · Caption review · discovery trial · /?focus="+focus.id);
} finally { await db.end(); }
