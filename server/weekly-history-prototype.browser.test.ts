import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { coachingFixture, draft } from "./coach-test-support.js";
import { resolveFeatureConfig } from "./features.js";

test("synthesis checks the displayed revision and reads only current, owned plans in the four-week window", async () => {
  const inputs: string[] = [];
  const f = await coachingFixture({ async suggest(_system,text,validate) {
    inputs.push(text);
    return validate({directions:[]});
  } },resolveFeatureConfig({LANTERN_FEATURES:"coach=on"},"local"),{now:()=>new Date("2026-12-03T00:00:00Z")});
  try {
    const create = (week:string,text:string,role="member") => f.request(role,"/api/weeks/"+week+"/plans","POST",{version:0,goals:[{text,links:[]}]});
    const path = "/api/weekly-lookback";
    const post = (revision:string) => f.request("member",path+"/directions","POST",{revision});
    assert.equal((await create("2026-11-02","Old project")).status,201);
    assert.equal((await create("2026-12-07","Future project")).status,201);
    assert.equal((await create("2026-11-23","Other department","outsider")).status,201);
    const week = await (await create("2026-11-23","First wording")).json();
    const original = await (await f.request("member",path)).json();
    assert.deepEqual(original.goals.map((g:{title:string})=>g.title),["First wording"]);
    assert.equal((await f.request("member","/api/weeks/2026-11-23/plans","POST",{
      version:1,goals:[{id:week.plans[0].goals[0].id,text:"Changed plan",links:[]}]
    })).status,201);
    assert.equal((await post(original.revision)).status,409);
    assert.equal(inputs.length,0);
    const latest = await (await f.request("member",path)).json();
    assert.equal((await post(latest.revision)).status,200);
    assert.match(inputs[0]!,/Changed plan/);
    assert.doesNotMatch(inputs[0]!,/Old project|First wording|Future project|Other department/);
    await f.admin.query("UPDATE memberships SET deleted_at=now() WHERE user_id=$1",[f.ids.member]);
    assert.equal((await f.request("member",path)).status,403);
    assert.equal((await post(latest.revision)).status,403);
  } finally { await f.close(); }
});

test("guided author selects private evidence, corrects a direction and saves only reviewed wording", async () => {
  let calls = 0;
  const f = await coachingFixture({ async suggest(_system, text, validate) {
    const input = JSON.parse(text);
    if (input.goals) {
      calls++;
      if (calls === 1) throw Error("Offline fixture");
      assert.deepEqual(input.goals.map((g: {title:string}) => g.title), ["Trace handoff delays"]);
      return validate({directions:[{wording:"Explore the handoff", sources:[input.goals[0].id]}]});
    }
    if (input.stage === "clarify") {
      assert.match(input.context.work,/Map the approval step/);
      assert.match(input.context.work,/Trace handoff delays/);
      return validate({objective:"Find where approval stalls",recommendedKind:"normal"});
    }
    throw Error("No optional review in fixture");
  } }, resolveFeatureConfig({ LANTERN_FEATURES:"coach=on,coach-redesign=on" },"local"),
    { now: () => new Date("2026-12-03T00:00:00Z") });
  const vite = await createServer({server:{middlewareMode:true,hmr:false,ws:false},appType:"spa"});
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const path = "/api/weeks/2026-11-23/plans";
    const plan = {version:0,goals:[{text:"Trace handoff delays",description:"Private working note",visibility:"private",links:[]}]};
    assert.equal((await f.request("member",path,"POST",plan)).status,201);
    assert.equal((await f.request("peer",path,"POST",{...plan,goals:[{...plan.goals[0],text:"Peer private plan"}]})).status,201);
    const leadHistory = await (await f.request("lead","/api/weekly-lookback?userId="+f.ids.member)).json();
    assert.deepEqual(leadHistory.goals,[]);
    const focus = await (await f.request("member","/api/focuses","POST",{...draft,sections:[]})).json();
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    await page.context().addCookies([{name:"lantern-session",value:"member",url:f.origin}]);
    await page.goto(f.origin+"/?focus="+focus.id);
    await page.getByRole("button",{name:"Add objective",exact:true}).click();
    await page.getByRole("button",{name:"Guide with AI",exact:true}).click();
    await page.getByRole("radio",{name:"Contribution",exact:true}).check();
    await page.getByRole("button",{name:"Look back at my weekly goals"}).click();
    await expect(page.getByText("Private working note")).toBeVisible();
    assert.equal(calls,0);
    await page.getByRole("button",{name:"Suggest directions with AI"}).click();
    await expect(page.getByRole("alert")).toContainText("could not reply");
    await page.getByRole("button",{name:"Suggest directions with AI"}).click();
    await page.getByRole("button",{name:"Choose this direction"}).click();
    await page.getByLabel("What do you want to continue or change?").fill("Map the approval step");
    await page.getByRole("button",{name:"Add to Your work"}).click();
    await expect(page.getByLabel("Your work",{exact:true})).toHaveValue(/Map the approval step/);
    await page.getByRole("button",{name:"Next",exact:true}).click();
    await expect(page.getByLabel("Objective",{exact:true})).toHaveValue("Find where approval stalls");
    await expect(page.locator(".cp-coach-wait[open]")).toHaveCount(0);
    await page.getByLabel("Objective",{exact:true}).fill("Understand the approval delay");
    await expect(page.getByLabel("Objective",{exact:true})).toHaveValue("Understand the approval delay");
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button",{name:"Save objective"}).click();
    await expect(page.getByRole("button",{name:"Edit objective",exact:true})).toBeVisible();
    const leadRecord = await (await f.request("lead","/api/coach/focuses/"+focus.id)).json();
    assert.equal(leadRecord.focus.sections[0].objective,"Understand the approval delay");
    assert.doesNotMatch(JSON.stringify(leadRecord),/Private working note|Trace handoff delays|Map the approval step/);
  } finally { await browser.close(); await vite.close(); await f.close(); }
});

test("member keeps the manual editor open beside their own recent plans", async () => {
  const f = await coachingFixture({ async suggest() { throw Error("Unexpected inference"); } },
    resolveFeatureConfig({ LANTERN_FEATURES: "coach=on,coach-redesign=on" }, "local"));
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
    await page.getByRole("button", { name: "Look back at my weekly goals" }).click({timeout: 3000});
    await expect(page.getByText("No recent weekly goals.")).toBeVisible();
    const field = await page.getByLabel("Objective", {exact:true}).boundingBox();
    const panel = await page.getByRole("button",{name:"Close weekly goals"}).boundingBox();
    assert.ok(field && panel && panel.x >= field.x + field.width, "Desktop history sits beside the writing field");
    await page.getByLabel("Objective", {exact: true}).fill("Try a new direction");
    await page.getByLabel("Other — none of these apply").check();
    await page.getByRole("button", {name:"Save objective"}).click();
    await expect(page.getByRole("button", {name:"Edit objective",exact:true})).toBeVisible();
    assert.equal((await (await f.request("member", "/api/focuses/"+focus.id)).json()).sections[0].objective, "Try a new direction");
  } finally { await browser.close(); await vite.close(); await f.close(); }
});
