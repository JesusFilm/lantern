import type { Pool } from "pg";
import type { GoalStatus } from "../../shared/weekly.js";
import { membershipWrite } from "../../server/membership.js";
import { weeklyStore } from "../../server/weekly.js";

interface TrialGoal {
  text: string;
  description?: string;
  reports: Partial<Record<string, GoalStatus>>;
}

const weeks: { week: string; goals: TrialGoal[] }[] = [
  { week: "2026-11-23", goals: [
    { text: "Decide which planning actions to expose to assistant tools first",
      reports: {"2026-11-24":"at-risk","2026-11-25":"at-risk","2026-11-26":"on-track","2026-11-27":"done"} },
    { text: "Prepare the team planning pilot kickoff",
      reports: {"2026-11-26":"at-risk","2026-11-27":"at-risk"} },
    { text: "Clear a small batch of automated dependency updates",
      reports: {"2026-11-26":"done","2026-11-27":"done"} },
    { text: "Take one urgent support ticket through triage",
      reports: {"2026-11-26":"done","2026-11-27":"done"} },
    { text: "Put the outstanding engineering requests in priority order",
      reports: {"2026-11-24":"at-risk","2026-11-25":"on-track","2026-11-26":"done","2026-11-27":"done"} },
    { text: "Fix the pilot workspace's missing invitation banner",
      reports: {"2026-11-25":"on-track","2026-11-26":"done","2026-11-27":"done"} },
    { text: "Send two training clips to the review group for feedback", reports: {"2026-11-27":"done"} },
    { text: "Expose the pilot team directory through a first MCP tool", reports: {"2026-11-27":"at-risk"} }
  ] },
  { week: "2026-11-30", goals: [
    { text: "Let a member's assistant work with draft objectives and goals through MCP",
      reports: {"2026-11-30":"on-track","2026-12-01":"on-track","2026-12-02":"on-track","2026-12-03":"on-track","2026-12-04":"on-track"} },
    { text: "Make service health visible to the support rotation",
      reports: {"2026-12-01":"done","2026-12-02":"done","2026-12-03":"done","2026-12-04":"done"} },
    { text: "Try the guided drafting flow from start to finish before the pilot",
      reports: {"2026-12-02":"on-track","2026-12-03":"on-track","2026-12-04":"on-track"} },
    { text: "Help the pilot team start its first planning drafts",
      description: "Invite each member to sketch one objective and a few goals for next quarter, writing independently or with the coach. See which route people try. Discuss the drafts over the next two months and leave time for revisions before confirmation.",
      reports: {"2026-12-02":"at-risk","2026-12-03":"at-risk","2026-12-04":"at-risk"} }
  ] }
];

export async function seedPlanningHistory(db: Pool, userId: string) {
  await membershipWrite(db, async client => {
    const store = weeklyStore(db, undefined, client);
    for (const {week, goals} of weeks) {
      if ((await store.get(userId, week)).plans.length) continue;
      const {plans} = await store.savePlan(userId, week, {version:0, goals:goals.map(goal => ({
        text:goal.text, description:goal.description ?? "", visibility:"team", completed:false, links:[]
      }))});
      const plan = plans[0]!;
      const dates = new Set(goals.flatMap(goal => Object.keys(goal.reports)));
      for (const date of [...dates].sort()) {
        const goalStatuses = goals.flatMap((goal, index) => {
          const status = goal.reports[date];
          return status ? [{goalId:plan.goals[index]!.id, status}] : [];
        });
        await store.addUpdate(userId, week, {date, body:"", planVersion:plan.version, goalStatuses});
      }
    }
  });
}
