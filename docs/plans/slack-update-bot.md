# Slack daily update bot

Status: the engineer pilot was accepted and team delivery enabled. The flagged
production replacement is implemented; maintainer review, release and cutover
remain pending.

Production Lantern owns personal schedules, automatic exact-email account
matching, delivery controls, signed Slack update input and durable scheduling.
The owner rejected a separate account-linking journey. See the current
[decision](../adrs/0024-production-slack-bot.md),
[weekly work rules](../rules/weekly-work.md#ww-08--personal-calendar-and-slack-updates),
[operation inventory](../api/inventory.md) and
[operations guide](../../tools/notifications/README.md#production-replacement-not-yet-cut-over).
Those sources replace the earlier proposed linking flow and independent-worker
architecture.

## Remaining release work

1. Review and merge the feature branch through a draft PR. Keep `slack-updates`
   hidden in production until the staged release checks pass.
2. Release additive schema 23 and scoped runtime privileges using the
   [release procedure](../operations/releasing.md). Configure the production
   scheduler and dedicated Slack/model credentials privately.
3. Apply the reviewed Slack manifest and reinstall the app for exact-email
   lookup and `/lantern`. Verify signed command and interaction callbacks in the
   engineer journey against the deployed service.
4. Stop the pilot timer and wait for its service to become inactive. Export the final receipt snapshot, then review and import the pilot’s mappings, personal schedules and sent receipts
   with production delivery paused. The pilot did not save an inference cutoff;
   explicitly review the initial interval boundary rather than claiming exact
   cutoff provenance.
5. Keep the pilot stopped before enabling the replacement. Verify
   engineer reminders, Slack input, personal dates and interval digest selection,
   then restore the already-authorized team delivery to #engineering-team.
6. Capture the deployed synthetic Slack form for the QA manual and hand off
   observable checks under the [QA workflow](../development/qa-issue-workflow.md).

Keep the pilot running until the replacement is ready. Local PostgreSQL,
HTTP/browser and fixture transport checks establish covered application behavior;
they do not prove hosted Slack callbacks, permissions or real message delivery.
Leave/payroll integration remains out of scope.
