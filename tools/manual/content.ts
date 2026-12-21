import type { Locator, Page } from "@playwright/test";
import { allShots, isSupplied, type Chapter, type Shot, type Supplied } from "./manual.js";

/**
 * The QA manual. Each feature slide states what the feature does, how to try it
 * and what to check, followed by the scenes that photograph it. ① ② … in the
 * text refer to the numbered callouts drawn from each shot's highlight list.
 * Keep text short: generation fails when a slide's text does not fit.
 */
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();
const click = (...names: string[]) => async (page: Page) => {
  for (const name of names) await button(page, name).click();
};
const heading = (name: string, level = 1) => (page: Page): Locator => page.getByRole("heading", { name, exact: true, level }).first();
const role = (kind: "button" | "link" | "checkbox" | "textbox" | "radio" | "group" | "region", name: string) => (page: Page) =>
  page.getByRole(kind, { name, exact: true }).first();
const openReview = (title: string) => async (page: Page) => {
  await page.locator("section.cp-card").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).getByRole("button", { name: "Review focus", exact: true }).click();
};
const samsReview = openReview("Sam Patel · Sam's 2027 focus");
const ownReview = openReview("Your review request · Morgan's first half 2027");
const draft = (ids: { draftFocus: string }) => "/?focus=" + ids.draftFocus;
/** Long desktop pages: scroll frames cropped to the content column, so text stays legible on a slide. */
const longPage = { kind: "frames", crop: ".workspace", maxFrames: 3 } as const;
const dialog = { crop: "role=dialog", cropPadding: 0 } as const;
const datedGoalText = "Log deployment failures to identify common causes.";
const manualDatedGoal = (page: Page) => page.locator(".read-goal").filter({ hasText: datedGoalText });
const saveDatedGoal = async (page: Page) => {
  await click("+ Add SMART goal")(page);
  await page.getByLabel("SMART goal", { exact: true }).fill(datedGoalText);
  await page.getByLabel("Target date", { exact: true }).fill("2027-12-31");
  await click("Save changes")(page);
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.reload();
  await manualDatedGoal(page).getByText("Target date · 31 December 2027", { exact: true }).waitFor();
};
const confirmed = (ids: { confirmedFocus: string }) => "/?focus=" + ids.confirmedFocus;

const jesusFilmSignIn: Supplied = {
  id: "jesusfilm-sign-in",
  file: "jesusfilm-sign-in.png",
  sources: ["server/jesusfilm.ts", "server/access.ts", "server/admission.ts", "server/accounts.ts"],
  caption: "Jesus Film Auth sign-in",
  instructions: "Open staging signed out and capture Jesus Film Auth’s sign-in screen in a 1440 × 900 window.",
};
const guided = async (page: Page) => {
  await click("+ Add objective", "Guide with AI")(page);
  await page.getByRole("radio", { name: "Contribution", exact: true }).check();
  await page.getByLabel("Your work", { exact: true }).fill("I look after our deployment pipeline. When deployments fail, engineers often lose hours working out why.");
};
const guideExisting = async (page: Page) => {
  await page.locator(".read-section").first().getByRole("button", { name: "Guide with AI", exact: true }).click();
};
const planGoal = async (page: Page) => {
  await guided(page);
  await click("Next")(page);
  await page.getByRole("checkbox", { name: "Other — none of these apply", exact: true }).check();
  await click("Next", "Add SMART goal")(page);
  await page.getByRole("radio", { name: "Publish runbooks for the three most common causes" }).check();
  await page.getByLabel("Target date", {exact:true}).fill("2027-12-31");
};

const recoveryIdea = "Help on-call engineers recover a release using the guide";
const recoveryAction = "Test the recovery guide with two engineers";
const ideasRollout = "**objective-ideas** is hidden in production until release.";
const ideasShot = { persona: "member", path: draft, objectiveIdeas: true } as const;
const openGoalIdeas = async (page: Page) => {
  await click("+ Add objective", "Guide with AI", "Suggest objectives", recoveryIdea, "Next")(page);
};
const previewRefinement = async (page: Page) => {
  await openGoalIdeas(page);
  await click(recoveryAction)(page);
  await page.getByLabel("Target date", {exact:true}).fill("2027-12-31");
  await click("Draft goal", "Refine this goal with AI")(page);
};

