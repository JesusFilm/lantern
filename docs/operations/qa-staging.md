# Reset QA data in staging

In [Restore QA staging data](https://github.com/JesusFilm/lantern/actions/workflows/qa-stage.yml), select **Run workflow**
on `main`. Choose one action per run. The default `restore` affects the whole
`Lantern QA` department. Both Judy-only actions require **Career lead** set to
`keep` and Judy already registered as an active QA member.

| Action | Result |
| --- | --- |
| `restore` | Set up the department or replace all participants’ focus examples and reviews. Keep or select the career lead. Weekly plans stay unchanged. |
| `clear-judy-recent-goals` | Clear Judy’s current week and three previous weeks. Keep her position focuses. |
| `clear-judy-focuses` | Delete all of Judy’s position focuses, including confirmed ones and their reviews, notes and progress. Leave her weekly plans intact. No examples are created. |

Both Judy-only actions preserve the other participants’ focuses and weekly plans,
all roles and the department direction. Reload Lantern after the run. Repeating an action on already
empty data has no effect. A later full restore recreates example focuses for all
registered participants. It cannot recover deleted focuses.

The focus reset preserves saved weekly goals, including their link snapshots.
If a goal links to a deleted focus, remove that link in **My week → Goals**
before saving further edits to the plan.

## Test Suggest objectives

Use `clear-judy-recent-goals` while Judy has an editable position focus. If she
has none, create a draft as Judy. Check that **Suggest objectives** is disabled
with an info control on **Add objective** and **Guide with AI → Your work**.
In another tab, add one **Only me** goal in **My week → Goals** and return to
the draft. The button should enable and the draft should keep its wording.

The app uses Judy’s saved timezone when `slack-updates` is enabled for her and
Auckland time otherwise. The workflow cannot read that setting. When those
calendars are in different weeks, the reset stops without changing any goals.
Retry once both calendars have reached Monday.

The weekly reset saves an empty revision for each nonempty week in the window. Earlier revisions, posted updates,
drafts, points, and weeks outside the window remain stored. An update draft based
on a previous plan may need to be saved again before posting.

## Set up the QA department

The QA department is separate from the temporary CI acceptance departments.
Participants sign in using their approved Jesus Film accounts.

A repository administrator must first configure the stage environment secrets
`QA_SHARON_EMAIL`, `QA_SUSHMA_EMAIL`, `QA_ESTHER_EMAIL` and `QA_JUDY_EMAIL` with the
corresponding approved Jesus Film addresses. Every configured participant joins
`Lantern QA`. Sharon, Sushma and Esther can be selected as career lead; Judy is
always a member. Do not commit email addresses or print
them in Actions logs. The workflow uses the existing stage migration connection,
CA and target settings. It checks the repository, main branch, dispatch event,
stage Railway project/environment IDs, the pinned staging endpoint
(`ballast.proxy.rlwy.net:56588`) and configured CA. Before resetting, it also checks
that the connected database, schema and non-elevated migration login match stage.
A staging TCP proxy rotation requires updating this pin and the release setup's
production exclusion together; changing workflow variables alone cannot retarget it.
The stage environment's access controls apply.

At least two QA participants must sign in once before the first run. Open
Actions → Restore QA staging data → Run workflow, choose `restore`, select a
registered person as career lead, and run from main. Later full restores can
keep the current lead or nominate a registered person. When another participant signs in for the first time, rerun
with **keep** to add them as a member. The workflow does not create users or
approve email addresses; approve a new participant's address in staging first.

Each full restore deletes the QA department's focuses and their associated review
records, then creates examples: a draft for each person and a review request
with a lead note and a confirmed example for each member. QA's Jesus Film users and
sessions remain intact. The reset also restores the shared mission statement and
the four default initiatives, including their descriptions and appearances, in
the QA department. It replaces QA changes to the mission and matching defaults;
matching initiative IDs, additional initiatives and the mission image are retained.
Other departments are not changed.

## Safeguards

The workflow refuses ambiguous or unapproved identities, an existing career
lead from another department, a conflicting QA department, unexpected memberships,
foreign focus ownership, or outside confirmation/note/read references. A
focus reset locks focus roots, review requests and notes before checking their children,
so concurrent references are checked before cascading deletion. A failure rolls
the transaction back and emits a generic message without personal data. A
current member with no focuses in another department can move into QA; existing
focuses outside QA block the move and need separate review. Resolve mismatches
through an authorized staging operator; don't broaden the deletion scope or use
production credentials.
