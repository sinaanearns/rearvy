![Rearvy AI — source-available chat, voice and task automation for web, desktop and Android](docs/images/rearvy.png)

[Demos](#demos) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Desktop and Android](#desktop-and-android) · [Source map](#source-map) · [Contribute](CONTRIBUTING.md) · [PolyForm Noncommercial license](LICENSE)

**Rearvy AI** lets you type a request, talk to Maria, or give a recurring job to an AI assistant. In Rearvy, these assistants are called **Employees**. Each can have its own role and instructions.

## Demos

### Maria at work

<table>
  <tr>
    <td width="35%" valign="top"><a href="docs/images/maria-phone.gif"><img src="docs/images/maria-phone.gif" width="100%" alt="Maria opens Clock, selects Timer, then opens Android Settings. A message confirms all three steps completed."></a></td>
    <td width="65%" valign="top">
      <h4>One request, three Android actions</h4>
      <blockquote>Screen task open Clock then tap Timer in Clock then open Settings</blockquote>
      <p>Watch the purple Maria orb at the top of the phone. After this single typed request, Maria switches from Stopwatch to Timer, opens Settings and confirms all three steps. No further taps were needed.</p>
      <p>Recorded on the Android v0.1.51 development build with <strong>Rearvy screen tasks</strong> enabled in Accessibility. The <a href="android-app/app/src/release/AndroidManifest.xml">Play release</a> excludes this service.</p>
    </td>
  </tr>
</table>

#### Maria (Rearvy) on Calls

In **Rearvy Desktop → Meetings**, choose how Maria should help. This recording shows the setup for a sample Zoom call. Watch the meeting link become optional when **Silent** is selected.

[![Rearvy’s Maria on Calls panel switches from Both to On Call, enters a sample meeting title, selects Silent and returns to Both.](docs/images/maria-on-calls.gif)](docs/images/maria-on-calls.gif)

**On Call** adds Maria as a visible participant. **Silent** keeps assistance private. **Both** combines the two. To have Maria join a live call, [configure a meeting bot provider](docs/MEETING_NOTETAKER.md#provider-configuration) first.

### Employees and computer control

Select a GIF to enlarge it, or [skip to still screenshots](#screenshots).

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

### Employees and Maria on Android

<table>
  <tr>
    <th width="33%">Employees</th>
    <th width="34%">Completed work</th>
    <th width="33%">Maria in Clock</th>
  </tr>
  <tr>
    <td valign="top"><a href="docs/images/android-employees.png"><img src="docs/images/android-employees.png" width="100%" alt="Employees roster with an Analyst, a Message button and an option to add an employee"></a></td>
    <td valign="top"><a href="docs/images/android-runs.png"><img src="docs/images/android-runs.png" width="100%" alt="Completed run comparing two indoor skydiving dates and recommending the option that fits the group budget"></a></td>
    <td valign="top"><a href="docs/images/maria-stopwatch.png"><img src="docs/images/maria-stopwatch.png" width="100%" alt="The purple Maria orb above the Stopwatch screen in Android Clock"></a></td>
  </tr>
  <tr>
    <td valign="top">Open <strong>Roster</strong> to add an employee or message an existing one.</td>
    <td valign="top">Open <strong>Runs</strong> to review the task and its result. Here, booking ahead keeps a group outing within budget.</td>
    <td valign="top">The purple orb follows Maria into Clock during the <a href="#maria-at-work">Android screen task</a>.</td>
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

Rearvy-authored source code and documentation in this release are [source-available under the PolyForm Noncommercial License 1.0.0](LICENSE). Personal projects, learning, noncommercial research, experimentation, modification and noncommercial redistribution are permitted subject to the license. Commercial use of newly licensed material requires a separate written license from the applicable rights holder. Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Third-party components retain [their own licenses](NOTICE).

The earlier MIT-licensed snapshot remains available under [its original terms](https://github.com/sinaanearns/rearvy/blob/0055047e94e6c0e5a6dfa6f6af12c7deada4767a/LICENSE). This change does not revoke any rights already granted under MIT. Hosted Rearvy services are governed separately by their service terms.
