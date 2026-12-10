import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { checkpoint, coachingFixture, draft } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";

test("one request uses current member evidence and excludes saved objectives", async () => {
  const inputs: string[] = [];
  const f = await coachingFixture({ async suggest(_system,text,validate) {
    inputs.push(text);
    const id = JSON.parse(text).goals[0].id;
    return validate({directions:[
      {wording:"Help engineers find failures!", why:"You planned to trace a delay.",sources:[id]},
      {wording:"Make approval delays visible to reviewers.", why:"You planned to trace a delay.",sources:[id]},
      {wording:"Make approval delays visible to reviewers", why:"You planned to trace a delay.",sources:[id]}]});
  } },resolveFeatureConfig({LANTERN_FEATURES:"coach=on,objective-ideas=on,smart-goal-target-date=off"},"local"),{now:()=>new Date("2026-12-03T00:00:00Z")});
  try {
    const create = (week:string,text:string,role="member") => f.request(role,"/api/weeks/"+week+"/plans","POST",{version:0,goals:[{text,links:[]}]});
    const post = () => f.request("member","/api/weekly-lookback/directions","POST",{});
    assert.equal((await create("2026-11-02","Old project")).status,201);
    assert.equal((await create("2026-12-07","Future project")).status,201);
    assert.equal((await create("2026-11-23","Other department","outsider")).status,201);
    const week = await (await create("2026-11-23","First wording")).json();
    assert.equal((await f.request("member","/api/focuses","POST",draft)).status,201);
    assert.equal((await f.request("peer","/api/focuses","POST",{...draft,sections:[{...draft.sections[0],objective:"Peer objective"}]})).status,201);
    assert.equal((await f.request("member","/api/weeks/2026-11-23/plans","POST",{
      version:1,goals:[{id:week.plans[0].goals[0].id,text:"Changed plan",links:[]}]
    })).status,201);
    const response = await post();
    assert.equal(response.status,200);
    const result = await response.json();
    assert.deepEqual(result.directions.map((d:{wording:string})=>d.wording),["Make approval delays visible to reviewers."]);
    assert.match(inputs[0]!,/Changed plan/);
    assert.match(inputs[0]!,/Help engineers find failures/);
    assert.doesNotMatch(inputs[0]!,/Old project|First wording|Future project|Other department|Peer objective/);
    await f.admin.query("UPDATE memberships SET deleted_at=now() WHERE user_id=$1",[f.ids.member]);
    assert.equal((await post()).status,403);
  } finally { await f.close(); }
});

