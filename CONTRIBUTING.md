# Contributing

Describe the behavior you want to change and include a regression test with the fix. Use local test accounts and remove sensitive data from logs and screenshots.

From the root with Node.js 24, run the checks for the components you changed.

```sh
npm ci --prefix website
npm run typecheck --prefix website
npm test --prefix website
node --test infra/chat-worker/index.test.mjs
```

For Electron, install the desktop dependencies and run `npm run test:desktop`. For Android, run `./gradlew testDebugUnitTest` from android-app or use gradlew.bat on Windows.

Submit contributions you have the right to license under the [PolyForm Noncommercial License 1.0.0](LICENSE). Do not submit third-party code unless its license permits inclusion; preserve all applicable third-party notices. Any separate commercial licensing of contributed material requires the applicable rights holder’s permission. Follow the [security policy](SECURITY.md) for private reports.
