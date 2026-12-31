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

Maintainers publish the signed build to the legacy update feed first so installed clients can still upgrade. Compare its files with the local signed build. In the release pull request, update the package versions, website download metadata and .github/windows.sha256 together. Include one SHA-256 and filename per asset in sha256sum format. Merging a changed checksum file publishes the verified files here. The workflow runs only on the official main branch and never executes downloaded binaries. It will not overwrite an existing release.

[Earlier Windows builds](https://github.com/sinaanearns/rearvy-desktop-releases/releases) remain available for existing installations.
