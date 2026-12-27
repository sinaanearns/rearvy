# Rearvy AI

Rearvy combines chat, Maria voice assistance, connected apps and task automation across web, desktop and Android. This source release is based on v0.1.53. Employees and computer control features are included under the same [MIT license](LICENSE) as the rest of the Rearvy code.

## Run the web app

Use Node.js 24 and npm. From the repository root, run the following commands.

```sh
npm ci --prefix website
cd website
node -e "require('node:fs').copyFileSync('.env.example', '.env.local', 1)"
npm run dev
```

Open http://localhost:3000. The copy command protects existing local settings. Configure your own Firebase web app in `website/.env.local` using the `NEXT_PUBLIC_FIREBASE_*` fields for authentication and storage. Set provider credentials for the integrations you use. Keep service accounts and model keys on the server.

## Explore the source

| Component | Entry point |
| --- | --- |
| Web UI and server routes | [website/src](website/src) |
| Electron and browser relay | [desktop-app](desktop-app) |
| Android and Maria | [Android setup](android-app/README.md) |
| Hosted employee tools and workflow execution | [Chat worker](infra/chat-worker) |
| Desktop automation | [Agent S setup](docs/agent-s-computer-use.md) |
| MCP integration | [MCP server](mcp-server) |
| Training and evaluation | [Training guide](training/README.md) |
| Developer API | [API reference](docs/REARVY_PUBLIC_API.md) |

For desktop development, run `npm run install:all` and `npm run dev:both` from the root. To fetch the optional upstream desktop agent, run `git submodule update --init agent-desktop`. Android builds use Firebase placeholders in `FirebaseDefaults` in [RearvyConfig.kt](android-app/app/src/main/java/com/rearvy/android/data/config/RearvyConfig.kt). Replace those with your app registration.

## Running your own instance

The clients still reference hosted Rearvy services, downloads and update feeds. Review endpoints before connecting real accounts. For independent hosting, configure your own worker, Firebase project, OAuth redirects, email recipients and update feeds. Use a separate test account for browser and device automation.

The separate Glims application is optional. Set `GLIMS_WEB_ORIGIN` or `GLIMS_WEB_SOURCE` to integrate it. This source distribution omits production credentials, signing keys, private history, promotional audio and video, packaged downloads and deployment workflows. Build the browser relay with `node scripts/stage-browser-extension.mjs`. Set `NEXT_PUBLIC_REARVY_FILM_URL` and `NEXT_PUBLIC_REARVY_WELCOME_AUDIO_URL` to supply your own optional media. Model weights and access to third-party services are separate.

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) for checks and [SECURITY.md](SECURITY.md) for private reporting. The [MIT license](LICENSE) permits commercial use. Retain the license and copyright notice when redistributing the software. Third-party material keeps its own licenses. See [NOTICE](NOTICE).