export const chapters: Chapter[] = [
  {
    title: "Before you start",
    summary: "Lantern helps each team member prepare a **position focus** — a short, dated plan of objectives and SMART goals — and agree it with their career lead.",
    slides: [
      {
        kind: "intro",
        title: "How to use this manual",
        lead: "Each feature has one slide: what it does, how to try it, and what to check. Work through the chapters in order the first time; later, use the edition number to see what changed.",
        points: [
          { title: "Try it", text: "Steps to reach the screen yourself on staging. Numbers such as ① match the highlighted controls in the screenshots." },
          { title: "Check", text: "Behavior to confirm. Each check is a pass or fail; report a failure as a GitHub issue." },
          { title: "Screenshots", text: "Generated automatically from the application source on a fixed desktop (1440 × 900) and phone (390 × 844) profile." },
          { title: "Synthetic data", text: "Every name, email and focus in this manual is fictional. Use only test data on staging." },
          { title: "Two roles", text: "**Members** write their own focuses. **Career leads** review, confirm and manage their department. You need an account in each role." },
          { title: "Editions", text: "The manual is regenerated whenever the product changes. The latest edition is attached to the newest GitHub release." },
        ],
      },
      {
        kind: "people",
        title: "The people in the screenshots",
        lead: "The screenshots use fictional people in a local demonstration. QA uses their own Jesus Film accounts in the staging QA department.",
        people: [
          { name: "Aroha Ngata", role: "Member · Engineering", text: "Has a confirmed focus for the second half of 2026 and is drafting one for 2027." },
          { name: "Sam Patel", role: "Member · Engineering", text: "Has sent two versions of a focus to the career lead for review." },
          { name: "Morgan Lee", role: "Career lead · Engineering", text: "Reviews Engineering’s focuses, has a separate own review request, and manages the department." },
          { name: "Riley Chen", role: "Career lead · Design", text: "Leads a different department and must not see Engineering's focuses." },
          { name: "Casey Brown", role: "No department yet", text: "Has signed in but is waiting for a career lead to add them." },
        ],
      },
    ],
  },
  {
    title: "Signing in and your account",
    summary: "Lantern uses Jesus Film sign-in. An approved account then needs a career lead to add it to a department.",
    slides: [
      {
        kind: "feature",
        title: "Sign in with Jesus Film",
        roles: ["Signed out"],
        summary: "Lantern opens Jesus Film Auth with a fresh login prompt. Production: ds-lantern.jesusfilm.org.",
        tryIt: ["Open staging in a private window.", "You reach Jesus Film Auth without a Lantern loading screen.", "Sign in to your test Jesus Film account."],
        check: [
          "Returning users keep their department, role and focuses.",
          "Unapproved accounts return with “Sign-in could not be completed”.",
          "Cancelling returns with the same message.",
          "The retry screen offers sign-in without Account navigation.",
          "Old links keep path and query; sign in again on the new domain. Reload keeps you signed in.",
        ],
        shots: [
          { id: "sign-in", persona: "anonymous", path: "/?signInError=1", ready: role("link", "Sign in with Jesus Film"), highlight: ['role=link[name="Sign in with Jesus Film"]'], caption: "Retry after failed or cancelled sign-in" },
          jesusFilmSignIn,
        ],
      },
      {
        kind: "feature",
        title: "Suspended access",
        roles: ["Anyone"],
        summary: "An owner can temporarily suspend a registered person's access and retain their membership and work.",
        tryIt: ["Sign in as the suspended staging test account.", "Open a saved link to a focus."],
        check: ["Only the suspension notice appears.", "After the owner reinstates access, sign in again. An enrolled member returns to the same department.", "A career lead must be demoted or replaced before suspension."],
        shots: [{id:"account-suspended",persona:"suspended",ready:heading("Your Lantern account is suspended."),caption:"Account suspension notice"}],
      },
      {
        kind: "feature",
        title: "Waiting to join a department",
        roles: ["Anyone"],
        summary: "A newly signed-in account has no department, so it cannot write focuses until a career lead adds it.",
        tryIt: ["Sign in with an approved account that has no department.", "Ask the career lead to add you (see Department → Add user).", "Choose ① **Check access**."],
        check: [
          "The screen explains that the career lead must add you.",
          "After you are added, Check access opens Position focuses without signing in again.",
          "No department data is visible before you are added.",
        ],
        shots: [{ id: "account-pending", persona: "newcomer", ready: heading("Your account is ready"), highlight: ['role=button[name="Check access"]'], caption: "Signed in, no department" }],
      },
      {
        kind: "feature",
        title: "What’s New in Lantern",
        roles: ["Member", "Career lead"],
        summary: "Monthly product updates for all active members. No rollout flag.",
        tryIt: [
          "Open **What’s new** in the sidebar or phone menu.",
          "If present, play, pause and seek a recording.",
          "Copy a title link; **Link copied** fades out.",
          "Open and reload it on a phone; try an action.",
        ],
        check: [
          "Newest first. Clips wait for play and keep captions.",
          "Missing IDs hide details; failed images keep alt text.",
          "Collapse off keeps the link; reduced motion stops twinkle.",
          "Ended membership denies page, feed and media.",
          "Denied copies show an error without a success chip.",
        ],
        shots: [
          { id: "whats-new", persona: "member", path: "/whats-new", act: async (page) => { await page.context().grantPermissions(["clipboard-write"]); await page.getByRole("button", { name: "Copy link to Plan your week", exact: true }).click(); }, ready: (page) => page.getByRole("status").filter({ hasText: "Link copied" }), mode: { kind: "viewport", crop: ".updates" }, caption: "Copy an update link and see confirmation" },
          { id: "phone-whats-new", persona: "member", device: "phone", path: "/whats-new#appearance", mode: { kind: "viewport", keepScroll: true }, act: async (page) => { await page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) } })"); await page.getByRole("button", { name: "Copy link to Choose a reading theme", exact: true }).click(); }, ready: (page) => page.getByRole("status").filter({ hasText: "Couldn’t copy link" }), caption: "Recording poster and denied copy" },
        ],
      },
      {
        kind: "feature",
        title: "Sidebar navigation",
        roles: ["Member", "Career lead"],
        summary: "The Lantern mark and icons identify the main destinations. Navigation flag: sidebar-collapse; hidden in production until released.",
        tryIt: ["Choose **Collapse sidebar** above your profile at the bottom.", "Use an icon to open Guide or Account; hover for its name.", "Reload, then choose ① **Expand sidebar**."],
        check: ["Desktop icons stay fixed while labels fade, and sit centred in the collapsed rail. Phones use a top-right menu button.", "The choice survives navigation and reload in this browser.", "The phone menu slides in; select a destination or close it with × or Escape.", "Members see only their permitted destinations; career leads also see reviews and Department."],
        shots: [
          { id: "sidebar-collapsed", persona: "lead", act: async (p) => { await click("Collapse sidebar")(p); await p.reload(); }, ready: role("button", "Expand sidebar"), highlight: ['role=button[name="Expand sidebar"]'], caption: "Collapsed desktop navigation" },
          { id: "phone-sidebar-collapsed", persona: "lead", device: "phone", act: click("Open menu"), ready: role("button", "Close menu"), highlight: ['role=button[name="Close menu"]'], caption: "Sliding phone navigation" },
        ],
      },
      {
        kind: "feature",
        title: "Your account",
        roles: ["Member", "Career lead"],
        summary: "Account shows your profile. You can change the display name others see, and sign out.",
        tryIt: ["Open **Account** in the sidebar.", "Edit ① **Display name** directly; wait for it to save.", "Choose ② **Sign out**."],
        check: [
          "The new name appears in the sidebar and survives a reload.",
          "Your career lead sees the new name in Department → People.",
          "After signing out, Back does not show your data.",
        ],
        shots: [
          { id: "account", persona: "member", path: "/?page=account", ready: heading("Account"), highlight: ['role=textbox[name="Display name"]', 'role=button[name="Sign out"]'], caption: "Profile" },
          { id: "account-edit-name", persona: "member", path: "/?page=account", act: async (p) => { await p.getByLabel("Display name", {exact:true}).focus(); }, ready: (p) => p.getByLabel("Display name").first(), caption: "Editing the display name" },
        ],
      },
      {
        kind: "feature",
        title: "Appearance",
        roles: ["Member", "Career lead"],
        summary: "Choose Light, Dark or System in Account. System follows your device's color setting.",
        tryIt: ["Open **Account**.", "Choose ① **Light**, **Dark** or **System** under Appearance.", "Reload the page."],
        check: ["The chosen mode is remembered in this browser.", "What’s New uses pure white in Light and Lantern’s dark background in Dark.", "In System, What’s New follows device changes live.", "Clearing browser storage resets the choice to System."],
        shots: [{ id: "account-appearance", persona: "member", path: "/?page=account", ready: role("group", "Appearance"), highlight: ['role=group[name="Appearance"]'], caption: "Appearance settings" }],
      },
    ],
  },
  {
    title: "Weekly goals and team updates",
    summary: "Plan weekly work, record a daily update and read the team's dated snapshots. My week and My team are available to every active member. Optional controls have separate flags.",
    slides: [
      {kind:"feature",title:"My week",roles:["Member"],summary:"Updates opens first. Today’s update heading sits above the message card. Updates and goals autosave; weekly-publishing adds private drafts and Post/Update. Available to every active member.",
        tryIt:["Hover or tap the help icon beside **Today’s update**.","Set each goal’s status in **Today’s update**.","Open **Goals** beside the date to manage goals.","Pause for autosave, then reload."],
        check:["Goals, order, details and updates survive reload.","Update box starts at two lines and grows as you type.","Goals are due at week end; failed saves retain input and Retry saves it."],
        shots:[{id:"weekly-plan",persona:"member",path:"/?page=week&week=2026-11-02",ready:(p)=>p.getByText("Publish the release recovery guide",{exact:true}).first(),mode:{kind:"viewport",crop:".workspace"},caption:"Weekly goals and daily update"}]},
      {kind:"feature",title:"Publish daily updates and earn points",roles:["Member"],summary:"Flag: weekly-publishing; hidden in production until released. Drafts save privately; Post update shares them with the team and TV.",
        tryIt:["Write an update; pause, then reload the draft.","Choose Post update; the action becomes Update.","Edit again; choose Update to publish changes."],
        check:["Team and TV see only the last published update.","First / second / third / later earn 5 / 3 / 2 / 1.","Crowns 1/2/3 retain place; resets use Auckland.","My team circles show totals; crowns show today’s podium."],
        shots:[{id:"weekly-post-draft",publishing:true,persona:"peer",device:"phone",path:"/?page=week&week=2026-11-02",ready:role("button","Post update"),mode:{kind:"element",target:'role=region[name="Daily update"]'},caption:"Private draft ready to post"},
          {id:"weekly-update-draft",publishing:true,persona:"member",device:"phone",path:"/?page=week&week=2026-11-02",ready:role("button","Update"),mode:{kind:"element",target:'role=region[name="Daily update"]'},caption:"Unpublished edits preserve posting points"}]},
      {kind:"feature",title:"Read daily posting places",roles:["Member"],summary:"Flag: weekly-publishing. A numbered crown records first, second or third place for each published daily update.",
        tryIt:["Post today’s update; check the crown beside the prompt.","Read the numbered crowns in Previous updates.","Expand a previous date to read its saved update.","Edit and publish again; compare the original crown."],
        check:["Header ring shows weekday points out of 25.","History retains each day’s original posting place.","Later places and unposted drafts have no crown.","The primary Post/Update action is in the card footer."],
        shots:[{id:"weekly-posting-history",publishing:true,publishingHistory:true,mutates:true,persona:"member",path:"/?page=week&week=2026-11-02",act:async(p)=>{await p.clock.setFixedTime(new Date("2026-11-05T10:00:00+13:00"));await p.reload();},ready:(p)=>p.getByRole("region",{name:"Daily update",exact:true}).getByRole("img",{name:"2nd to post",exact:true}),mode:{kind:"viewport",crop:".workspace"},caption:"Original posting places across a week"}]},
      {kind:"feature",title:"Start a new daily update",roles:["Member"],summary:"Each goal keeps its latest status within the week. Each new day starts with a fresh message, including when the tab stays open overnight.",
        tryIt:["Mark one goal Done and another On track.","Open My week on the following day.","Use Goals to reopen a completed goal if needed."],
        check:["All four statuses carry forward until changed.","Earlier Done goals stay out of Today’s update.","Completed goals remain in Goals and original history.","Yesterday’s message is not copied into today."],
        shots:[{id:"weekly-next-day",persona:"member",path:"/?page=week&week=2026-11-02",act:async(p)=>{await p.clock.setFixedTime(new Date("2026-11-03T10:00:00+13:00"));await p.reload();},ready:(p)=>p.getByRole("region",{name:"Daily update",exact:true}).getByText("Tuesday, 3 Nov",{exact:true}),mode:{kind:"viewport",crop:".workspace"},caption:"A fresh message, carried status and no earlier completed goals"}]},
      {kind:"feature",title:"Recover an unfinished daily update",roles:["Member"],summary:"Midnight starts a fresh message while retaining any unfinished or failed update under its original date.",
        tryIt:["Leave an edit unsaved as the day changes.","Find **Unsaved previous updates** below the view.","Retry saving the original date’s update."],
        check:["The retained message and statuses stay readable.","A failed retry retains the draft and its error.","Retry saves the original day, preserving today’s text.","Leaving warns before discarding retained edits."],
        shots:[{id:"weekly-retained-update",persona:"member",path:"/?page=week&week=2026-11-02",act:async(p)=>{
          await p.clock.pauseAt(new Date("2026-11-02T23:59:59.700+13:00"));
          await p.getByRole("textbox",{name:"Daily update",exact:true}).fill("Final notes from Monday: the recovery guide is ready for review.");
          await p.getByRole("group",{name:"Status for Publish the release recovery guide",exact:true}).getByRole("radio",{name:"Blocked",exact:true}).check();
          await p.clock.setFixedTime(new Date("2026-11-03T10:00:00+13:00"));
          await p.evaluate(() => window.dispatchEvent(new Event("focus")));
          await p.getByRole("region",{name:"Unsaved previous updates",exact:true}).waitFor({state:"visible"});
          await p.clock.resume();
        },ready:(p)=>p.getByRole("region",{name:"Unsaved previous updates",exact:true}),mode:{kind:"element",target:'role=region[name="Unsaved previous updates"]',padding:8},caption:"Recover an unfinished update under its original date"}]},
      {kind:"feature",title:"Manage weekly goals",roles:["Member"],summary:"Updates and Goals sit beside the date. Use Goals to manage weekly work; switching tabs retains drafts and background saving continues.",
        tryIt:["Select **Goals** beside the date.","Add or rename goals; drag active goals to reorder.","Use the three dots for links, details and deletion.","Change a status here; compare it in **Updates**."],
        check:["Completed goals appear last and cannot be reordered.","Arrow keys switch tabs; drafts stay intact.","Titles and statuses retain failed edits for retry.","Save details applies; Cancel discards detail edits."],
        shots:[{id:"weekly-goal-management",persona:"member",path:"/?page=week&week=2026-11-02",act:async(p)=>{await p.getByRole("tab",{name:"Goals",exact:true}).click();},ready:(p)=>p.getByRole("tabpanel",{name:"Goals",exact:true}),caption:"Manage work on the Goals tab"}]},
      {kind:"feature",title:"Read previous daily updates",roles:["Member"],summary:"Previous updates sits below today’s entry in Updates. Open a date to read its saved message and goal-status snapshot.",
        tryIt:["Open a week with saved daily updates.","Scroll to **Previous updates**.","Open and close a dated entry."],
        check:["Newest days come first.","Past messages and goal snapshots stay unchanged.","Today’s message remains editable at the top."],
        shots:[{id:"weekly-history",persona:"member",path:"/?page=week&week=2026-10-26",mutates:true,
          act:async(p)=>{
            const origin=new URL(p.url()).origin, path="/api/weeks/2026-10-26";
            const response=await p.request.post(origin+path+"/plans",{headers:{Origin:origin},data:{version:0,goals:[{text:"Prepare the team demo",links:[]}]}});
            if(!response.ok()) throw new Error("Could not seed weekly history plan");
            const record=await response.json(),plan=record.plans.at(-1);
            for(const [date,body,status] of [["2026-10-29","Outlined the demo and agreed what feedback we need. Next I’ll prepare the walkthrough.","on-track"],["2026-10-30","The walkthrough is ready for review. I need a teammate to check the mobile flow.","done"]]){
              const saved=await p.request.post(origin+path+"/updates",{headers:{Origin:origin},data:{date,body,planVersion:plan.version,goalStatuses:[{goalId:plan.goals[0].id,status}]}});
              if(!saved.ok()) throw new Error("Could not seed daily history update");
            }
            await p.reload();await p.locator("details.week-day-entry").first().locator("summary").click();
          },ready:(p)=>p.getByRole("heading",{name:"Previous updates",exact:true}),mode:{kind:"viewport",crop:".workspace"},caption:"Read the last two saved daily updates"}]},
      {kind:"feature",title:"Plan ahead",roles:["Member"],summary:"Enter each week’s goals by hand, including recurring work. Goals do not repeat automatically.",
        tryIt:["Use Next week to plan ahead.","Open **Goals** and enter a goal.","Open the help icon beside **Weekly goals**.","Pause, then reload to check autosave."],
        check:["New weeks start empty; there is no copy control.","Goals persist in their own week.","Future weeks have no daily status editing."],
        shots:[{id:"weekly-empty-phone",persona:"member",device:"phone",path:"/?page=week&week=2026-11-09",act:async(p)=>{await p.getByRole("tab",{name:"Goals",exact:true}).click();},ready:role("textbox","Weekly goal 1"),caption:"Plan ahead with unselected statuses"}]},
      {kind:"feature",title:"Choose weekly goal visibility",roles:["Member","Career lead"],summary:"Flag: weekly-goal-privacy. Team is the default; published daily updates go to the team and TV.",
        tryIt:["Open **Goals**; click the visibility icon.","Choose Team, Me and my career lead, or Only me.","Reload; compare My team as a peer and lead.","Keep private details out of daily update text."],
        check:["Private titles, details, links and statuses stay hidden.","TV shows only team goals, even with a lead's token.","Historical snapshots respect later restrictions."],
        shots:[{id:"weekly-privacy",persona:"member",path:"/?page=week&week=2026-11-02",act:async(p)=>{await p.getByRole("tab",{name:"Goals",exact:true}).click();await p.getByRole("button",{name:"Visibility for goal 1: Team",exact:true}).click();},ready:(p)=>p.getByRole("menu",{name:"Visibility for goal 1",exact:true}),caption:"Choose who can read a weekly goal"}]},
      {kind:"feature",title:"Link weekly work to focus progress",roles:["Member"],summary:"Flag: weekly-focus-links. Confirmed objectives and SMART goals can be targets; drafts link to the whole focus.",
        tryIt:["Goals → Add link → Position focus; pick a target.","Open the focus and read Linked weekly work.","Review suggested progress; Cancel, then Save."],
        check:["On track → In progress; At risk/Blocked → Needs attention.","Done suggests Achieved; only Save changes progress.","Whole-focus links appear even on blank drafts. Empty panels stay hidden."],
        shots:[{id:"weekly-link-target",persona:"member",path:"/?page=week&week=2026-11-02",act:async(p)=>{await p.getByRole("tab",{name:"Goals",exact:true}).click();await p.getByRole("button",{name:"Actions for goal 1",exact:true}).click();await p.getByRole("menuitem",{name:"Add link",exact:true}).click();await p.getByRole("button",{name:/Second half 2026/}).click();await p.getByLabel("Link to",{exact:true}).selectOption("goal:0:0");},ready:(p)=>p.getByLabel("Link to",{exact:true}),caption:"Choose a confirmed objective or SMART goal"},
          {id:"weekly-linked-work",persona:"member",path:confirmed,mutates:true,act:async(p,ids)=>{
            const call=async(path:string,method="GET",body?:unknown)=>{const response=await p.request.fetch(new URL(path,p.url()).href,{method,headers:{Origin:new URL(p.url()).origin},data:body});if(!response.ok())throw new Error(`Linked work fixture failed: ${response.status()}`);return response.json();};
            const focus=await call(`/api/focuses/${ids.confirmedFocus}`);
            const plan=await call("/api/weeks/2026-11-23/plans","POST",{version:0,goals:[{text:"Review the release recovery guide",links:[{kind:"focus",focusId:ids.confirmedFocus,target:{version:focus.version,section:0,goal:0}}]}]});
            await call("/api/weeks/2026-11-23/updates","POST",{date:"2026-11-23",body:"The guide is ready for review.",planVersion:plan.plans[0].version,goalStatuses:[{goalId:plan.plans[0].goals[0].id,status:"on-track"}]});
            await p.reload();
          },ready:(p)=>p.getByText("Review the release recovery guide",{exact:true}),mode:{kind:"element",target:'role=region[name="Linked weekly work"]'},caption:"Linked weekly work and suggested progress"}]},
      {kind:"feature",title:"My team",roles:["Member","Career lead"],summary:"Read weekly team updates. Flag: weekly-publishing adds compact n/25 circles and daily podium crowns.",
        tryIt:["Open **My team**; browse weeks and return to today.","Compare dates and the elapsed time under names.","Check weekly circles and today’s crowns; return tomorrow."],
        check:["Only active peers and permitted goals appear.","Missing updates show No update yet.","Completed goals stay last, without a leading gap.","Crowns reset daily; weekly totals remain. Check Retry."],
        shots:[{id:"team-updates",publishing:true,publishingHistory:true,mutates:true,persona:"member",path:"/?page=team&week=2026-11-02",act:async(p)=>{await p.clock.setFixedTime(new Date("2026-11-05T10:00:00+13:00"));await p.reload();},ready:(p)=>p.getByRole("heading",{name:"My team",exact:true}),mode:{kind:"viewport",crop:".workspace"},caption:"Latest weekly team updates"}]},
      {kind:"feature",title:"Availability on team cards",roles:["Member","Career lead"],summary:"Approved leave, working location, offline intervals and birthdays. Flag: team-availability; hidden in production until released.",
        tryIt:["Open **My team** in the current week.","Compare leave dates and working-from-home notices.","Check a birthday and an offline interval."],
        check:["Matching full-day calendar/payroll absence appears once; birthday stays separate.","Dashboard API: dated notices, same Team API token; no payroll IDs. Requires team-api too.","Partial leave shows its quantity without invented times; historical weeks hide today's notices.","Overdue imports are identified; updates and goals stay visible."],
        shots:[{id:"team-availability",persona:"member",path:"/?page=team&week=2026-11-02",ready:(p)=>p.getByText("Birthday today",{exact:true}),mode:{kind:"frames",crop:".workspace",maxFrames:2},caption:"Source-attributed notices alongside weekly updates"}]},
      {kind:"feature",title:"My imported availability",roles:["Member","Career lead"],summary:"Inspect records imported on your behalf. Flag: team-availability; hidden in production until released.",
        tryIt:["Open **My availability**.","Review record titles and dates.","Use the source icon to open the original record when linked."],
        check:["Only your own records; no teammate selector.","Matching payroll/calendar absences combine, keeping both source icons.","Dates within the rolling 12-month window omit the year; others use '27.","Dates sit below titles on the left: 10:30am - 1pm | 2 Nov. No helper text or import setup controls."],
        shots:[{id:"my-availability",persona:"member",path:"/?page=availability",ready:(p)=>p.getByRole("heading",{name:"My availability",exact:true}),mode:{kind:"frames",crop:".workspace",maxFrames:2},caption:"Record titles, dates and source icons"},
          {id:"my-availability-phone",persona:"member",device:"phone",path:"/?page=availability",ready:(p)=>p.getByRole("heading",{name:"My availability",exact:true}),caption:"Records and source icons on a phone"}]},
      {kind:"feature",title:"Team API access",roles:["Member","Career lead"],summary:"Issue a read-only integration token for your department. Flag: team-api; hidden in production until released.",
        tryIt:["Open **Account → Team API access**.","Name and create a token; copy its one-time value privately.","Use it from the integration backend, then revoke it."],
        check:["Reload hides the full token; its name remains listed.","Revocation, expiry and ended membership stop access.","The token cannot edit data or read another department.","Slack reads require an operator-selected public channel."],
        shots:[{id:"team-api-access",persona:"member",path:"/?page=account",ready:(p)=>p.getByRole("region",{name:"Team API access",exact:true}),mode:{kind:"element",target:"role=region[name=\"Team API access\"]"},caption:"Read-only integration tokens"}]},
      {kind:"feature",title:"Private weekly goal guidance",roles:["Member","Career lead"],
      summary:"Flags: slack-updates; weekly-goal-guidance adds the UI. Pilot only; UI hidden in production until released.",
      tryIt:["Edit goals; wait five minutes.","Read your private Lantern Slack questions.","Open **My week → Goals**; clarify the outcome yourself."],
      check:["At most two per goal, five overall; no Slack introduction.","Clear outcomes need none; unchanged wording gets no repeat.","Only you see guidance; private, lead-only and Done goals are excluded.","Edits hide old questions; Retry guidance recovers load failures.","Pausing delivery or losing access blocks sends."],
      shots:[{id:"weekly-goal-guidance",persona:"member",guidance:true,mutates:true,path:"/?page=week&week=2026-11-02&view=goals",ready:p=>p.getByRole("complementary",{name:"Private guidance for goal 1"}),mode:{kind:"element",target:".week-goals-panel",padding:12},caption:"Private questions next to the goal being edited"},{id:"slack-goal-coaching",file:"slack-goal-coaching.png",sources:["server/slack-goal-coaching.ts","server/slack-goal-model.ts","server/slack-bot.ts"],caption:"Private outcome questions and Goals link",instructions:"Capture a synthetic pilot member's Lantern Slack DM with outcome questions and Review goals in Lantern. Exclude personnel data and credentials."}]},
      {kind:"feature",title:"Personal Slack schedule",roles:["Member","Career lead"],
      summary:"Flag: slack-updates. Without an imported iPayroll setting, choose your own weekdays and timezone in Account.",
      tryIt:["Open **Account → Slack updates**.","Choose a timezone and Monday–Friday workdays; changes save automatically.","Reload; open My week and check today’s date."],
      check:["Timezone controls both reminder hours and update date.","20 encouraging messages rotate hourly, 10 am–4 pm on weekdays.","Weekly points and remaining podium places reflect actual awards.","Failed saves preserve your choices for retry."],
      shots:[{id:"slack-personal-settings",persona:"member",path:"/?page=account",ready:p=>p.getByRole("region",{name:"Slack updates",exact:true}),mode:{kind:"element",target:'role=region[name="Slack updates"]'},caption:"Personal timezone, workdays and reminders"}]},
      {kind:"feature",title:"Payroll-managed workdays",roles:["Member","Career lead"],
      summary:"Flags: team-availability imports; slack-updates settings. Payroll workdays are separate from leave, WFH and offline notices.",
      tryIt:["Import a verified payroll schedule; open **Account → Slack updates**.","Check **Managed by iPayroll** below Workdays.","Change timezone; reload to confirm it saved."],
      check:["Payroll selects workdays and disables every checkbox.","Contractors without payroll can still select weekdays manually.","Zero hours means non-workday; shorter days remain working.","The API reports missing, uncovered or overdue schedules as unknown."],
      shots:[{id:"payroll-workdays",persona:"peer",path:"/?page=account",ready:p=>p.getByText(/Managed by iPayroll/),mode:{kind:"element",target:'role=region[name="Slack updates"]'},caption:"Read-only payroll workdays"}]},
      {kind:"feature",title:"Owner Slack bot control",roles:["Configured owner"],
      summary:"Flag: slack-updates; hidden in production until released. Only the configured owner can control delivery.",
      tryIt:["Open **Account → Slack bot control**.","Choose engineer testing or whole-team delivery.","Select the engineer and digest channel, then save.","Use **Send test to me**; choose **Paused** to stop delivery."],
      check:["A test sends only to the owner’s own Slack DM.","Other members cannot see or change bot controls.","Missing Slack configuration prevents enabling delivery.","Reload keeps saved settings; failed saves preserve input."],
      shots:[{id:"slack-owner-controls",persona:"lead",path:"/?page=account",ready:p=>p.getByRole("region",{name:"Slack bot control",exact:true}),mode:{kind:"element",target:'role=region[name="Slack bot control"]'},caption:"Owner controls with Slack unavailable in the synthetic environment"}]},
      {kind:"feature",title:"Post an update from Slack",roles:["Member","Career lead"],
      summary:"Flag: slack-updates. Post updates and manage weekly goals together in Slack.",
      tryIt:["Type **/lantern** or click **Post update** in a reminder.","Check the readable local date and encouraging prompt.","Add/edit goals, choose statuses and write your update.","Post; verify goals, privacy and the update in My week."],
      check:["Goal edits save immediately and keep unsaved update text.","Stale/date changes keep input; retries save only once.","Privacy, links and completion survive goal edits.","Prompts are never saved; text over 3,000 stays read-only."],
      shots:[{id:"slack-update-input",file:"slack-update-input.png",sources:["server/slack-input.ts","server/slack-update-forms.ts","server/slack-update-views.ts","server/slack-update-copy.ts","server/weekly.ts","server/slack-bot.ts"],caption:"Slack private daily-update form",instructions:"After the engineer integration is deployed, use a synthetic admitted account. Capture the private Lantern modal showing its readable local date, encouragement, update input, goal status selectors and Add/Edit actions. Also check that a goal editor preserves unsaved update text on return. Exclude real personnel data, credentials and private hostnames."}]},
      {kind:"feature",title:"Slack notifications",roles:["Member"],
      summary:"Flag: slack-updates. Production Lantern owns reminder and digest delivery.",
      tryIt:["Enable engineer mode; send the immediate test.","Check the Lantern bot DM, then save today's update in Lantern.","After acceptance, check team delivery in #engineering-team."],
      check:["Hourly reminders: 10 am–4 pm on workdays; stop after today’s update.","Weekday digest: 4:15 pm Auckland; bold headings and first names.","Include published posts since the last digest; omit private goals.","Restarting does not repeat a delivered reminder or digest."],
      shots:[{id:"slack-notifications",file:"slack-notifications.png",sources:["server/slack-bot.ts","server/slack-digest.ts","server/slack-bot-settings.ts","shared/slack-reminders.json"],caption:"Production engineer mode: Lantern reminder and daily digest",instructions:"In the production integration’s engineer mode, use a synthetic admitted engineer account and synthetic daily updates. Capture that account’s private Lantern bot DM showing the test reminder and digest. Exclude real personnel data, credentials and private hostnames; restore the agreed delivery mode after the capture."}]
      },
    ],
  },
  {
    title: "Writing a position focus",
    summary: "Members create dated focuses, add objectives and SMART goals, and link each objective to the department's strategic initiatives.",
    slides: [
      {
        kind: "feature",
        title: "Your position focuses",
        roles: ["Member"],
        summary: "The home screen shows the department's mission and every focus you have written, newest period first.",
        tryIt: ["Sign in as a member.", "Read the ① mission card.", "Choose ② **Open** on a focus."],
        check: [
          "The mission matches Department → Mission & initiatives.",
          "Focuses are listed by period, newest first.",
          "A member with no focuses sees a first-focus prompt: **Start my draft** starts a focus; **Read the Guide** opens the Guide.",
        ],
        shots: [{ id: "focus-list", persona: "member", ready: heading("Position focuses"), highlight: ['role=region[name="Our mission"]', 'role=button[name="Open"] >> nth=0'], caption: "Home" }],
      },
      {
        kind: "feature",
        title: "Start a new focus",
        roles: ["Member"],
        summary: "Start writing immediately with focus-draft-defaults. The feature is hidden in production until released.",
        tryIt: ["Choose **New position focus**.", "Check your name, focus number and six-month period.", "Choose **Edit title & dates**, change a value and save."],
        check: [
          "One saved row appears at the top, then its draft opens. With reduced motion, the draft opens immediately.",
          "The period covers January–June or July–December according to today’s date.",
          "Reopen a blank draft: one Add objective action, dates and Edit title & dates.",
          "A blank title or an end date before the start or before today is rejected.",
        ],
        shots: [{
          id: "focus-new", persona: "member", mutates: true,
          act: click("New position focus"), ready: role("button", "Edit title & dates"),
          mode: { kind: "viewport", crop: ".workspace" },
          caption: "New draft with its title, period and Add objective action",
        }],
      },
      {
        kind: "feature",
        title: "Reading a focus",
        roles: ["Member"],
        summary: "After the first objective, the draft shows its goals, Add objective and Review & discussion. Prior discussions stay available after the last objective is removed.",
        tryIt: ["Open a draft focus.", "Use ① **Edit title & dates** to end the focus before a goal is due.", "Use ② **+ Add objective**, or the actions on each objective and goal."],
        check: [
          "The new period saves and the goal keeps its date. Objective type labels match what was saved.",
          "Initiative badges show the configured icon and color.",
          "Remove names the objective or goal in a dialog with a red Remove button; Cancel keeps it.",
        ],
        shots: [{ id: "focus-draft", persona: "member", path: draft, ready: heading("First half 2027"), mode: longPage, highlight: ['role=button[name="Edit title & dates"]', 'role=button[name="+ Add objective"]'], caption: "Draft focus" }],
      },
      {
        kind: "feature",
        title: "Add an objective",
        roles: ["Member"],
        summary: "Write an objective yourself or let AI guide you. With **objective-ideas** and **coach**, you can also start with a suggestion from your weekly goals.",
        tryIt: ["Open a draft and choose **+ Add objective**.", "Choose ① **Write myself** or ② **Guide with AI**."],
        check: [
          "In both methods, type to move the hint below the label. Clear the field to see it inside the box again.",
          "Both methods edit the same objective; switching keeps your text.",
          "Cancel returns to the focus without changes.",
          "Guide with AI is offered only when the AI service is available.",
        ],
        shots: [{ id: "objective-choice", persona: "member", path: draft, act: click("+ Add objective"), ready: heading("Add objective"), highlight: ['role=button[name="Write myself"]', 'role=button[name="Guide with AI"] >> nth=0'], caption: "Choosing a method" }],
      },
      {
        kind: "feature",
        title: "Write an objective yourself",
        roles: ["Member"],
        summary: "The objective page holds the objective, its ① type, its ② strategic initiatives and its SMART goals. **Save objective** saves them together.",
        tryIt: ["Choose **Edit objective** on an objective.", "Change the text, type and initiatives.", "Edit a goal. Choose a target date or **No target date**, then **Save objective**."],
        check: [
          "A missing choice shows “Select an initiative or Other” inside Strategic initiatives, even if loading fails.",
          "Choosing Other clears the named initiatives.",
          "Other objectives in the focus are unchanged after saving.",
          "Leaving after typing or changing something asks first; an untouched page does not.",
        ],
        shots: [{ id: "objective-manual", persona: "member", path: draft, act: click("Edit objective"), ready: heading("Edit objective"), mode: longPage, highlight: ['role=group[name="Objective type"]', 'role=group[name="Strategic initiatives"]'], caption: "Edit objective" }],
      },
      {
        kind: "feature",
        title: "Choose an objective type",
        roles: ["Member", "Career lead"],
        summary: "Choose the type by what you plan to review. Both development types are optional and visible to the career lead.",
        tryIt: ["Hover or tab to ⓘ beside a type. Press Escape to dismiss it.", "On a phone, tap ⓘ. Tap again or outside to close.", "Read the workshop example in **Guide → Objectives**."],
        check: ["Help leaves the selection and form in place.", "Leadership assignment identifies work your manager asked you to take on.", "Request review sends all saved objectives for agreement."],
        shots: [
          { id: "objective-development-help", persona: "member", path: draft, act: async page => {
            await click("Edit objective")(page);
            await button(page, "About Leadership assignment (optional)").hover();
          }, ready: page => page.getByRole("tooltip"), mode: { kind: "element", target: ".objective-types", padding: 88 }, caption: "Leadership assignment help" },
          { id: "objective-workshop", persona: "member", path: "/?page=guide", act: click("Objectives"), ready: role("region", "Choose an objective type"), mode: { kind: "element", target: 'role=region[name="Choose an objective type"]' }, caption: "One workshop, three purposes" },
        ],
      },
      {
        kind: "feature",
        title: "Quick SMART goal edits",
        roles: ["Member"],
        summary: "**smart-goal-target-date** is hidden in production until released. Choose a date or **No target date** when adding or changing a SMART goal in any editor.",
        tryIt: ["Add a goal to a draft. Try saving with a blank date, then with yesterday.", "Try today, then a date after the focus ends. Save and reload.", "Try adding the same wording with different case, extra spaces and another date."],
        check: [
          "An invalid date or repeated wording keeps both entries in the dialog.",
          "Edit the saved goal. Its date is prefilled and can change independently.",
          "Try No target date. An untouched older goal reads Target date not chosen.",
        ],
        shots: [{
          id: "goal-edit", persona: "member", path: draft, mutates: true,
          act: async (page) => {
            await saveDatedGoal(page);
            await manualDatedGoal(page).getByRole("button", { name: "Edit", exact: true }).click();
          },
          ready: heading("Edit SMART goal", 2), mode: { kind: "element", target: "role=dialog", padding: 12 },
          caption: "Editing a goal due in December for a focus ending in June",
        }, {
          id: "goal-date-saved", persona: "member", path: draft, mutates: true,
          act: saveDatedGoal, ready: manualDatedGoal,
          mode: { kind: "element", target: manualDatedGoal, padding: 12 },
          caption: "Goal wording and selected date after reload",
        }],
      },
      {
        kind: "feature",
        title: "Guide with AI: from your work to an objective",
        roles: ["Member"],
        summary: "Choose an objective type, then describe your work. **coach-redesign** is hidden in production until released; **coach** must also be available.",
        tryIt: ["Choose **+ Add objective**, then **Guide with AI**.", "Choose a type or Not sure. Describe the difference you hope to make.", "Review the suggestion; choose an initiative or Other."],
        check: [
          "Not sure selects the recommendation, or asks you to choose.",
          "Update objective is primary; Clear details is spaced apart.",
          "Next requires an initiative or Other; edits make checks stale.",
          "Personal development counts your growth, without invented team benefits.",
        ],
        shots: [
          { id: "guided-work", persona: "member", path: draft, act: async (page) => { await click("+ Add objective", "Guide with AI", "About Contribution")(page); }, ready: (p) => p.getByText(/Choose this for an outcome your work will deliver/), caption: "Contribution help open on Your work" },
          { id: "guided-objective", persona: "member", path: draft, act: async (page) => { await guided(page); await click("Next", "Help me address this")(page); await page.getByLabel("Details for the coach").fill("Engineers can find the cause of a failed deployment faster."); }, ready: (p) => p.getByText("Update objective or clear these details before continuing or saving."), mode: longPage, caption: "Pending coach details" },
        ],
      },
      {
        kind: "feature",
        title: "Guide with AI: objective type wording",
        roles: ["Member"],
        summary: "The coach uses the same objective type names as the editor. This path requires **coach** and **coach-redesign**.",
        tryIt: ["In **Guide with AI**, select Contribution. Open and close the Leadership assignment ⓘ.", "Describe work that develops a skill, then choose **Next**.", "Read the coach's question and feedback."],
        check: [
          "Contribution stays selected when you open Leadership assignment help.",
          "Type choices match the editor, including Leadership assignment (optional).",
          "It says Objective type when referring to the selected type.",
          "You can still choose a different type on the Objective step.",
        ],
        shots: [{ id: "guided-type-language", persona: "member", path: draft, act: async (page) => { await click("+ Add objective", "Guide with AI")(page); await page.getByRole("radio", { name: "Contribution", exact: true }).check(); await page.getByLabel("Your work", { exact: true }).fill("I want to improve my Playwright testing skills."); await click("Next")(page); }, ready: heading("Objective type is currently Contribution. I recommend Personal development. Which testing skills do you want to build?", 2), caption: "A question about objective type" }],
      },
      {
        kind: "feature",
        title: "Guide with AI: improve an existing objective",
        roles: ["Member"],
        summary: "Use **Guide with AI** on an existing objective. This path requires **coach** and **coach-redesign**.",
        tryIt: ["On a draft, choose **Guide with AI** beside an objective.", "Choose **Improve objective** and answer any question.", "Review the wording and use **Help me address this** for further details."],
        check: [
          "The answer can update the objective; checks match the wording shown.",
          "If the coach cannot improve it, it says so and keeps the editable wording.",
          "Feedback can be answered; Back keeps the earlier answer.",
        ],
        shots: [
          { id: "guided-existing-question", persona: "member", path: draft, act: async (page) => { await guideExisting(page); await click("Improve objective")(page); }, ready: (p) => p.getByLabel("Your answer"), mode: { kind: "viewport", crop: ".workspace" }, caption: "Answer a question about an existing objective" },
          { id: "guided-existing-feedback", persona: "member", path: draft, act: async (page) => { await guideExisting(page); await click("Improve objective")(page); await page.locator(".cp-coach-wait").waitFor({ state: "hidden" }); await page.getByLabel("Your answer").fill("I am not sure yet."); await click("Next")(page); }, ready: (p) => p.getByText("The coach could not improve this objective yet.", { exact: false }), mode: { kind: "element", target: 'role=region[name="AI coach feedback"]' }, caption: "Feedback when the objective could not be improved" },
        ],
      },
      {
        kind: "feature",
        title: "Guide with AI: goals and final check",
        roles: ["Member"],
        summary: "With **coach-redesign** on and **objective-ideas** off, review your goals in **Check objective**.",
        tryIt: ["Pick an action. Choose a date or **No target date**.", "Choose **Next**, edit the wording, then **Add to objective**.", "Choose **Next** to review."],
        check: [
          "Choose today or any future date, even outside the focus period.",
          "Answer \"not sure\" about evidence: you still get an editable goal.",
          "Check shows the action and date choice together.",
          "No goals warns but permits saving; failure keeps your writing.",
        ],
        shots: [
          { id: "guided-goals", persona: "member", path: draft, act: planGoal, ready: heading("Plan a SMART goal", 2), highlight: ['role=group[name="Choose an action"]'], caption: "Planning a goal" },
          {
            id: "guided-check",
            persona: "member",
            path: draft,
            act: async (page) => { await planGoal(page); await click("Next", "Add to objective", "Next")(page); },
            ready: heading("Check objective"),
            caption: "Check objective",
          },
        ],
      },
      {
        kind: "feature", title: "Start an objective without weekly goals", roles: ["Member"],
        summary: `${ideasRollout} Members with no recent goals can still write an objective or use guided drafting.`,
        tryIt: [
          "Use a member with no goals in the current or previous three weeks.",
          "Open **Add objective**. On desktop, hover over or tab to the info button. Press Escape.",
          "In **Guide with AI → Your work** on a phone, tap the info button twice.",
        ],
        check: [
          "**Suggest objectives** stays disabled. On desktop the tooltip explains why.",
          "On mobile the explanation expands below the button and collapses on the next tap.",
          "A recent **Only me** goal also makes suggestions available.",
        ],
        shots: [
          { id: "objective-ideas-unavailable-desktop", persona: "lead", objectiveIdeas: true,
            path: ids => "/?focus=" + ids.incompleteFocus,
            act: async page => { await click("+ Add objective")(page); await button(page, "Why are objective suggestions unavailable?").focus(); },
            ready: page => page.getByRole("tooltip"), mode: { kind: "element", target: ".objective-editor", padding: 4 },
            caption: "Add objective · desktop tooltip" },
          { id: "objective-ideas-unavailable-phone", persona: "lead", objectiveIdeas: true, device: "phone",
            path: ids => "/?focus=" + ids.incompleteFocus,
            act: async page => { await click("+ Add objective", "Guide with AI")(page); await button(page, "Why are objective suggestions unavailable?").tap(); },
            ready: page => page.locator(".idea-explanation"), mode: { kind: "viewport" },
            caption: "Your work · expanded phone explanation" },
        ],
      },
      {
        kind: "feature", title: "Find ideas in recent weekly goals", roles: ["Member"],
        summary: `${ideasRollout} The **coach** compares this week’s goals and the prior three weeks’ goals, including Only me, with your existing objectives.`,
        tryIt: [
          "In **My week**, browse two weeks of goals. Name an objective you might pursue.",
          "Open a draft → **+ Add objective** → **Suggest objectives**.",
          "Expand **Why this idea?** and compare its dated sources with your plans.",
        ],
        check: [
          "Each source belongs to you in your active department. A plan can still be unfinished.",
          "For an idea spanning two weeks, check both weeks support it. Flag already-covered outcomes.",
          "If no distinct idea emerges, close the picker and write. On failure, try again.",
        ],
        shots: [{ ...ideasShot, id: "objective-ideas-evidence",
          act: async (page) => {
            await click("+ Add objective", "Suggest objectives")(page);
            await page.getByRole("article").filter({ has: button(page, recoveryIdea) }).getByText("Why this idea?", { exact: true }).click();
          },
          ready: heading("Weekly goals behind this idea", 3),
          mode: { kind: "element", target: "role=dialog", padding: 4 }, caption: "Two weeks behind one suggestion",
        }],
      },
      {
        kind: "feature", title: "Choose and edit a suggested objective", roles: ["Member"],
        summary: `${ideasRollout} Picking from **Add objective** opens the writing form. **Write myself** and **Guide with AI** also offer the picker.`,
        tryIt: [
          "In **Write myself**, enter a sentence. Choose **Suggest objectives** and pick an idea.",
          "Try **Undo replacement**, then pick again. Use **Change idea** to reopen the picker.",
          "Edit the wording and type. Check the initiative or choose **Other**, then **Save objective**.",
        ],
        check: [
          "Undo restores your sentence. A missing alignment keeps Save unavailable.",
          "Reload as the member. The lead sees the saved wording. The private weekly sources stay in the picker.",
        ],
        shots: [{ ...ideasShot, id: "objective-ideas-replacement",
          act: async (page) => {
            await click("+ Add objective", "Write myself")(page);
            await page.getByLabel("Objective", { exact: true }).fill("Make recovery practice part of the on-call rotation.");
            await click("Suggest objectives", recoveryIdea)(page);
          },
          ready: role("button", "Undo replacement"),
          mode: { kind: "viewport", crop: ".objective-editor", cropPadding: 4 }, caption: "Editable wording after choosing an idea",
        }],
      },
      {
        kind: "feature", title: "Plan a goal from a weekly idea", roles: ["Member"],
        summary: `${ideasRollout} With **coach** and **coach-redesign**, guided writing shows your current step out of four for the same objective.`,
        tryIt: [
          "Choose **Guide with AI**. On **Your work**, suggest objectives and pick one.",
          "On **Objective**, check the wording, type and initiative. Choose **Next**.",
          "On **SMART goals**, pick an action, choose a date or **No target date**, then **Draft goal**. Or **Write my own goal**.",
        ],
        check: [
          "Picking an idea takes you straight to step 2 without typing a work description.",
          "Planning a goal and answering a goal question both stay on step 3.",
          "Today or any later date works, even after the focus ends.",
        ],
        shots: [{ ...ideasShot, id: "objective-ideas-goal-plan",
          act: async (page) => { await openGoalIdeas(page); await click(recoveryAction)(page); },
          ready: role("button", "Draft goal"), mode: { kind: "element", target: ".objective-editor", padding: 4 },
          caption: "Selected action and target date on step 3",
        }],
      },
      {
        kind: "feature", title: "Compare two versions of a SMART goal", roles: ["Member"],
        summary: `${ideasRollout} **Refine this goal with AI** shows proposed wording beside each editable goal in guided writing.`,
        tryIt: [
          "Draft a goal, read its feedback and choose **Refine this goal with AI**.",
          "Supply a target date or answer a question if asked. Choose **Suggest wording**.",
          "Compare both versions. Try **Keep original**, then refine again and choose **Use this wording**.",
        ],
        check: [
          "The original stays editable while the suggestion is open. Retry keeps your text after an error.",
          "Accepting changes only this goal. The chosen deadline appears once.",
          "Going straight to **Review draft** leaves an unaccepted proposal out.",
        ],
        shots: [{ ...ideasShot, id: "objective-ideas-goal-refinement", act: previewRefinement,
          ready: role("button", "Use this wording"), mode: { kind: "element", target: ".goal-editor-list", padding: 8 },
          caption: "Original goal, feedback and proposed wording",
        }],
      },
      {
        kind: "feature", title: "Review the objective and its goals", roles: ["Member"],
        summary: `${ideasRollout} Step 4, **Review & save**, shows the objective, type, initiative alignment and SMART goals before you save the draft.`,
        tryIt: [
          "After choosing the goal wording, select **Review draft**. With no goals, use **Review without goals**.",
          "Compare the objective, initiative and each goal with what you chose. Use **Back** to edit.",
          "Choose **Save draft**, then reopen the focus and compare it with your review.",
        ],
        check: [
          "Step 4 reads **Review objective and goals**. It shows only the objective being edited.",
          "Saved goals match the accepted or original wording. Other objectives keep their content.",
          "Requesting your career lead’s review is a separate action under **Review & discussion**.",
        ],
        shots: [{ ...ideasShot, id: "objective-ideas-final-review",
          act: async (page) => { await previewRefinement(page); await click("Use this wording", "Review draft")(page); },
          ready: heading("Review objective and goals"), mode: { kind: "element", target: ".objective-editor", padding: 4 },
          caption: "Step 4 with the accepted wording before Save draft",
        }],
      },
    ],
  },
  {
    title: "Review and agreement",
    summary: "Everyone requests review of the current saved version before confirmation, including career leads. Offline agreement still requires these steps. Notes are optional; a lead can confirm immediately or later.",
    slides: [
      {
        kind: "feature",
        title: "Ask your career lead for a review",
        roles: ["Member"],
        summary: "Your lead can see all saved drafts, including development goals. Request review to send the whole focus.",
        tryIt: ["Open a draft with a Contribution objective and at least one goal.", "Choose **Review & discussion**.", "Add an optional ① note and choose ② **Send request**."],
        check: [
          "The lead sees the request. After sending, return to Position focuses without a warning.",
          "Sending locks the note. Failure keeps it for retry.",
          "Notes are optional. Sent drafts stay editable.",
          "After edits, send the newer saved version before confirmation.",
        ],
        shots: [{ id: "review-request", persona: "member", path: draft, act: click("Review & discussion"), ready: heading("Request review", 2), mode: longPage, highlight: ['role=textbox[name="Note to career lead · optional"]', 'role=button[name="Send request"]'], caption: "Review & discussion" }],
      },
      {
        kind: "feature",
        title: "Send changes for review",
        roles: ["Member", "Career lead"],
        summary: "After you change a requested focus, the draft explains how to send the latest saved version again.",
        tryIt: ["Request review, then edit and save the focus.", "Choose **Review & discussion**, then **Send changes for review**."],
        check: ["Changes not sent and the resend guidance appear on the draft.", "Sending the latest version clears the guidance and restores confirmation eligibility."],
        shots: [{ id: "owner-unsent-review", persona: "peer", path: (ids) => "/?focus=" + ids.staleReviewFocus, ready: heading("Changes not yet sent"), mode: { kind: "element", target: ".focus-review-actions", padding: 16 }, caption: "Send the latest saved version" }],
      },
      {
        kind: "feature",
        title: "When a review request is unavailable",
        roles: ["Member", "Career lead"],
        summary: "Notes remain optional. Note and Send share one disabled state and an accessible reason.",
        tryIt: ["As each role, open review for development-only and no-goal drafts.", "Save a Contribution with a SMART goal; reopen review."],
        check: ["Reason is beside Send; above it on phones.", "Saving enables both without sending.", "Sending, stale, requested and locked states explain why both are disabled.", "With retained text, open **Copy unsent note** and select/copy using the keyboard."],
        shots: [
          { id: "request-missing-contribution", persona: "member", path: (ids) => "/?focus=" + ids.missingContributionFocus, act: click("Review & discussion"), ready: heading("Request review", 2), mode: { kind: "element", target: ".cp-request", padding: 16 }, caption: "Member: missing Contribution objective" },
          { id: "request-missing-goal", persona: "lead", device: "phone", path: (ids) => "/?focus=" + ids.incompleteFocus, act: click("Review & discussion"), ready: heading("Request review", 2), mode: { kind: "element", target: ".cp-request", padding: 0 }, caption: "Own focus: Contribution needs a goal" },
          {
            id: "request-readiness-recovered", persona: "member", path: (ids) => "/?focus=" + ids.missingContributionFocus, mutates: true,
            act: async (page) => {
              await click("Edit objective")(page);
              await page.getByRole("radio", { name: "Contribution", exact: true }).check();
              await click("Save objective", "Review & discussion")(page);
            },
            ready: (page) => page.locator('.cp-request button:not([disabled])').filter({ hasText: "Send request" }),
            mode: { kind: "element", target: ".cp-request", padding: 16 }, caption: "Saved Contribution and goal: ready, note optional",
          },
        ],
      },
      {
        kind: "feature",
        title: "Review requests",
        roles: ["Career lead"],
        summary: "Career leads see department review requests and unread counts. **review-activity** is hidden in production until released.",
        tryIt: ["Sign in as the career lead.", "Open **Review requests**.", "Choose ① **Review focus**."],
        check: [
          "New activity appears above previously viewed requests.",
          "Count stays visible when the sidebar is collapsed.",
          "Only your department appears, including your own requested focus.",
          "Opening a review clears its New marker and notes.",
        ],
        shots: [{ id: "lead-reviews", persona: "lead", path: "/?page=reviews", ready: heading("Review requests"), highlight: ['role=button[name="Review focus"] >> nth=0'], caption: "Review requests" }],
      },
      {
        kind: "feature",
        title: "Review what changed and discuss",
        roles: ["Career lead", "Member"],
        summary: "The review shows the submitted snapshot, ① what changed since the previous request, and the notes. Both people can add notes and delete their own.",
        tryIt: ["Open a request that has been sent twice.", "Read the highlighted changes.", "Choose ② **+ Add note**, write a note and send it."],
        check: [
          "Insertions and deletions match the two versions.",
          "Notes cannot be edited, only deleted by their author.",
          "The member sees the lead's note under Review & discussion.",
        ],
        shots: [{ id: "lead-review", persona: "lead", path: "/?page=reviews", act: samsReview, ready: heading("Changes since previous request", 2), mode: longPage, highlight: ['role=heading[name="Changes since previous request"]', 'role=button[name="+ Add note"]'], caption: "Reviewing Sam's request" }],
      },
      {
        kind: "feature",
        title: "Confirm and lock a focus",
        roles: ["Career lead"],
        summary: "After agreement, tick ① and ② confirm the current requested version. Offline agreement still needs a request. Content and discussion lock.",
        tryIt: ["Open a request and tick the agreement box.", "Choose **Confirm focus**.", "Reload as the member."],
        check: [
          "The confirmer and date persist.",
          "Content and discussion stay locked for leads too.",
          "Stale or concurrent attempts leave a usable draft.",
          "Older confirmations need no retroactive request.",
        ],
        shots: [
          {
            id: "lead-confirm",
            persona: "lead",
            path: "/?page=reviews",
            act: async (page) => { await samsReview(page); await page.getByRole("checkbox", { name: "We have discussed and agreed this focus." }).check(); },
            ready: role("button", "Confirm focus"),
            mode: { kind: "element", target: (p) => p.getByRole("button", { name: "Confirm focus" }).locator("xpath=.."), padding: 24 },
            highlight: ['role=checkbox[name="We have discussed and agreed this focus."]', 'role=button[name="Confirm focus"]'],
            caption: "Ready to confirm",
          },
          { id: "focus-confirmed", persona: "member", path: confirmed, ready: heading("Second half 2026"), mode: longPage, caption: "Confirmed, as the member sees it" },
        ],
      },
      {
        kind: "feature",
        title: "When confirmation is unavailable",
        roles: ["Member", "Career lead"],
        summary: "Save partial drafts freely. Confirmation needs a Contribution objective with a SMART goal and a review request matching the latest saved version.",
        tryIt: ["Try blank, no-goal and development-only drafts.", "View an unrequested draft as its career lead.", "Edit a requested focus without sending changes.", "Add missing content and send the latest version."],
        check: ["On your own draft, Confirm and lock appears after the latest version is sent.", "Inline reasons say Contribution and work on phones.", "Sending the latest version restores eligibility.", "Direct ineligible attempts preserve the draft."],
        shots: [
          { id: "confirm-incomplete", persona: "lead", path: (ids) => "/?focus=" + ids.incompleteFocus, ready: heading("Morgan's unfinished draft"), caption: "Own draft awaiting a SMART goal" },
          { id: "confirm-unrequested", persona: "lead", device: "phone", path: (ids) => `/?page=department&member=${ids.member}&memberFocus=${ids.draftFocus}`, ready: heading("First half 2027"), caption: "Request the saved version first" },
          { id: "confirm-unsent", persona: "lead", path: (ids) => `/?page=department&member=${ids.peer}&memberFocus=${ids.staleReviewFocus}`, ready: heading("Changes not yet sent"), caption: "Send the latest saved changes" },
        ],
      },
      {
        kind: "feature",
        title: "Review and confirm your own focus",
        roles: ["Career lead"],
        summary: "Request review, then self-confirm immediately or later. Senior/manager discussion is optional; no second account, note or wait is required.",
        tryIt: ["Request your saved focus without a note.", "Open your focus in **Review requests**.", "Review and tick the self-review box.", "Confirm and reload; check your name and date."],
        check: ["Requesting leaves an editable draft.", "Request, ① note and lock copy fit self-review.", "After edits, send the latest version again.", "Members cannot self-confirm or read others’ requests."],
        shots: [
          { id: "own-review-request", persona: "lead", device: "phone", path: (ids) => "/?focus=" + ids.leadOwnRequestedFocus, act: click("Review & discussion"), ready: heading("Request review", 2), mode: { kind: "element", target: ".cp-request", padding: 0 }, highlight: ['role=textbox[name="Review note · optional"]'], caption: "Your own review request; a note is optional" },
          { id: "own-review-confirm", persona: "lead", path: "/?page=reviews", act: async (page) => { await ownReview(page); await page.getByRole("checkbox", { name: "I have reviewed this focus and am ready to confirm it.", exact: true }).check(); }, ready: role("button", "Confirm focus"), mode: { kind: "element", target: ".cp-confirm", padding: 24 }, caption: "Self-review before confirmation" },
        ],
      },
      {
        kind: "feature",
        title: "Record progress on a confirmed focus",
        roles: ["Member", "Career lead"],
        summary: "Members track statuses and notes for objectives and goals. Career leads can read them. Flag: focus-progress.",
        tryIt: ["Open a confirmed focus and select **Progress & notes**.", "Select **Add note** or **Edit progress** for an item.", "Choose a status, write a note, then save.", "Return to **Focus** to read the agreed wording."],
        check: ["Status and note save or clear together.", "Lost replies retry safely and reload progress.", "Cancel does not send an unsent edit.", "Conflicts keep edits; leads read only; phones page or swipe."],
        shots: [
          {id:"progress-activity",persona:"member",path:confirmed,act:click("Progress & notes"),ready:role("button","Progress & notes"),mode:longPage,caption:"Progress grouped by objective"},
          {id:"progress-edit",persona:"member",path:confirmed,act:click("Progress & notes","Edit progress"),ready:(p)=>p.getByRole("dialog"),mode:{kind:"viewport",...dialog},caption:"Edit status and note together"},
          {id:"phone-progress",persona:"member",device:"phone",path:confirmed,act:click("Progress & notes"),ready:(p)=>p.getByLabel("Read progress objectives"),caption:"Phone objective navigation"},
        ],
      },
      {
        kind: "feature",
        title: "Read progress from a review request",
        roles: ["Career lead"],
        summary: "Confirmed requests show the member's current progress alongside the locked review discussion.",
        tryIt: ["Open **Review requests** and review a confirmed focus.", "Check status badges in **Focus**.", "Choose ① **Progress & notes** to read the member's notes."],
        check: ["Statuses and notes match the Department view.", "The lead cannot edit another member's progress.", "Earlier draft snapshots do not show current statuses."],
        shots: [{ id: "lead-review-progress", persona: "lead", path: "/?page=reviews", act: async (page) => { await openReview("Aroha Ngata · Second half 2026")(page); await click("Progress & notes")(page); }, ready: (page) => page.getByText("The runbook draft is ready for the team's feedback.", { exact: true }), mode: { kind: "viewport", crop: ".workspace" }, highlight: ['role=button[name="Progress & notes"]'], caption: "Progress in a confirmed request" }],
      },
      {
        kind: "feature",
        title: "Confirm from a position focus",
        roles: ["Career lead"],
        summary: "A lead can confirm only the current requested version with a Contribution objective and SMART goal. The dialog identifies whose focus will lock; no unlock is available.",
        tryIt: ["Open a current requested focus from Department.", "Choose **Confirm and lock**, then **Cancel**.", "Repeat with your own requested focus.", "Use fresh examples to complete each lock and reload."],
        check: [
          "Another member's dialog names that member.",
          "Your own wording does not imply two reviewers.",
          "Cancel preserves the draft; a completed lock survives reload.",
          "Confirmation retains the correct owner, confirmer and time.",
        ],
        shots: [
          {
            id: "member-confirm-dialog",
            persona: "lead",
            path: (ids) => `/?page=department&member=${ids.peer}&memberFocus=${ids.reviewFocus}`,
            act: click("Confirm and lock"),
            ready: (p) => p.getByRole("dialog"),
            mode: { kind: "viewport", ...dialog },
            caption: "Another member's focus",
          },
          {
            id: "own-confirm-dialog",
            persona: "lead",
            path: (ids) => "/?focus=" + ids.leadOwnRequestedFocus,
            act: click("Confirm and lock"),
            ready: (p) => p.getByRole("dialog"),
            mode: { kind: "viewport", ...dialog },
            caption: "Your own current requested focus",
          },
        ],
      },
    ],
  },
  {
    title: "Running a department",
    summary: "Career leads manage who is in their department, set its mission and strategic initiatives, and read members' focuses.",
    slides: [
      {
        kind: "feature",
        title: "People and their focuses",
        roles: ["Career lead"],
        summary: "Department → People lists current members in Name, Email and Role columns. Choosing a person shows their focuses, read-only.",
        tryIt: ["Open **Department**.", "Choose a member's ① name.", "Open one of their focuses."],
        check: [
          "Only current members of your department are listed.",
          "A lead from another department cannot open these focuses, even by URL.",
          "Members do not see the Department page.",
        ],
        shots: [
          { id: "department-people", persona: "lead", path: "/?page=department", ready: heading("Department"), highlight: ['role=button[name="Aroha Ngata"]'], caption: "People" },
          { id: "department-member", persona: "lead", path: "/?page=department", act: click("Aroha Ngata"), ready: heading("Aroha Ngata’s position focuses"), caption: "A member's focuses" },
        ],
      },
      {
        kind: "feature",
        title: "Add a registered user",
        roles: ["Career lead"],
        summary: "People sign in first; the career lead then adds them from registered users, listed by email, membership and availability. Roles cannot be chosen here.",
        tryIt: ["Ask the new person to sign in once.", "Choose **Add user** and find them.", "Add them to the department."],
        check: [
          "The person appears under People and can open Position focuses.",
          "People in another department cannot be added.",
          "Former members cannot currently rejoin.",
          "Account repair required means an administrator must resolve the duplicate before it can be added.",
        ],
        shots: [{ id: "department-add", persona: "lead", path: "/?page=department", act: click("Add user"), ready: heading("Add a registered user", 2), mode: longPage, caption: "Add user" }],
      },
      {
        kind: "feature",
        title: "Mission and strategic initiatives",
        roles: ["Career lead"],
        summary: "The mission appears on every member's home screen. Initiatives are what members link objectives to. Changes apply only after **Save changes**.",
        tryIt: ["Open **Department → Mission & initiatives**.", "Edit the ① mission and watch the preview.", "Add, edit, archive or restore an ② initiative, then save."],
        check: [
          "A blank mission hides the banner for members.",
          "The image help text sits under the banner preview, next to Change image.",
          "Archived initiatives disappear from new choices; saved objectives keep them.",
          "Saving after someone else saved shows a conflict instead of overwriting.",
        ],
        shots: [{ id: "department-direction", persona: "lead", path: "/?page=department&departmentTab=direction", ready: heading("Strategic initiatives", 2), mode: longPage, highlight: ['role=textbox[name="Organizational mission"]', 'role=button[name="Add initiative"]'], caption: "Mission & initiatives" }],
      },
      {
        kind: "feature",
        title: "Edit an initiative",
        roles: ["Career lead"],
        summary: "Each initiative has a name, an optional description of up to 500 characters, and an icon and color from a preset palette.",
        tryIt: ["Choose **Edit** on an initiative.", "Change the description, icon or color.", "Close the dialog, then **Save changes**."],
        check: [
          "The Guide shows the new description.",
          "Badges on new objectives use the new icon and color.",
          "Confirmed focuses keep the names and appearance they were saved with.",
        ],
        shots: [{ id: "initiative-edit", persona: "lead", path: "/?page=department&departmentTab=direction", act: async (page) => { await page.getByRole("button", { name: /^Edit Love What We Build/ }).first().click(); }, ready: (p) => p.getByRole("dialog").first(), mode: { kind: "frames", ...dialog }, caption: "Edit initiative" }],
      },
      {
        kind: "feature",
        title: "Change the mission image",
        roles: ["Career lead"],
        summary: "The mission card can show the default illustration, an uploaded PNG, JPEG or WebP, or no image.",
        tryIt: ["Choose **Change image** on the preview.", "Upload an image under 10 MB, restore the default, or remove it.", "Choose **Save changes**."],
        check: [
          "The whole image shows, without cropping or stretching.",
          "Cancel discards a pending image.",
          "Very large or non-image files are refused with a message.",
        ],
        shots: [{ id: "mission-image", persona: "lead", path: "/?page=department&departmentTab=direction", act: click("Change image"), ready: (p) => p.getByRole("dialog").first(), mode: { kind: "viewport", ...dialog }, caption: "Change image" }],
      },
    ],
  },
  {
    title: "The Guide",
    summary: "The Guide explains the process and good writing, with examples and the department's strategic initiatives. It is optional reading for members.",
    slides: [
      {
        kind: "feature",
        title: "Start here",
        roles: ["Member", "Career lead"],
        summary: "The first topic explains the process, initiative choices, draft visibility and why the career lead agrees development goals pursued in work time.",
        tryIt: ["Open **Guide** in the sidebar.", "Read **Start here**.", "Move between topics with the topic buttons."],
        check: ["Personal means your own growth, not private goals.", "Saved development drafts are visible; review sends the whole focus.", "**Read the Guide** on the first-focus prompt opens this topic. **Start my draft** here starts a focus in Position focuses.", "Text is readable at 200% zoom."],
        shots: [{ id: "guide-start", persona: "member", path: "/?page=guide", ready: heading("Your first position focus"), mode: longPage, caption: "Start here" }],
      },
      {
        kind: "feature",
        title: "Writing lessons and examples",
        roles: ["Member"],
        summary: "Objectives and SMART goals each have a lesson with common problems. Example offers a simple and an engineering focus.",
        tryIt: ["Open **Objectives**, then **SMART goals**.", "Open **Example** and switch between the two examples."],
        check: ["Lesson steps move forward and back.", "Example initiatives are labelled as examples. Both focuses and the Time-bound lesson show future dates with a year."],
        shots: [
          { id: "guide-objectives", persona: "member", path: "/?page=guide", act: click("Objectives"), ready: role("button", "Objectives"), caption: "Objectives lesson" },
          { id: "guide-example", persona: "member", path: "/?page=guide", act: click("Example"), ready: role("button", "Example"), caption: "Example" },
        ],
      },
      {
        kind: "feature",
        title: "Strategic initiatives",
        roles: ["Member", "Career lead"],
        summary: "Strategic initiatives lists the department’s active initiatives with their current descriptions.",
        tryIt: ["Open **Strategic initiatives** and choose an initiative."],
        check: ["Archived initiatives are not listed.", "A missing description shows a clear empty state.", "With no active initiatives, the topic menu shows no blank row."],
        shots: [
          { id: "guide-initiatives", persona: "member", path: "/?page=guide", act: click("Strategic initiatives"), ready: role("button", "Strategic initiatives"), caption: "Strategic initiatives" },
        ],
      },
      {
        kind: "feature",
        title: "Two cycles, preserved history",
        roles: ["Member", "Career lead"],
        summary: "Each cycle has confirmation, a mid-cycle check-in and an end-cycle review. Then deliberately create a new focus with carryovers and/or new goals; the previous focus stays locked.",
        tryIt: ["Open **Procedures → The year**.", "Open **Agree a focus** on desktop and phone."],
        check: ["Both cycles show check-in, end review and a new focus.", "The agreement flow explains repeat review, self-review and offline agreement.", "The year diagram has a padded border and no extra paragraph.", "There is no separate Make a change section."],
        shots: [
          { id: "guide-year", persona: "member", path: "/?page=guide", act: click("Procedures", "The year"), ready: heading("The year", 2), mode: { kind: "element", target: ".procedure-year", padding: 16 }, caption: "Two full cycles per year" },
          { id: "guide-agree", persona: "lead", path: "/?page=guide", act: click("Procedures", "Agree a focus"), ready: (p) => p.getByRole("list", { name: "Agree a focus", exact: true }), mode: { kind: "element", target: ".procedure-flow-panel", padding: 16 }, caption: "Request before confirmation" },
        ],
      },
    ],
  },
  {
    title: "Phones",
    summary: "Lantern supports phones from 320 px wide. Phone layouts put the member's current task first and show one objective at a time.",
    slides: [
      {
        kind: "feature",
        title: "Reading a focus on a phone",
        roles: ["Member"],
        summary: "On a phone, objectives are read one at a time. Swipe, the objective picker, or **Previous / Next** move between them.",
        tryIt: ["Open a focus with several objectives on a phone.", "Open the objective picker and choose an objective.", "Rotate the phone."],
        check: ["Full objective descriptions wrap within the picker.", "Buttons are never hidden behind the bottom bar.", "Rotating keeps your place and any unsaved input."],
        shots: [{ id: "phone-focus", persona: "member", device: "phone", path: draft, ready: heading("First half 2027"), mode: { kind: "frames" }, caption: "Draft focus" },
          { id: "phone-picker", persona: "member", device: "phone", path: draft, act: async p => { await p.getByLabel("Read objectives").click(); }, ready: heading("Choose an objective", 2), caption: "Choose an objective" }],
      },
      {
        kind: "feature",
        title: "Writing on a phone",
        roles: ["Member"],
        summary: "Objective writing scrolls as one page on a phone, with Save and Cancel always reachable.",
        tryIt: ["Choose **Edit objective** on a phone.", "Type with the on-screen keyboard.", "Save the objective."],
        check: ["The keyboard does not cover the field you are typing in.", "Save and Cancel stay reachable.", "Date pickers use the phone's native picker."],
        shots: [{ id: "phone-objective", persona: "member", device: "phone", path: draft, act: click("Edit objective"), ready: heading("Edit objective"), mode: { kind: "frames", maxFrames: 5 }, caption: "Edit objective" }],
      },
    ],
  },
  {
    title: "Feature flag operations",
    summary: "The configured owner can inspect the current environment's flag states after signing in.",
    slides: [{
      kind: "feature",
      title: "Inspect feature flags",
      roles: ["Configured owner"],
      summary: "The read-only page lists each registered feature as off, preview or on. Preview email addresses are not shown.",
      tryIt: ["Sign in as the configured owner with active department membership.", "Open **/ops/feature-flags** in this environment."],
      check: ["Registered flags show their current states.", "A different member or signed-out visitor cannot open the page.", "Railway remains the place to change a flag."],
      shots: [{ id: "feature-flags-owner", persona: "lead", path: "/ops/feature-flags", ready: heading("Feature flags"), mode: { kind: "tall", crop: "main", cropPadding: 16 }, caption: "Owner-only flag states" }],
    }],
  },
  {
    title: "What to test by hand",
    summary: "Automated tests cover the main journeys with synthetic accounts. These areas need a person, a real account or a real device.",
    slides: [
      {
        kind: "checklist",
        title: "Checks the automated tests cannot make",
        lead: "Please spend most of your time here. Record each result, with your device and browser, in the QA results sheet.",
        items: [
          { title: "Real Jesus Film sign-in", text: "Approved and unapproved accounts, cancelling at Jesus Film Auth, signing in on a second device, signing out." },
          { title: "Joining a department", text: "A brand-new account signs in, the career lead adds it, and Check access opens the workspace." },
          { title: "AI guidance with the real model", text: "Useful suggestions, slow replies, cancelling, and the message when the AI cannot reply." },
          { title: "Real phones", text: "iOS and Android keyboards, date pickers, rotation, browser bars and enlarged text." },
          { title: "Zoom and text size", text: "Desktop browser zoom to 200% and enlarged system text on every main screen." },
          { title: "Two tabs, one focus", text: "Edit the same focus in two tabs; the second save must be refused without losing your text." },
        ],
      },
      {
        kind: "checklist",
        title: "Open my focus through MCP",
        lead: "Use synthetic accounts. The member-focus-mcp flag defaults on in staging and off in production. Sign in as the member and consent to Read my position focuses.",
        items: [
          { title: "Grant and choose", text: "An owner grants focus read access. List two similarly titled focuses and choose the intended period and status." },
          { title: "Open and identify", text: "Open the focus and select a numbered goal. Check the focus ID, saved version and submission state. A peer’s focus stays unavailable." },
          { title: "Move and revoke", text: "End membership and retry. After a transfer, the same grant reads only the member’s work in the new department. Revoke it and repeat the read with the same token." },
        ],
      },
      {
        kind: "checklist",
        title: "Prepare my draft through MCP",
        lead: "Use synthetic accounts. The member-focus-mcp flag defaults on in staging and off in production. See docs/api/mcp-access.md for setup.",
        items: [
          { title: "Check the connection", text: "Check the staging URL and member login. Consent to Read the Lantern Guide and department direction. Focus consent alone cannot open the Guide." },
          { title: "Grant Guide access", text: "An owner uses agentAccess.grantGuideRead for the member account. Owners and career leads need their own grant too." },
          { title: "Compare with Lantern", text: "Call guide.get with no arguments. Compare all three objective types, SMART lessons, mission and active initiative descriptions. A missing mission stays unknown." },
          { title: "Draft in your own words", text: "Keep examples and department text separate from your draft. Check the saved focus and review stay unchanged. Revoke Guide access and retry the same login." },
        ],
      },
      {
        kind: "checklist",
        title: "Edit my draft through MCP",
        lead: "On staging, enable member-focus-mcp and member-draft-mcp. Both default off in production. Use synthetic data and the Prepare my draft walkthrough.",
        items: [
          { title: "Check access", text: "Get focusRead and focusWrite for your account and consent to both. Check an existing read-only connection still cannot edit." },
          { title: "Create and edit", text: "Create a draft with two goals. Retry the same request ID. Expect one draft and no review request. Change one goal in the browser." },
          { title: "Reselect", text: "Try editing with the old version. Expect stale_version. Reopen the focus, choose again and check the other goal and its date stay unchanged." },
          { title: "Remove safely", text: "Check the goal and parent in the preview. Cancel, verify both goals, then preview and confirm. Retry once. Check a lead cannot edit a peer’s draft." },
        ],
      },
      {
        kind: "checklist",
        title: "Send my saved focus for review",
        lead: "Use a synthetic staging draft with member-focus-mcp and member-send-mcp. Both default off in production. Agree on the recipient before sending.",
        items: [
          { title: "Choose a version", text: "Consent to focus read and review request. Check focusRead and reviewRequest grants. Open your saved Contribution objective with a SMART goal. Saving alone sends nothing." },
          { title: "Send and retry", text: "Choose the exact version and ask focuses.requestReview to send it with a question. Repeat the same call. In Review requests, check one snapshot and one note." },
          { title: "Compare changes", text: "Edit a goal in the browser. The lead sees the original with its note and newer unsent changes. Confirmation stays blocked. Retry the old version and expect stale_version." },
          { title: "Choose again", text: "Reopen and explicitly send the new version without a note. Check both versions. Leads can send only their own work. Restore the original grants." },
        ],
      },
      {
        kind: "checklist",
        title: "Read a submission as a career lead",
        lead: "Use a synthetic staging member and career lead. Enable member-focus-mcp and lead-read-mcp. Both default off in production. See docs/api/mcp-access.md.",
        items: [
          { title: "Find the member", text: "Grant leadRead and consent to lantern:lead:read as the lead. Use lead.findMembers with an exact name. Check the email and ID before choosing." },
          { title: "Pick the submission", text: "Check lead.listFocuses before and after the member sends. Match title, period and ID. Use lead.getFocus with that member ID, focus ID and submitted version." },
          { title: "Compare versions", text: "Save a new title and goal. Only the unsent indicator changes. Check unread activity, then open Review requests and compare submitted goals and dates." },
          { title: "Check isolation", text: "Resend and check both versions. A peer or another department’s lead cannot open them. Revoke leadRead and retry with the same login." },
        ],
      },
      {
        kind: "checklist",
        title: "Discuss the focus through MCP",
        lead: "Use separate staging test logins with member-focus-mcp, lead-read-mcp and review-discussion-mcp. All default off in production. See docs/api/mcp-access.md.",
        items: [
          { title: "Check permission", text: "Use focusRead for the member and leadRead for the lead. Neither can post yet. Add reviewDiscussion and consent to both permissions for each person." },
          { title: "Suggest a change", text: "As lead, choose a submitted version in discussion.get. Check its goals. Call discussion.postNote with that request ID, your suggestion and a fresh key." },
          { title: "Reply and retry", text: "As member, read the suggestion. Post a reply on the same request with a new key. Repeat that call with the same key. Check both authors and one reply as lead." },
          { title: "Compare in Lantern", text: "MCP reads leave activity unread. Check this before opening Review requests. Compare the notes. Goals and approval stay unchanged." },
          { title: "Resend and choose again", text: "After a resend, a new note on the earlier request returns stale_version. Keep the wording. Ask again before posting it on the new request." },
          { title: "Check history", text: "Read both versions. Earlier notes stay on the earlier version. On a confirmed example the discussion stays readable and refuses new notes." },
        ],
      },
      {
        kind: "checklist",
        title: "Check account grants through MCP",
        lead: "Test owner-api, member-focus-mcp, member-draft-mcp, member-send-mcp, lead-read-mcp and review-discussion-mcp on synthetic staging accounts. All default off in production.",
        items: [
          { title: "Find one account", text: "Use accounts.find with an exact email. Check focusRead, focusWrite, reviewRequest, reviewDiscussion, leadRead and guideRead under agentAccess." },
          { title: "Check the list", text: "Call accounts.list with no arguments. Match the account by ID. A registered person with no grants has six false values. An unused email approval has no row." },
          { title: "Revoke one grant", text: "Start with leadRead and reviewDiscussion active. Revoke reviewDiscussion. Verify only it turns false in both reports. Repeat for leadRead. Restore the starting grants." },
          { title: "Check access", text: "Try both tools as a non-owner. Neither may return account data. A grant alone cannot tell you which permissions a person approved for their agent." },
        ],
      },
      {
        kind: "checklist",
        title: "Owner department lifecycle",
        lead: "Use the owner runbook in docs/api/department-lifecycle.md. Run both REST and MCP on staging before the production owner repeats the journey.",
        items: [
          { title: "Create and retrieve", text: "Use a fresh synthetic department per client. Replay create with the same key, get the ID, rename it and verify the current revision." },
          { title: "Archive and restore", text: "Active deletion returns a conflict. Archive and check both lists, then restore the same ID and check access." },
          { title: "Purge and check access", text: "Archive again and delete at the current revision. Check absence by ID and in both lists. Verify a linked non-owner is refused." },
          { title: "Verify the receipts", text: "Keep request references privately. Run the read-only audit check after both purges. The owner runs it personally in production." },
        ],
      },
      {
        kind: "checklist",
        title: "Reporting a problem",
        lead: "Open an issue at github.com/JesusFilm/lantern/issues with enough detail for someone else to repeat it.",
        items: [
          { title: "What you did", text: "Numbered steps from a known screen, as in the Try it lists." },
          { title: "Expected and actual", text: "Quote the Check item that failed, and what happened instead." },
          { title: "Who and where", text: "Your role and test account, device, browser and screen size." },
          { title: "Manual reference", text: "The manual edition and page number." },
          { title: "Evidence", text: "A screenshot or short recording, with only test data visible." },
          { title: "Severity", text: "Blocks team drafting, has a workaround, or cosmetic." },
        ],
      },
    ],
  },
];

export const supplied: Supplied[] = allShots(chapters).filter(isSupplied);
export const shots: Shot[] = allShots(chapters).filter((s): s is Shot => !isSupplied(s));

