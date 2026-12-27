# Glims Windows browser app

Glims lives in its own project folder beside the original Android app:

- `mingle/`: the original Android/mobile application, unchanged.
- `glims-web/`: the Windows/browser version, with its own source, package.json, lockfile, environment, and build.
- Rearvy remains in `C:\Users\developer\rearvy2.0` and consumes only the exported web files or proxies the independent Glims deployment.

The web version reuses the existing Glims screens, Firebase project, social features, colors, type, and imagery. Desktop windows above 900px use a wider welcome page, left navigation, readable feed width, and centered forms. Smaller browser windows retain the existing mobile layout. Glims' privacy-policy content is unchanged.

## Develop and validate

Run `npm ci`, copy `.env.example` to `.env.local`, and provide Glims' public Firebase settings. Then use `npm run web`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build:web`.

The app exports to `dist/` and uses `/glimpse` as its public base path. In the separate Rearvy project, `npm run glimpse:build --prefix website` builds this folder and stages only its compiled output. The ignored `.glims-source.local.json` holds this machine's source path; other machines can set `GLIMS_WEB_SOURCE` to this folder's absolute path instead.

## Independent production deployments

Deploy **this folder** as a separate Vercel project, using its `vercel.json`. Set its `EXPO_PUBLIC_*` build variables from `.env.example`, using the Glims backend. The exported app's public link origin remains `https://rearvy.com/glimpse`.

Set `GLIMS_WEB_ORIGIN=https://<your-glims-deployment-host>` on Rearvy. Rearvy then proxies `/glimpse` and its routes/assets to the independent Glims deployment and does not install or build Glims source. Both projects remain separate; visitors use the shared public URL. Do not change Rearvy's `/__/auth` Firebase proxy. Keep Glims' authDomain pointed at its own Firebase-hosted domain.

Authorize `rearvy.com` and `www.rearvy.com` in Glims Firebase Authentication as appropriate. Verify Storage/R2 CORS for the public origin and provider login before release. Backend/media service costs still apply. No Firebase rules are redeployed by this integration.

## Privacy and verification

`/glimpse/privacy-policy` opens the existing Glims privacy tab. The Android checkout and ongoing Rearvy privacy-policy work are not edited.

Check wide and narrow viewports, sign-in and signup forms, feed/reels/profile navigation, image uploads, direct links, back/refresh, and policy access. Live provider login, uploads and cross-account delivery require the configured services and test users. Do not inject demo accounts or posts to make an empty feed appear populated.
