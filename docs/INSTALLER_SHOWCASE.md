# Windows installer theme and slideshow

The Windows wizard uses Rearvy's dark background, light text, Segoe UI, and
violet progress bar. The license, folder selection, components, Start Menu,
installation, and finish pages share the same palette. Native navigation,
keyboard focus, disabled buttons, and installation behavior are preserved.

During installation, four slides introduce documents and drafts, research,
connected apps, and voice input. Each pairs explanatory text with an example
task. Slides advance every seven seconds and loop. Windows' disabled client-area animation preference also stops
automatic rotation. Examples are illustrative and do not run during setup.

## Implementation

- `scripts/desktop/installer-slides.mjs` owns the copy and SVG layout. Keep its
  1800 × 720 dimensions and four slides in sync with the native renderer.
  The SVG and BMP files under `desktop-app/build/installer-showcase*` are generated.
- `scripts/desktop/generate-nsis-assets.mjs` creates the 24-bit Windows BMP.
  `npm run generate:nsis-assets` regenerates the header and showcase. Windows
  release builds also regenerate all four slides before packaging.
- `desktop-app/build/installer-showcase.nsh` adds a native bitmap control during
  the install-files page. Its bounds come from the existing details rectangle,
  so it follows the dialog's font/DPI scaling without moving other controls.
  GDI halftone scaling preserves small-text quality and the artwork's aspect
  ratio. The native details list stays above the artwork in the window order.
  All images are scaled and cached on entry; timer callbacks only swap handles.
  StdUtils is already bundled by electron-builder, so no extra plugin download
  or runtime dependency is needed. The timer is stopped before bitmap disposal.
- `installer.nsh` binds the SHOW and LEAVE callbacks through electron-builder's
  `customPageAfterChangeDir` hook. The directory PRE callback is preserved.
  Native controls and GDI resources are released on page exit and GUI shutdown. Rendering failure
  leaves the normal installer usable. Silent updates and uninstallers do not
  display or extract the showcase.
- `installer-theme.nsh` wraps MUI's page-hook dispatcher to apply colors after
  each page creates its controls, retaining existing callbacks. Installer and
  uninstaller both receive the theme. No polling timer is used for theming.
  Because this wraps an internal macro, rerun the compile and native wizard
  checks when upgrading electron-builder or NSIS. Unsupported Windows title-bar
  attributes are ignored by older Windows versions; native chrome remains usable.

The artwork is included locally. No browser, external service, network request,
account access, or artificial delay is added to the production installation.
Keep capability copy aligned with `website/src/lib/rearvy-knowledge/product-docs.ts`.
The page callbacks use the existing [NSIS Modern UI hooks](https://nsis.sourceforge.io/Docs/Modern%20UI%202/Readme.html).
Rotation uses the bundled [StdUtils window timer](https://muldersoft.com/docs/stdutils_readme.html#window-timer-functions).

## Verification

Run `npm run test:desktop-release` for BMP encoding/raster checks and existing
release tests. On Windows, with electron-builder's cached NSIS compiler, it
also compiles the production installer include for both installer modes. Set
`MAKENSIS_PATH` to use a different compiler. The compile fixture aborts if run.

For a native UI and lifecycle check, run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/desktop/verify-installer-showcase.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/desktop/verify-installer-showcase.ps1 -Wizard
```

Use `-MakeNsis <path>` if the NSIS cache is elsewhere. This builds a harmless
preview that checks all four slides, pause/resume, bounds, bitmap/timer disposal,
missing-image fallback, and silent mode. It
captures only its own window to
`desktop-app/.generated/installer-showcase/installer-showcase-preview.png`,
then exits after about 11 seconds. Test rotation is accelerated to 1.2 seconds.
The `-Wizard` fixture captures the other pages and exercises their Next/Finish
navigation. Neither fixture installs Rearvy or changes the registry.

Before publishing a release, visually exercise the packaged installer at
100%, 150%, and 200% Windows scaling, including completion and cancellation.
The preview and compile checks do not constitute a full installed-app or
release verification.
