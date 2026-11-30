# Slack notifications pilot

This independent Python 3.11+ worker uses Lantern's existing read-only Team API.
It adds no web route, database migration, sign-in provider or GPU service.
It does not yet provide Slack update entry or the requested Lantern Account
notification settings; those remain in [the bot plan](../../docs/plans/slack-update-bot.md).

Delivery is explicitly configured: `off` sends nothing; `engineer` sends reminders
and the digest only to `engineerId`'s Slack DM; `team` enables mapped recipients
and sends the digest to the configured channel. Configuration defaults to off.
An engineer test does not enable team delivery. Existing `team-api` access must
be on or preview-enabled for the member who issues the source credential.

## Setup

1. Install [the minimal Slack manifest](slack-manifest.json) in the intended
   workspace. Invite the bot to the private destination channel before team rollout.
   The pilot asks only for `chat:write` and `im:write`; it reads no Slack history.
2. Issue a dedicated Team API token in Lantern Account, belonging to an approved
   active member of the intended department. Do not reuse the office TV's token.
   Record its 90-day expiry and keep token renewal on the operations calendar.
3. Use a separate model-scoped LiteLLM key, with bounded RPM/TPM, concurrency,
   expiry and budget. Keep the gateway management key out of worker configuration.
4. Copy `config.example.json` privately to
   `~/.config/lantern-notifications/config.json`, mode 0600, in a directory with
   mode 0700. Supply the three credentials privately. Do not commit the completed
   file or paste credentials in chat. Model URL is the origin before `/v1`.
5. Map immutable Lantern member IDs to verified Slack user IDs. Configure each
   recipient's IANA timezone and workdays: Monday=0 through Sunday=6. Defaults
   are `Pacific/Auckland` and `[0,1,2,3,4]`; an empty workday list disables reminders.
   Ziwei and Esther should receive `[0,1]` after their exact accounts are verified.
   Never infer the mapping or special defaults from display names.
6. Set `mode` to `engineer`. Run the immediate test below and verify both messages
   reach the engineer's bot DM. Test delivery stays in that DM even if the file
   already says `team`. The immediate test is limited to once per local date.
7. Install `worker.py` at `~/.local/lib/lantern-notifications/worker.py` and the
   supplied user units in `~/.config/systemd/user/`. After successful live testing,
   run `systemctl --user daemon-reload` and
   `systemctl --user enable --now lantern-notifications.timer`. Check the next
   trigger and journal. A user manager that survives logout is needed for unattended
   operation; arrange that with the host operator rather than assuming it exists.
8. After the engineer test is accepted and member mappings/settings are ready,
   change only `mode` to `team`. Keep `C0B9WP4DTE0` as the agreed
   **#engineering-team** destination. Channel membership must be appropriate for
   the source department's team-visible daily messages.

```sh
python3 -B tools/notifications/worker.py --config /private/config.json --state /private/delivery.sqlite --test
```

Normal execution checks the current time. Use `--now` only for deterministic
verification against synthetic data. It can cause a real message if used with
live credentials. `LANTERN_NOTIFICATION_TEST_HTTP=1` permits loopback fixture
servers; hosted connections require HTTPS. The on-host model may use loopback
HTTP on port 4000. No redirects forward credentials to another service.

## Behavior and limits

Reminders run on configured workdays, hourly from 10 am through 4 pm inclusive,
in each member's timezone. A five-minute delivery window permits timer jitter;
missed hourly reminders are not backfilled. Each successful API daily update,
including a status-only save, suppresses reminders for that date. The deployed
Team API remains authoritative about which updates are shared/published.
Only active members returned by that API receive reminders.

The digest runs Monday–Friday at 4:15 pm `Pacific/Auckland`, with a 15-minute
window. Daylight saving follows the IANA timezone database. It uses that exact
date, never a previous day's update. With no daily updates, it says so without
calling inference. With only status saves, it reports that there are no written updates.

The AI selects compact, verbatim excerpts grouped as progress, blockers and
requests for help. Every selected member and excerpt is validated against the
input; invented wording fails without posting. Grouping can still be wrong and
highlights may omit useful information. Digests use bold section headings and
first names (preserving Jian Wei as a two-word first name), with no introductory
AI label, source link or action button. Only daily message bodies
and opaque member IDs go to the model. It receives no goals, private notes,
emails, linked documents or Slack history. Only constant category headings use Slack markup; names and update excerpts
use plain-text blocks, so an update cannot trigger mentions or introduce an
executable Slack link.

SQLite reserves delivery before posting and stores only job metadata, Slack
message IDs and status, not update bodies or credentials. Share a single durable
state path across timer/manual runs. Concurrent workers cannot send the same
job independently. Failed inference rolls back preparation and may retry within
the delivery window. A crash during preparation or an ambiguous/rejected Slack
send leaves a record for operator reconciliation; there is deliberately no blind
repost. Delivery is not an exactly-once transaction across Slack and SQLite.

Inspect the local journal with `sqlite3 /private/delivery.sqlite
'SELECT job,status FROM deliveries;'`. Verify the destination in Slack before
repairing a record. Token expiry/revocation, hidden API access and upstream errors
fail closed. Logs contain bounded error codes rather than raw upstream messages.
There is no iPayroll or leave-based suppression in this pilot.

Disable with `mode: off` or stop only the user timer. Retain state to preserve
deduplication. Revoke only this worker's dedicated credentials when withdrawing
the pilot. No gateway or model restart is needed.

## Verification

`server/slack-notifications.integration.test.ts` runs the public worker CLI against
isolated real PostgreSQL-backed Lantern HTTP and fixture Slack/model HTTP servers.
It is included by the normal test glob. Run:

```sh
node --env-file=.env.example --import tsx --test server/slack-notifications.integration.test.ts
```

These tests establish scheduling, persistence, privacy and failure behavior.
They do not establish live Slack permissions, hosted API access, actual notification
push behavior, or the usefulness of model-selected highlights. Verify those with
the engineer pilot before enabling team delivery.

## Production replacement (not yet cut over)

The flagged application now has personal schedules and configured-owner bot
controls under Account, automatic exact-email matching, PostgreSQL delivery
claims and interval digest selection. Its scheduler starts only when the full
server configuration is present; department delivery settings default to paused.
Signed Slack update input and the reviewed production cutover are still pending.
The independent pilot remains live until those checks and receipt import finish.

Set these only in the web service’s private runtime configuration:
`SLACK_BOT_TOKEN`, `SLACK_WORKSPACE_ID`, `SLACK_APP_ID`, `SLACK_SIGNING_SECRET`,
`SLACK_DIGEST_BASE_URL`, `SLACK_DIGEST_API_KEY`, `SLACK_DIGEST_MODEL` and the
existing `LANTERN_FLAG_OWNER_EMAIL`. All seven Slack settings are required
together; the digest base URL requires HTTPS and uses a dedicated inference key.
The model transport receives only published bodies and opaque update IDs.
Enable `slack-updates` for the intended accounts only after staging verification.
Do not copy credentials into browser configuration or QA screenshots.