test("new saved objectives invalidate in-flight ideas and the experiment is opt-in", async () => {
  let signalStarted!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { signalStarted = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  const f = await coachingFixture({async suggest(_system, payload, validate) {
    signalStarted(); await resume;
    return validate({directions:[{wording:"Help engineers find failures",why:"You planned to investigate failures.",sources:[JSON.parse(payload).goals[0].id]}]});
  }},resolveFeatureConfig({LANTERN_FEATURES:"coach=on,coach-redesign=on,objective-ideas=preview,smart-goal-target-date=off",LANTERN_PREVIEW_EMAILS:"member@example.test"},"local"),
    {now:()=>new Date("2026-12-03T00:00:00Z")});
  try {
    const post = (role:string) => f.request(role,"/api/weekly-lookback/directions","POST",{});
    assert.equal((await post("peer")).status,404);
    const peerRefinement = await f.request("peer", "/api/coach/suggest", "POST", {
      stage:"goal",context:{...checkpoint, entry:"goal-refinement",date:draft.end}
    });
    assert.equal(peerRefinement.status,404);
    await f.request("member","/api/weeks/2026-11-23/plans","POST",{version:0,goals:[{text:"Investigate failures",links:[]}]});
    const result = post("member");
    await started;
    assert.equal((await f.request("member","/api/focuses","POST",draft)).status,201);
    release();
    assert.equal((await result).status,409);
  } finally {release(); await f.close();}
});

test("guided author picks an objective in one click and saves only reviewed wording", async () => {
  let calls = 0;
  const f = await coachingFixture({ async suggest(_system, text, validate) {
    const input = JSON.parse(text);
    if (input.goals) {
      calls++;
      if (calls === 1) throw Error("Offline fixture");
      assert.deepEqual(input.goals.map((g: {title:string}) => g.title), ["Trace handoff delays"]);
      return validate({directions:[{wording:"Find where approval stalls",kind:"leadership",initiativeId:input.initiatives?.[0]?.id,why:"You planned to trace handoff delays.",sources:[input.goals[0].id]}]});
    }
    throw Error("No optional review in fixture");
  } }, resolveFeatureConfig({ LANTERN_FEATURES:"coach=on,objective-ideas=on,coach-redesign=on,smart-goal-target-date=off" },"local"),
    { now: () => new Date("2026-12-03T00:00:00Z") });
  const vite = await createServer({server:{middlewareMode:true,hmr:false,ws:false},appType:"spa"});
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    assert.equal((await f.request("lead","/api/department/direction","PUT",{
      version:0,mission:"",initiatives:[{name:"Make handoffs clear",archived:false}]
    })).status,200);
    const path = "/api/weeks/2026-11-23/plans";
    const plan = {version:0,goals:[{text:"Trace handoff delays",description:"Private working note",visibility:"private",links:[]}]};
    assert.equal((await f.request("member",path,"POST",plan)).status,201);
    assert.equal((await f.request("peer",path,"POST",{...plan,goals:[{...plan.goals[0],text:"Peer private plan"}]})).status,201);
    const focus = await (await f.request("member","/api/focuses","POST",{...draft,sections:[]})).json();
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    await page.context().addCookies([{name:"lantern-session",value:"member",url:f.origin}]);
    await page.goto(f.origin+"/?focus="+focus.id);
    await page.getByRole("button",{name:"Add objective",exact:true}).click();
    await page.getByRole("button",{name:"Guide with AI",exact:true}).click();
    assert.equal(calls,0);
    await page.getByRole("button",{name:"Suggest objectives",exact:true}).click();
    await expect(page.getByRole("alert")).toContainText("could not reply");
    await page.getByRole("button",{name:"Try again",exact:true}).click();
    await expect(page.getByText("You planned to trace handoff delays.")).toBeHidden();
    await page.getByText("Why this idea?",{exact:true}).click();
    await expect(page.getByText("You planned to trace handoff delays.")).toBeVisible();
    await expect(page.getByRole("listitem").filter({hasText:"Trace handoff delays"})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Weekly goals behind this idea"})).toBeVisible();
    await page.getByRole("button",{name:"Find where approval stalls",exact:true}).click();
    await expect(page.getByLabel("Objective",{exact:true})).toHaveValue("Find where approval stalls");
    await page.getByLabel("Objective",{exact:true}).fill("Understand the approval delay");
    await expect(page.getByLabel("Objective",{exact:true})).toHaveValue("Understand the approval delay");
    await expect(page.getByLabel("Make handoffs clear")).toBeChecked();
    await expect(page.getByRole("radio",{name:"Leadership assignment (optional)",exact:true})).toBeChecked();
    await expect(page.getByRole("button",{name:"Change idea",exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Save objective"}).click();
    await expect(page.getByRole("button",{name:"Edit objective",exact:true})).toBeVisible();
    const leadRecord = await (await f.request("lead","/api/coach/focuses/"+focus.id)).json();
    assert.equal(leadRecord.focus.sections[0].objective,"Understand the approval delay");
    assert.doesNotMatch(JSON.stringify(leadRecord),/Private working note|Trace handoff delays|Map the approval step/);
  } finally { await browser.close(); await vite.close(); await f.close(); }
});

test("guided goals keep the original until the member chooses a proposed refinement", async () => {
  const original = "Document one onboarding step";
  const refined = "Document one onboarding step and record what the new starter found useful";
  const feedback = "Ask the new starter what helped.";
  let refinementRequests = 0;
  const f = await coachingFixture({async suggest(_system, payload, validate) {
    const input = JSON.parse(payload);
    if (input.goals) return validate({directions:[{wording:"Help new starters navigate onboarding",why:"You planned an induction.",sources:[input.goals[0].id]}]});
    if (input.stage === "actions") return validate({actions:[original,"Try the welcome checklist"],suggestedDate:draft.end});
    if (input.context.entry === "goal-refinement") {
      refinementRequests++;
      assert.equal(input.context.concern, feedback);
      if (refinementRequests === 1) throw Error("Unavailable");
      if (refinementRequests === 2) return validate({question:"What feedback can you collect?"});
      if (refinementRequests === 3) assert.equal(input.context.answer,"Their own words");
      assert.ok(input.context.goal.includes(original.toLowerCase()));
      return validate({goal:refined});
    }
    if (input.stage === "goal") return validate({goal:original,concern:feedback});
    throw Error("Unexpected request");
  }},resolveFeatureConfig({LANTERN_FEATURES:"coach=on,objective-ideas=on,coach-redesign=on,smart-goal-target-date=off"},"local"));
  const vite = await createServer({server:{middlewareMode:true,hmr:false,ws:false},appType:"spa"});
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7);
    await f.request("member","/api/weeks/"+monday.toISOString().slice(0,10)+"/plans","POST",{version:0,goals:[{text:"Review induction",links:[]}]});
    const focus = await (await f.request("member","/api/focuses","POST",{...draft,sections:[]})).json();
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.context().addCookies([{name:"lantern-session",value:"member",url:f.origin}]);
    await page.goto(f.origin+"/?focus="+focus.id);
    const button = (name:string) => page.getByRole("button",{name,exact:true});
    await button("Add objective").click();
    const currentStep = page.locator('[aria-current="step"]');
    const checkStep = async (position: number, label: string) => {
      await expect(currentStep).toHaveCount(1);
      await expect(currentStep.getByText(`Step ${position} of 4`, {exact:true})).toBeVisible();
      await expect(currentStep.getByText(label, {exact:true})).toBeVisible();
    };
    await button("Guide with AI").click();
    await checkStep(1, "Your work");
    await button("Suggest objectives").click();
    await button("Help new starters navigate onboarding").click();
    await checkStep(2, "Objective");
    await page.getByLabel("Other — none of these apply",{exact:true}).check();
    await button("Next").click();
    await expect(page.getByRole("heading",{name:"Choose your first goal"})).toBeVisible();
    await checkStep(3, "SMART goals");
    await button(original).click();
    await checkStep(3, "SMART goals");
    await button("Draft goal").click();
    const field = page.getByLabel("SMART goal 1",{exact:true});
    await expect(field).toHaveValue(/document one onboarding step/i);
    const initial = await field.inputValue();
    await button("Refine this goal with AI").click();
    await expect(button("Try again")).toBeVisible();
    await expect(field).toHaveValue(initial);
    await button("Try again").click();
    await page.getByLabel("What feedback can you collect?",{exact:true}).fill("Their own words");
    await button("Suggest wording").click();
    await expect(button("Use this wording")).toBeVisible();
    await expect(field).toHaveValue(initial);
    await button("Keep original").click();
    await button("Review draft").click();
    await checkStep(4, "Review & save");
    await expect(page.getByRole("heading", {level:1, name:"Review objective and goals"})).toBeVisible();
    await expect(page.getByText(initial,{exact:true})).toBeVisible();
    await button("Back").click();
    await checkStep(3, "SMART goals");
    await button("Refine this goal with AI").click();
    await button("Use this wording").click();
    await expect(field).toHaveValue(/record what the new starter found useful/i);
    await button("Review draft").click();
    await button("Save draft").click();
    await expect(button("Edit objective")).toBeVisible();
    const saved = await (await f.request("member","/api/focuses/"+focus.id)).json();
    assert.equal(saved.sections[0].goals.length,1);
    assert.match(saved.sections[0].goals[0],/record what the new starter found useful/i);
  } finally {await browser.close();await vite.close();await f.close();}
});

test("manual author can return to writing with an empty history", async () => {
  const f = await coachingFixture({ async suggest() { throw Error("Unexpected inference"); } },
    resolveFeatureConfig({ LANTERN_FEATURES: "coach=on,objective-ideas=on,coach-redesign=on,smart-goal-target-date=off" }, "local"));
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "spa" });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.context().addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
    const focus = await (await f.request("member", "/api/focuses", "POST", { ...draft, sections: [] })).json();
    await page.goto(f.origin + "/?focus=" + focus.id);
    await page.getByRole("button", { name: "Add objective", exact: true }).click();
    await page.getByRole("button", { name: "Write myself", exact: true }).click();
    await expect(page.getByLabel("Objective", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", {name:"Suggest objectives", exact:true})).toBeDisabled();
    await page.getByLabel("Objective", {exact: true}).fill("Try a new direction");
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", {name:"Save objective"}).click();
    await expect(page.getByRole("button", {name:"Edit objective",exact:true})).toBeVisible();
    assert.equal((await (await f.request("member", "/api/focuses/"+focus.id)).json()).sections[0].objective, "Try a new direction");
  } finally { await browser.close(); await vite.close(); await f.close(); }
});

test("direct idea saves in three taps on desktop and mobile; replacing manual wording can be undone", async () => {
  const f = await coachingFixture({async suggest(_system,payload,validate) {
    const {goals,initiatives} = JSON.parse(payload);
    return validate({directions:[{wording:"Make release alerts actionable",why:"You planned to try clearer alerts.",kind:"normal",initiativeId:initiatives[0].id,sources:[goals[0].id]}]});
  }},resolveFeatureConfig({LANTERN_FEATURES:"coach=on,objective-ideas=on,smart-goal-target-date=off"},"local"),{now:()=>new Date("2026-12-03T00:00:00Z")});
  const vite = await createServer({server:{middlewareMode:true,hmr:false,ws:false},appType:"spa"});
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    await f.request("lead","/api/department/direction","PUT",{version:0,mission:"",initiatives:[{name:"Reliable releases",archived:false}]});
    for (const [width,role] of [[1440,"member"],[390,"peer"]] as const) {
      await f.request(role,"/api/weeks/2026-11-23/plans","POST",{version:0,goals:[{text:"Try clearer release alerts",links:[]}]});
      const focus = await (await f.request(role,"/api/focuses","POST",{...draft,sections:[]})).json();
      const page = await browser.newPage({viewport:{width,height:844}});
      await page.context().addCookies([{name:"lantern-session",value:role,url:f.origin}]);
      await page.goto(f.origin+"/?focus="+focus.id);
      const button = (name:string) => page.getByRole("button",{name,exact:true});
      await button("Add objective").click();
      if (width===1440) {
        await button("Write myself").click();
        await page.getByLabel("Objective",{exact:true}).fill("My earlier objective");
        await button("Suggest objectives").click();
        await button("Make release alerts actionable").click();
        await button("Undo replacement").click();
        await expect(page.getByLabel("Objective",{exact:true})).toHaveValue("My earlier objective");
        await page.reload();
        await button("Add objective").click();
      }
      await button("Suggest objectives").click();
      const pick = button("Make release alerts actionable");
      await expect(pick).toBeInViewport();
      await pick.click();
      await expect(page.getByLabel("Objective",{exact:true})).toHaveValue("Make release alerts actionable");
      await expect(button("Save objective")).toBeInViewport();
      await button("Save objective").click();
      await expect(button("Edit objective")).toBeVisible();
      const stored = await (await f.request(role,"/api/focuses/"+focus.id)).json();
      assert.equal(stored.sections[0].objective,"Make release alerts actionable");
      assert.equal(stored.sections[0].alignment.initiatives[0].name,"Reliable releases");
      await page.close();
    }
  } finally {await browser.close(); await vite.close(); await f.close();}
});

