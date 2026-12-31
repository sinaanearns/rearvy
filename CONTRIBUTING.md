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

Submit changes under the [MIT license](LICENSE). Preserve notices for third-party code and follow the [security policy](SECURITY.md) for private reports.

## Windows releases

Use the public main branch for contributions. Keep production configuration, customer data, signing material and build logs out of pull requests.

Publish signed Windows installers and their update metadata directly to [Rearvy Releases](https://github.com/sinaanearns/rearvy/releases). Update the package versions, website download metadata and .github/windows.sha256 in the release pull request. Verify the installer signature locally before uploading. The release workflow verifies all seven published asset digests against the reviewed manifest.

Version 0.1.59 moves Windows updates here. If an older installation cannot find updates, download [the latest Windows installer](https://github.com/sinaanearns/rearvy/releases/latest/download/RearvyUserSetup-x64.exe) and run it once.
