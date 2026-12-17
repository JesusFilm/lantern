# Owner access administration

For member agent permissions, use the [owner authorization steps](mcp-access.md#owner-authorization). An owner reading as a member needs explicit grants for their own account too.

A linked owner uses the environment's existing `owner-api` gate and JFP One `lantern:admin` credential. REST and MCP call the same operations. Each authenticated operation consumes the shared owner limit and returns a request reference. A successful mutation commits with its audit receipt. Handover receipts include the department and both account IDs. An email approval has an opaque receipt target even before account registration. As with department creation, the runtime can execute narrowly scoped database functions. The linked-owner check runs in the application before invoking them. The runtime needs no direct approval or role-management table grants.

## Operations

| MCP tool | REST | Inputs and result |
| --- | --- | --- |
| `approvals.check` | GET `/api/v1/approved-emails/check?email=…` | Exact email. Returns normalized email, approved boolean and approval ID or null. |
| `approvals.list` | GET `/api/v1/approved-emails` | Sorted approved emails. |
| `approvals.add` | POST `/api/v1/approved-emails` | Email. Repeats return the same approval. First sign-in creates the account. |
| `accounts.find` | GET `/api/v1/accounts?email=…` | Exact email. Returns the account ID, name, email, membership, approval, suspension, access revision and, when enabled, `agentAccess`. Missing or ambiguous identities return an error. |
| `accounts.list` | GET `/api/v1/agent-access/accounts` | No arguments. Returns `{ "accounts": [...] }` with the same account fields and grants, ordered by normalized email then account ID. Requires grant administration. |
| `careerLeads.get` | GET `/api/v1/departments/{id}/career-lead` | Active or archived department ID. Returns the retained lead or null and department revision. |
| `careerLeads.assign` | PUT to the same resource | Supply revision and incoming accountId. Requires a vacancy. |
| `careerLeads.replace` | POST to the same resource plus `/replacement` | Supply revision, expectedLeadId and incoming accountId. Both role changes commit together. |
| `careerLeads.demote` | DELETE the career-lead resource | Supply revision and expectedLeadId. The outgoing lead remains a member. |
| `accounts.suspend`, `accounts.reinstate` | PUT, DELETE `/api/v1/accounts/{id}/suspension` | Supply the account access revision. Returns account ID, suspension and resulting revision. |

For MCP, supply the resource ID as `id`. REST uses the URL ID and a JSON body for additional write inputs, including DELETE. Read the latest revision before a change. After a lost reply, read back the state before considering a retry. A stale revision is a conflict. Account and department revisions are independent.

Suspension preserves membership, approval and work. Demote or replace any current lead first. An archived department retains its lead. Read and demote that lead while the department stays archived. Appointment and replacement require an active department. Remove an environment-configured API owner from the owner list before suspending them. A suspended account also fails the owner check if subsequently added to the configuration. An authenticated suspended browser session sees the notice only. Reinstatement requires fresh browser sign-in. Previously issued team API tokens are retired on suspension and must be replaced deliberately. Ordinary department enrollment remains in the career-lead UI.

## Audit agent access

Use the [audit prompts](mcp-access.md#audit-grants) for a single email or the whole environment. The [grant table](mcp-access.md#owner-authorization) includes separate grant, revoke and list operations for each permission.

Both reads show active Lantern grants when `owner-api` and `member-focus-mcp` are enabled for the owner. For example, an account with only Guide access has `"agentAccess": {"focusRead": false, "guideRead": true, "focusWrite": false, "reviewRequest": false, "leadRead": false, "reviewDiscussion": false}`. If the owner lacks access to grant administration, `accounts.find` omits the field and `accounts.list` is unavailable. A missing field means the grants are unknown. Draft grant operations additionally require `member-draft-mcp`. Review request grant operations require `member-send-mcp` in addition to the base flags. Lead grant operations additionally require `lead-read-mcp`. Discussion grant operations additionally require `review-discussion-mcp`. All six fields remain visible to grant auditors when individual capabilities are hidden.

For [Reply](mcp-access.md#add-reply), match each account ID to `agentAccess.listReviewDiscussion` and the appropriate read list, `agentAccess.listFocusRead` or `agentAccess.listLeadRead`. Check the current role and department separately. Demotion ends access as lead. The grants remain recorded, and discussion of the person's own focus can still be available through personal read access. Revoke each permission that should end.

The list covers all registered accounts in this environment, including suspended and unenrolled people. An approved email alone has no row before first sign-in. Use the account ID to distinguish records. Resolve any ambiguous email through the [identity recovery procedure](../operations/identity-cutover.md) before taking action.

Revoking a grant changes the next read. Suspension or a change in membership can prevent use of an active grant. Check client consent separately.

## Manual staging acceptance

Run after staging reports the selected release and schema 27 or later. Use [MCP access](mcp-access.md) for the staging client and consent. Prepare a linked staging owner, a linked non-owner and two approved-for-testing synthetic identities A and B with no department memberships. Use a fresh unapproved email for A on the first run. Existing synthetic accounts can exercise repeat approval and reinstatement on subsequent runs. Record the before-registration scenario as skipped if a fresh identity is unavailable. Keep all identities, tokens and private evidence out of public issue comments.

Give the agent this prompt:

> Verify the owner access rollout on staging using my staging MCP connection. Identify the environment and release, discover `approvals.check`, `approvals.add`, `approvals.list`, `accounts.find`, `accounts.suspend`, `accounts.reinstate`, `careerLeads.get`, `careerLeads.assign`, `careerLeads.replace` and `careerLeads.demote`, and make an authenticated owner read. Record any missing tool by name. Stop on an unexpected environment or identity. Use only the two designated accounts and a fresh disposable department. Record actual tool outcomes and request references privately.
>
> Check A’s exact email, approve it twice, check again and confirm it appears in the approval list. Before first sign-in verify that account lookup reports missing. Pause while I complete JFP One sign-in as A and B. Look up both accounts and confirm their starting state. Exercise suspension and reinstatement once with A unenrolled, including the suspension screen and a fresh sign-in.
>
> Create the disposable department, read its vacancy, appoint A and verify the lead. Pause for me to use A’s career-lead browser session to enroll B and confirm a synthetic review for B. Record who confirmed it. As A, save a synthetic position focus and note its ID and title. Where team API is enabled, issue A a synthetic token and verify a team read before suspension. Keep the token private. Try suspending A while A leads and verify refusal. Replace A with B. Repeat the stale replacement and verify B is still lead. Demote B and verify the vacancy. Suspend A and try to appoint A. Verify refusal. Appoint B again. Read back the department and A’s account.
>
> With A’s existing session, test a protected member action and the suspension notice. Where enabled, exercise A’s existing team credential and Slack interaction. Record which paths were available. Reinstate A, sign in afresh, verify A’s retained membership and saved focus by ID, and B’s historical review attribution, and verify that B still leads. Confirm the previous team token stays invalid. Switch to the linked non-owner MCP identity and try initialization. Verify the denial. Switch back to the owner.
>
> Restore the fixtures to their agreed end state. Archive and purge only the disposable department after checking its ID and revision, then confirm it is absent. Leave synthetic registrations and approvals accounted for. On interruption, look up the saved IDs and states before resuming. Report expected and observed results for each new tool and scenario, including passed, failed and skipped cases with reasons. Tool discovery alone earns no pass.

Before running, generate a private manifest with `node tools/database/verify-people-audit.mjs --template`. Fill its named IDs and time window, and replace each description in `refs` with the corresponding MCP result's request reference. For repeated requests use the occurrence described by its target and outcome. Use the *enrolled* A suspension and reinstatement for their success receipts. Record the non-owner initialization refusal separately from other errors. A trusted staging operator can check the audit evidence using the same read-only connection as the [department verifier](department-lifecycle.md#verify-on-staging-and-production) and `node tools/database/verify-people-audit.mjs PRIVATE_MANIFEST.json`. Retain the browser, Slack and credential observations alongside the receipt results.

**Release and rollback.** Schema 27 is additive and requires the manual schema-change release. Finish replacing schema-26 instances before using suspension. An old application cannot enforce a suspension. If rollback is necessary while suspensions exist, keep authenticated traffic on a suspension-aware build until access controls are restored.
