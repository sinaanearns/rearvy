# Google OAuth verification and demo recording

## Current state (4 October 2026)

Project: `demo-rearvy-dev`. Branding is verified. Google Cloud reports a previous data-access submission was not approved. The submission was missing scope justifications and a demo video. Changing code or publishing the consent screen does not remove the unverified-app warning: Google must approve the requested data access.

The console Data Access form has an **unsaved draft** with the scopes below and justifications. Save is disabled while the demo URL is missing. Keep the browser tab open; this document preserves the draft if the session is lost. No verification request has been submitted.

## Scope alignment

| Service | Data scope | Actual use |
| --- | --- | --- |
| Calendar | `calendar.events` | Read upcoming events, check availability, and create/update approved events on the primary calendar |
| YouTube | `youtube.readonly` | Read owned channel, videos, and comments |
| YouTube Analytics | `yt-analytics.readonly` | Read engagement reports |
| Google Analytics | `analytics.readonly` | Read GA4 properties and reports |
| Gmail | `gmail.readonly`, `gmail.compose` | Read messages/threads; create editable drafts and send explicitly reviewed email |

Scope strings use the prefix `https://www.googleapis.com/auth/`. Email/profile/openid remain in the console for account identification. Calendar no longer requests full calendar administration. Analytics no longer requests write access. YouTube already requests only read access. The console draft removes unused full YouTube access and Gmail modify/addon/send declarations, and adds Calendar events and the Gmail scopes actually requested by the routes. Existing grants are not revoked by this change.

Audit every other OAuth client/Google route in this project before submission; Drive's existing connection route is outside this Calendar/YouTube fix and may require additional declarations and footage if offered to users.

## Justifications prepared in the console

Sensitive:

Rearvy lets users explicitly connect Google services. calendar.events reads upcoming events and availability and creates or updates events requested by the user; readonly cannot support scheduling, and full calendar management is unnecessary. youtube.readonly reads the user's channel, videos and comments for channel reporting; Rearvy does not upload, edit or delete YouTube content. yt-analytics.readonly reads engagement metrics for these reports. analytics.readonly reads GA4 properties and reports to display website performance. Permissions are requested when the user connects each service, rather than all at sign-in.

Restricted:

gmail.readonly reads the connected user's messages and threads for mailbox summaries, search and requested email assistance. gmail.compose supports creating and managing editable reply drafts and explicitly requested outgoing email. Readonly alone cannot create drafts; broader gmail.modify and full mailbox access are not needed. Users connect Gmail explicitly and can disconnect it in Rearvy. Other users' mailboxes are not requested by this connection.

## Recording script for the final submission

Use a staging environment and a dedicated account containing only demo data. Record in English. Keep the application name and OAuth client ID in the browser address bar visible during consent. Do not record passwords, tokens, auth codes, private messages, or personal events. Do not replace real results with the integration panel's example conversations.

1. Introduce Rearvy and open Integrations. Say: "Users choose which services to connect. Each service requests the permissions its features need."
2. Start YouTube connection. Show the unverified warning, account selection and the complete consent flow. Say: "This staging app is pending verification. YouTube requests read-only channel and analytics access."
3. Show the connected state and real channel/video metadata. Ask a question about demo video performance; show the underlying YouTube Studio metrics and Rearvy's matching answer. Demonstrate both YouTube data and analytics scopes.
4. Connect Calendar and show its complete consent flow. Show a demo event in Google Calendar, then upcoming events/availability in Rearvy. Request a new demo meeting, show the approval step, approve it, and show the resulting event in Google Calendar. Show an approved update if that functionality is exposed.
5. Connect Analytics, show consent, and compare a real GA4 report/property with Rearvy's read-only response.
6. Connect Gmail, show consent, and use a mailbox containing demo messages only. Demonstrate reading/summarizing a demo thread and creating an editable Gmail draft. Do not send an email for the recording; use the draft feature to demonstrate compose access. Show the draft in Gmail.
7. Show disconnect controls and explain that disconnect removes Rearvy's connection rather than deleting external content.
8. Review the recording for secrets and private information. Upload to YouTube Studio as **Unlisted**, provide the actual video URL, then save the console draft and review the complete submission.

The current local walkthrough draft only shows setup and the warning. It is **not ready for submission** and does not prove successful grants or API use. Current Firestore `8 RESOURCE_EXHAUSTED: Quota exceeded` errors prevent reliable loading of saved integration connections. Restore database availability before recording live data scenes. A real test account and completion of the OAuth consent flow are also needed.

Review the public privacy policy against actual Google data access, storage, sharing, retention/deletion and AI-provider processing before asserting compliance. Do not add unverified promises to the policy. Gmail restricted-scope verification may involve additional security review; follow Google's actual requirements.

Official requirements: https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