test("the planning trial supplies two weeks of work and distinguishes posted progress from completion", async () => {
  const { seedPlanningHistory } = await import("../tools/weekly-history-prototype/planning-history.js");
  const f = await coachingFixture({ async suggest(_system, text, validate) {
    const { goals, existingObjectives } = JSON.parse(text);
    assert.equal(goals.length, 12);
    assert.deepEqual(existingObjectives, []);
    const rollout = goals.find((goal: { title: string }) => goal.title === "Help the pilot team start its first planning drafts");
    assert.equal(rollout.status, "at-risk");
    assert.equal(rollout.reported, "2026-12-04");
    assert.match(rollout.detail, /coach/);
    const monitoring = goals.find((goal: { title: string }) => goal.title === "Make service health visible to the support rotation");
    assert.equal(monitoring.status, "done");
    assert.equal(monitoring.completed, false);
    return validate({directions:[{wording:"Help pilot members draft a useful first objective",why:"The kickoff needs guidance.",sources:[rollout.id]}]});
  } }, resolveFeatureConfig({LANTERN_FEATURES:"coach=on,objective-ideas=on,smart-goal-target-date=off"}, "local"),
  {now:() => new Date("2026-12-04T12:00:00Z")});
  try {
    await seedPlanningHistory(f.runtime, f.ids.member);
    await seedPlanningHistory(f.runtime, f.ids.member);
    for (const [week, goals, posts, statuses] of [["2026-11-23",8,4,19],["2026-11-30",4,5,15]] as const) {
      const record = await (await f.request("member", "/api/weeks/"+week)).json();
      assert.equal(record.plans.length, 1);
      assert.equal(record.plans[0].goals.length, goals);
      assert.equal(record.updates.length, posts);
      assert.equal(record.updates.flatMap((update: {goalStatuses:unknown[]}) => update.goalStatuses).length, statuses);
    }
    const response = await f.request("member", "/api/weekly-lookback/directions", "POST", {});
    assert.equal(response.status, 200);
    const {directions} = await response.json();
    assert.deepEqual(directions[0].sources, [{week:"2026-11-30",title:"Help the pilot team start its first planning drafts"}]);
  } finally { await f.close(); }
});

