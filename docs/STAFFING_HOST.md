# Staffing on a Windows host

The Windows host opens an outbound TLS WebSocket to the chat Worker. It does
not listen for HTTP requests. Only the staffing route is available through
this connection. The Worker checks Firebase tokens and applies the existing IP
and user limits. The host checks each token again using Firebase Admin, then
runs the same permissions, review and transaction logic as the Next route.
No shell, general URL dispatcher, billing route or machine-control API is exposed.

The relay keeps at most three requests in memory and does not write request
content to Durable Object storage. Requests expire after 90 seconds and the
relay never retries them. An in-flight transaction can still finish after a
disconnect. Check the original receipt before submitting a change again.
Uploads retain the 15 MB file limit. Relay responses are limited to 24 MiB.

## Operator setup

Use Node 24 with the repository dependencies installed. Keep credentials in
the private website environment. Build on the host from the repository root.

```powershell
node website/scripts/build-staffing-host.cjs
$fingerprint = powershell.exe -NoProfile -File website/scripts/staffing-host.ps1 -Initialize
```

Initialization stores the random host token with Windows DPAPI for the signed-in
user and returns its SHA-256 fingerprint. Configure the Worker with that
fingerprint as STAFFING_HOST_SHA256 and preserve existing bindings. Never
upload host.dpapi, the raw token or the private environment. Use the existing
STAFFING_ORIGIN setting only for an independently verified HTTPS backend.
When set, it takes precedence over the relay. The host and Worker must refer
to the same Firebase project. Forks must use their own Worker URL and project.

Run website/scripts/staffing-host.ps1 under the current user's limited account
at logon. The script uses a single-instance file lock and restarts failed
processes. Rebuild after source changes and restart the task. The relay is
unavailable while this machine sleeps, signs out or loses network access.

```powershell
Get-ScheduledTask -TaskName 'Rearvy Staffing Host'
Get-Content "$env:LOCALAPPDATA/Rearvy/StaffingHost/status.log" -Tail 12
Stop-ScheduledTask -TaskName 'Rearvy Staffing Host'
Start-ScheduledTask -TaskName 'Rearvy Staffing Host'
```

The log records connection state, HTTP status and poll counts. The host polls
due staffing links and handles retention cleanup every five minutes after a
successful pass. After failures the interval increases to 10, 20 and then 40
minutes. This is independent of the broader autonomous work scheduler.
Firestore storage quota errors return 429. No data is silently transferred
to a different store. The model server is restricted to loopback on port
11436 with cloud fallback disabled. The local model must already be installed.

## Free workflows and checks

- Upload an XLSX roster with a Name column and optional Skills, Available
  and Location columns. Review before confirming. Use `/manpower list candidates`
  to export a workbook. Live Excel sync separately requires an authorized
  Microsoft business drive.
- `/paper portfolio` reads the user's simulated ledger. The ledger uses the
  user's hypothetical fills and does not contact a broker. Broker snapshots
  require separate authorization.
- Desktop video export uses the machine's browser and private storage.
  No remote rendering endpoint is enabled by this relay.
- The Stripe test endpoint is separate and disabled without its sandbox
  configuration. See [billing test mode](BILLING_TEST_MODE.md).

Run `node --test "infra/chat-worker/*.test.mjs"` to check relay authentication,
socket isolation, limits, failure handling and request correlation. For live
checks use a disposable Firebase user with fictional data and remove its
records and authentication account after testing.
