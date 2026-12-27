# Rearvy Chat tools

The packaged desktop app and Android production configuration use the hosted chat service. In Chat, choose **+ → Employees** to pick a hosted employee. The selection keeps your draft in the composer. Review it and press Send. Android also offers **Manage employees** in this menu.

On desktop, the **Employees** tab beside **Computer** opens the existing local Employees workspace. Its roster, permissions and job history are independent of hosted chat. Selecting a worker in this panel leaves the main chat URL alone. Local Next.js development uses its existing model tools. Static web builds only have the hosted picker.

## Hosted chat examples

Send a text message without an attachment. Use /tools for help.

| Message | Result |
| --- | --- |
| /hire Maya &#124; Editor &#124; Keep it brief | Add a hosted employee |
| @Maya: Draft a launch announcement | Run a task using the employee's instructions |
| /employees | List employees and IDs for duplicate names |
| /task Review &#124; Check the launch copy | Save a pending task |
| /mission Estimate &#124; Calculate 5 plus 9 | Create a manual mission |
| /run mission Estimate | Execute the mission |
| /automation Weekly &#124; Draft a weekly report outline | Create a manual automation |
| /run automation Weekly | Run the saved instructions |
| /computer | Check paired devices |
| /computer research Compare public pricing for two providers | Queue research with the [paired desktop helper](../infra/chat-worker/desktop-research.md) |
| /runs | Show recent work and research results |
| /trade RELIANCE.NS | Get a timestamped Yahoo Finance quote and recent daily closes when available |
| @Maya: /pdf Launch brief | Prepare document text |

Choose **Save PDF** under the response. Android opens a file picker. On desktop choose a PDF destination in the print dialog. The export contains the reply text, excluding attachments and interactive cards. Market requests are read-only and quotes can be delayed. The research link supports research only and expires. Windows app control still requires the local desktop runtime.

## Release and verification

The hosted commands require deploying the updated Worker in infra/chat-worker. Rebuild the packaged desktop and Android clients for their new menus and export controls. Existing account authentication, usage limits and worker pause settings apply. If chat history fails after dispatch, check /runs or the relevant list before retrying.

Run node --experimental-transform-types --test infra/chat-worker/index.test.mjs with Node 24. In website run npm run typecheck and node --import tsx --test src/lib/desktop/cloud-service-routes.test.ts. In android-app run gradlew.bat :app:testDebugUnitTest :app:assembleDebug. The ChatPdfTest instrumentation test checks multi-page output on an Android device with the matching debug signature.
