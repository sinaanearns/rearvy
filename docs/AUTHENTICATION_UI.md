# Account pages

The user signup and sign-in pages (`/signup` and `/login`) share the homepage's
`rearvy-sky` background, `SkyNav`, paper-studio illustration, and pill controls.
The existing two-column desktop layout becomes a single account form on smaller
screens. The shared card styles also keep the business account forms consistent.
The user account cards begin directly with the title and description.

The desktop illustration replaces the framed workspace screenshot and its
Approval-ready badge on both pages. Its transparent background blends into the
existing sky. It is decorative, has empty alternative text, and is hidden from
screen readers. The marketing column remains hidden on smaller screens.
`website/public/images/auth-paper-studio.webp` is a 1536 x 1024 asset with alpha,
encoded at WebP quality 88 (about 161 KiB). It loads through `next/image` with
reserved space and responsive sizes, without preloading the hidden mobile art.

The illustration was made with the built-in image-generation tool. Final prompt:

> Use case: stylized-concept. Asset type: a polished editorial illustration for the left column of Rearvy's signup and sign-in pages, replacing a dated app screenshot. Primary request: create a welcoming, premium sculptural PAPER STUDIO floating just above soft clouds, representing research, creativity, and completed work in one place. Subject: one flowing ivory paper ribbon gracefully sweeps through an open white book, a small folded blue paper plane, and a neatly organized set of a few blank sheets, forming a cohesive single sculptural scene. The book and paper should have lovely tactile folds, layered edges and gentle translucency, with a small violet-blue prism catching light. No computers, screens, windows, dashboards or UI cards. Style/medium: sophisticated editorial 3D paper sculpture, almost a photographed handmade architectural model; crisp silhouettes, fine paper texture, restrained detail, elegant art direction rather than toy-like clipart. Composition/framing: wide landscape 3:2 framing, approximately 1536 by 1024, one horizontal composition with all elements contained, plenty of transparent breathing room around the sculpture, soft cloud wisps near its base; the upper third remains relatively light and open. Lighting/mood: gentle daytime lighting, soft realistic ambient shadows, serene and optimistic. Color palette: warm ivory and white paper, soft periwinkle, sky blue, cobalt and subtle lilac accents, harmonious with an existing blue-to-violet sky gradient webpage. Transparent background: actual alpha transparency, including the outer sky area; no rectangular background, no painted checkerboard. Text: none. Avoid: text, numbers, slogans, logos, watermarks, black outlines, dark panels, neon circuits, generic glass spheres, clutter, fake product interface, decorative button labels. Deliver one finished high quality image with genuinely transparent outer background.

Both user account pages offer email/password and **Continue with Google**.
The Google button uses Google's official color logo and the existing Firebase
popup integration. Google's own account chooser is hosted by Google; Rearvy
controls the account pages and button leading to it.

**Continue with Rearvy** on signup opens the existing `/login` flow for people
who already have an account. The login form groups the Rearvy and Google buttons
at the top, above the email divider. The Rearvy button submits the existing
email/password form, including required-field checks and Enter-key submission.
An existing signed-in session continues through
the login page automatically. The action keeps the OAuth consent return path and
Shopify claim, and becomes disabled while another sign-in is in progress.

The shared `RearvySignInButton` uses a real link for signup and a native submit
button for credentials. Rearvy's own account login uses the existing Firebase
session. Websites that offer Rearvy as a login provider use the separately
documented [Sign in with Rearvy flow](rearvy-sign-in.md).

`website/src/lib/auth/sign-in-flow.ts` shares Google popup/hydration handling,
local return-path validation, and links between signup and sign-in. OAuth consent
queries and Shopify claims survive those links. Existing default destinations
and the business sign-in policy remain in place.

In Electron, Google authentication uses the existing `/desktop-auth` browser
bridge rather than an embedded Google popup. Both signup and sign-in detect the
bridge when it becomes available after hydration. Profile initialization uses
the authenticated user's Firebase token, runs in the background, and does not
hold up successful Google sign-in.

Keep Google enabled in Firebase Authentication and authorize the exact host
being used. `localhost` and `127.0.0.1` are different hosts. The local web client
uses the project's Firebase-hosted auth handler. No new OAuth scopes or providers
are introduced by this UI change.

Verification should cover desktop/mobile layout, keyboard focus, required email
fields, the six-character signup password minimum, password-reset feedback,
return links, the Continue with Rearvy signup action, and opening/cancelling
Google authentication from both forms.
A completed sign-in requires a real account; reaching Google's chooser alone
does not prove a completed authentication session.

References: [Firebase Google authentication](https://firebase.google.com/docs/auth/web/google-signin)
and [Google sign-in branding](https://developers.google.com/identity/branding-guidelines).

The `/desktop-auth` handoff page uses the same noon sky and shared light account
card styles. A compact, centered card shows the sign-in status or an accessible
error, with a return-to-sign-in action. The existing token exchange and desktop
callback flow remain unchanged.
