![Rearvy AI — open source chat, voice and task automation for web, desktop and Android](docs/images/rearvy.png)

[Demos](#demos) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Desktop and Android](#desktop-and-android) · [Source map](#source-map) · [Contribute](CONTRIBUTING.md) · [MIT license](LICENSE)

**Rearvy AI** lets you type a request, talk to Maria, or give a recurring job to an AI assistant. In Rearvy, these assistants are called **Employees**. Each can have its own role and instructions.

## Demos

These silent recordings show Rearvy v0.1.53 on Android and Windows. Select a GIF to enlarge it, or [skip to still screenshots](#screenshots).

### Maria voice

Tap the phone icon to start a voice session. Watch Maria switch to **Listening**, then tap the red phone to hang up.

[![Android chat switching from idle to Listening and back as a Maria voice session starts and ends](docs/images/maria-voice.gif)](docs/images/maria-voice.gif)

<table>
  <tr>
    <th width="46%">Employees on Android</th>
    <th width="54%">Computer control on Windows</th>
  </tr>
  <tr>
    <td valign="top">Switch from <strong>Roster</strong> to <strong>Runs</strong> to see how a completed task compares booking dates against a group budget.</td>
    <td valign="top">Use the mouse inside Rearvy’s Windows virtual machine. This manual demo checks the bill split in Calculator. 215 ÷ 4 comes to <strong>53.75</strong> each.</td>
  </tr>
  <tr>
    <td valign="top"><a href="docs/images/employees.gif"><img src="docs/images/employees.gif" width="100%" alt="The Employees roster switches to Runs, shows a completed budget comparison, then returns to the roster."></a></td>
    <td valign="top"><a href="docs/images/computer-control.gif"><img src="docs/images/computer-control.gif" width="100%" alt="In the Computer panel, the pointer clicks 215 divided by 4 in Windows Calculator and the result is 53.75."></a></td>
  </tr>
</table>

## Screenshots

The same chat in **Rearvy v0.1.53** on Windows and Android. Ask Rearvy to split SGD 215 among four people and it gives you **SGD 53.75 each**. Choose **Save PDF** to export the reply.

<table>
  <tr>
    <th width="77%">Windows desktop</th>
    <th width="23%">Android</th>
  </tr>
  <tr>
    <td valign="top"><a href="docs/images/windows-chat.png"><img src="docs/images/windows-chat.png" width="100%" alt="Windows chat showing the bill split and the open tools menu with Employees, Computer research, Make PDF and Trading"></a></td>
    <td valign="top"><a href="docs/images/android-chat.png"><img src="docs/images/android-chat.png" width="100%" alt="Android chat with Maria showing the same bill split, Save PDF buttons and voice controls"></a></td>
  </tr>
</table>

Select either screenshot to enlarge it. On desktop, the **+** menu shown above is where you can choose an Employee for your next message.

### Computer control on Windows

Open **Computer** in the right panel to see the Windows virtual machine running inside Rearvy. Click the live screen to use the mouse and keyboard, or describe a task in **Tell the computer what to do**. The screenshot shows manual control. **Teach a task** lets you demonstrate a sequence of steps.

[![Rearvy desktop with a live Windows 11 virtual machine beside chat. The Computer panel shows You have control, Release control, Teach a task and the task input.](docs/images/windows-computer.png)](docs/images/windows-computer.png)

### Employees and Maria voice on Android

<table>
  <tr>
    <th width="33%">Employees</th>
    <th width="34%">Completed work</th>
    <th width="33%">Maria voice</th>
  </tr>
  <tr>
    <td valign="top"><a href="docs/images/android-employees.png"><img src="docs/images/android-employees.png" width="100%" alt="Employees roster with an Analyst, a Message button and an option to add an employee"></a></td>
    <td valign="top"><a href="docs/images/android-runs.png"><img src="docs/images/android-runs.png" width="100%" alt="Completed run comparing two indoor skydiving dates and recommending the option that fits the group budget"></a></td>
    <td valign="top"><a href="docs/images/android-maria.png"><img src="docs/images/android-maria.png" width="100%" alt="Maria in a voice session with Listening displayed under her name and a red hang-up button"></a></td>
  </tr>
  <tr>
    <td valign="top">Open <strong>Roster</strong> to add an employee or message an existing one.</td>
    <td valign="top">Open <strong>Runs</strong> to review the task and its result. Here, booking ahead keeps a group outing within budget.</td>
    <td valign="top">Tap the phone icon in chat to talk to Maria. <strong>Listening</strong> means you can speak. Tap the red phone to end the call.</td>
  </tr>
</table>

## From a request to a PDF

Imagine you need a one-page launch brief. In hosted chat on desktop or Android, create an editor named Maya, ask for a draft, then review it before saving.

![First give Maya a role, then ask for a launch brief, then review the reply and choose Save PDF.](docs/images/workflow.png)

Send these messages **one at a time** in hosted chat.

```text
/hire Maya | Editor | Write in plain English. Keep it under 150 words.
```

```text
@Maya: /pdf Draft a launch brief for our Friday beta. Invite 20 testers to try voice chat and report one issue each.
```

Choose **Save PDF** under Maya’s reply. On desktop, select a PDF destination in the print dialog. On Android, choose where to save the file.

> [!NOTE]
> This example requires the [hosted chat worker](infra/chat-worker). The local web app uses its own tools. The desktop **Employees** tab also has a separate roster. See [Chat tools](docs/CHAT_TOOLS.md) for more examples.

## Quick start

### 1. Install the web app

Use **Node.js 24** and **npm**. From the repository root, run these commands.

```sh
npm ci --prefix website
cd website
```

### 2. Set up your environment

If you already have `website/.env.local`, skip the copy step. Otherwise, run this command inside `website`.

```sh
node -e "require('node:fs').copyFileSync('.env.example', '.env.local', 1)"
```

Fill in the `NEXT_PUBLIC_FIREBASE_*` fields in `.env.local` with your Firebase web app settings for sign-in and storage. Add credentials for the integrations you plan to use. Keep service accounts and private model keys on the server.

### 3. Start the development server

```sh
npm run dev
```

Open [localhost:3000](http://localhost:3000) in your browser.

## Desktop and Android

| Platform | How to get started |
| --- | --- |
| **Desktop** | From the repository root, run `npm run install:all`, then `npm run dev:both`. |
| **Android** | Replace the `FirebaseDefaults` placeholders in [RearvyConfig.kt](android-app/app/src/main/java/com/rearvy/android/data/config/RearvyConfig.kt) with your app registration. Follow the [Android setup guide](android-app/README.md). |
| **Browser relay** | Run `node scripts/stage-browser-extension.mjs` from the repository root. |

To fetch the optional desktop agent, run `git submodule update --init agent-desktop`.

## Source map

| I want to work on… | Start here |
| --- | --- |
| Web interface and server routes | [website/src](website/src) |
| Electron and the browser relay | [desktop-app](desktop-app) |
| Android and Maria | [android-app](android-app) |
| Hosted Employees and task execution | [Chat worker](infra/chat-worker) |
| Computer control | [Agent S setup](docs/agent-s-computer-use.md) |
| MCP integrations | [MCP server](mcp-server) |
| Model training and evaluation | [Training guide](training/README.md) |
| Developer API | [API reference](docs/REARVY_PUBLIC_API.md) |

## Self-hosting

> [!IMPORTANT]
> The clients still point to some hosted Rearvy services, downloads and update feeds. Review these endpoints before connecting real accounts. Use a test account for browser and device automation.

For an independent deployment, configure your own chat worker, Firebase project, OAuth redirects, email recipients and update feeds.

<details>
<summary>Optional integrations, media and release contents</summary>

- **Glims** is a separate app. Set `GLIMS_WEB_ORIGIN` or `GLIMS_WEB_SOURCE` to integrate it.
- **Media** can be supplied through `NEXT_PUBLIC_REARVY_FILM_URL` and `NEXT_PUBLIC_REARVY_WELCOME_AUDIO_URL`.
- **Source release v0.1.53** excludes production credentials, signing keys, private history, promotional media, packaged downloads and deployment workflows. Model weights and access to third-party services are separate.

</details>

## Contributing and licensing

Start with the [contribution guide](CONTRIBUTING.md). Report security issues privately using the [security policy](SECURITY.md).

Rearvy code, including Employees and computer control, is available under the [MIT license](LICENSE). Commercial use is welcome. Keep the copyright and license notices when redistributing the software. Third-party components retain [their own licenses](NOTICE).