test("availability uses only the current member's latest four weeks, including Only me goals", async t => {
  const f = await coachingFixture({ async suggest() { throw Error("Checking availability must skip inference"); } },
    resolveFeatureConfig({ LANTERN_FEATURES: "objective-ideas=preview,coach=on,weekly-goal-privacy=on",
      LANTERN_PREVIEW_EMAILS: "member@example.test" }, "local"), { now: () => new Date("2026-12-03T00:00:00Z") });
  t.after(() => f.close());
  const availability = (role = "member") => f.request(role, "/api/weekly-lookback/availability");
  const save = (role: string, week: string) => f.request(role, "/api/weeks/" + week + "/plans", "POST", {
    version: 0, goals: [{ text: "Review a weekly goal", visibility: "private", links: [] }],
  });
  assert.equal((await availability("peer")).status, 404);
  assert.deepEqual(await (await availability()).json(), { hasHistory: false });
  assert.equal((await save("member", "2026-11-02")).status, 201);
  assert.equal((await save("member", "2026-12-07")).status, 201);
  assert.equal((await save("peer", "2026-11-30")).status, 201);
  assert.deepEqual(await (await availability()).json(), { hasHistory: false });
  assert.equal((await save("member", "2026-11-09")).status, 201);
  const response = await availability();
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await response.json(), { hasHistory: true });
  await f.admin.query("UPDATE memberships SET deleted_at=now() WHERE user_id=$1", [f.ids.member]);
  assert.equal((await availability()).status, 403);
});
