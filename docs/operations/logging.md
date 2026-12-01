# Application logging

## Configure the Lantern service

Set variables on the Lantern application service in the intended Railway environment. Deploy the variable changes so the new process reads them at startup. Confirm the serving revision and deployment before exercising the application.

| Setting | Behavior |
| --- | --- |
| `LANTERN_LOG_ENABLED` | Hosted switch. `0` or unset disables all application events. `1` enables the selected severity. Set explicitly in each environment. |
| `LOG_LEVEL` | `error` (default) or `info`. INFO also includes errors. |
| `DD_SITE`, `DD_API_KEY` | Required only for enabled hosted delivery. Use the organization's intake site, e.g. `datadoghq.com` or `datadoghq.eu`, and store the API key as a private service variable. |
| `LANTERN_LOCAL_LOG_FILE` | For a local run, unset disables application events. A path enables JSON Lines output at the selected level. Choose an existing private directory. Newly created files use mode 0600. Local processes never use the hosted intake. |

For example, in a private local environment file set `LANTERN_LOCAL_LOG_FILE=lantern.log` and `LOG_LEVEL=info`, then restart Lantern. The relative path resolves from the process working directory. Remove the file setting and restart to disable. The operator manages retention and removal of this single file.

The service sends catalog events directly to the [Datadog Logs API](https://docs.datadoghq.com/api/latest/logs/#send-logs). Keep general Railway console forwarding to Datadog off for this service. Railway platform and existing process diagnostics have a separate lifecycle. Each accepted server occurrence makes one best-effort attempt with a three-second timeout. A destination failure leaves the business operation usable and emits a generic process warning once per continuous delivery failure. Delivery has no replay queue.

## Verify a deployment

1. **Staging, enabled at info.** Use a synthetic member or lead to submit a new focus version for review or confirm it. Record the UTC window, serving release and the action response's `X-Lantern-Request-Ref`. Search via a read-only Datadog MCP session with the query below and the recorded window. Check the release and retain a redacted match.
2. **Staging, enabled at error.** Repeat with a fresh transition and confirm its saved state. In a signed-in synthetic browser, dispatch a controlled first-party error for the installed handler (example below). Find the browser ERROR in the same observation window and verify zero INFO matches for the fresh action's reference. The automated tests exercise a real thrown browser exception and a database failure.
3. **Staging, disabled.** Set `LANTERN_LOG_ENABLED=0`, apply and verify it, including after a failed exercise. A fresh authenticated session response omits `browserDiagnostics` and fresh responses omit the logging request reference.
4. **Production.** The authorized operator sets enabled at info, uses an approved transition from ordinary work and repeats the scoped INFO lookup with `env:production`. Then apply and confirm `LANTERN_LOG_ENABLED=1` and `LOG_LEVEL=error`. Prefer an ordinary ERROR when one exists. Automated and staging coverage exercise ERROR delivery without manufacturing a production failure.
5. Allow up to ten minutes for the initial lookup (an operational observation window). Record a missing expected match as unverified. Confirm site, access, index filters, intake warnings and variable deployment. Record the team's actual searchable retention and dated events/day and estimated bytes/day by environment using Datadog usage data. Calculate monthly volume from the observed daily rate and record the assumed number of days. Save this evidence on #281 before expanding the catalog.

Example queries, with the reference, release and time range supplied by the operator:

```text
service:lantern env:staging status:info @event:focus.confirmed @request_ref:<reference>
service:lantern env:staging status:error @event:browser.exception @release:<release>
service:lantern env:production status:info @event:focus.review_requested @request_ref:<reference>
```

For the staging exercise, run this in the signed-in synthetic page's developer console:

```javascript
window.dispatchEvent(new ErrorEvent('error', {
  filename: location.origin + '/synthetic-staging-check.js',
  error: new Error('Controlled staging check'),
}));
```

Select an error's opaque `session_ref` and query the same environment with `@session_ref:<reference>` in the preceding time window. INFO history exists only while enabled at info. Session references rotate with the authenticated session or account. The server ignores caller-supplied event metadata. The browser reports unexpected network or response-reading errors from the shared API client and uncaught first-party exceptions. Reports carry an allowlisted view name and an empty body, with the referring URL omitted. Each app instance accepts up to ten reports per authenticated account in a minute, from up to 100 accounts per window. Server errors continue per occurrence.

During a production investigation, record the time and active configuration, temporarily enable the required level, run the scenario and restore enabled at error. The independent switch can suspend ingestion altogether.
