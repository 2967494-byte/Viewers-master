# Windows 7–8: the shared desktop viewer (0.1.3)

Status: superseded. The user reported roughly five minutes to first view and a stall around frame 42 on a Windows 7/8 computer with 4 GB RAM, despite a locally downloaded study. Do not recommend or publish 0.1.3 for this hardware. See `windows-legacy-hardware-diagnostics-2026-11-19.md` for the next hardware-first diagnostic candidate. The remainder records the original experiment, not its suitability on the user's computer.

The requirement is one desktop viewer interface across Windows versions, including the toolbar, viewport controls, panorama editor and tools. A toolbar wrapped around the mobile CPU viewer does not meet that requirement and was abandoned. Version 0.1.1, which the user confirmed opens a large study on the old computer, remains preserved separately.

Version 0.1.3 uses the same OHIF application and UI sources as Windows 10+. The only viewer-source transformation is a build-time change to the software renderer's automatic texture budget, from the generic 256 MiB hint to the existing 768 MiB desktop ceiling. CSS is byte-for-byte identical. The default precision/storage decisions, source voxel cache, texture implementation, maximum 2× Z sampling guard and quality selector are otherwise unchanged. This is not the mobile Canvas renderer and it does not have the same memory footprint.

Electron 22.3.27 supplies Windows 7/8 support. Native startup selects ANGLE/SwiftShader, so the full WebGL application renders on CPU instead of relying on the old Intel driver. The app always opens the full desktop route, including when an older persisted policy requests the mobile CPU path. Automatic transitions to the mobile UI are disabled; a graphics-process failure closes the viewer and reports failure instead of looping or replacing the interface. The legacy update feed stays separate from Windows 10+.

Initial feasibility tests demonstrated a limitation: forcing maximum detail for an 800×800×750 volume crashed the software graphics process. That 0.1.2 experiment was not published or offered for installation. With the normal adaptive storage path and the legacy-only budget adjustment, 0.1.3 loaded all 750 frames and displayed the three MPR views with the full desktop toolbar. Sampling metadata reported 629 display Z positions from 750 source positions, approximately 0.24 mm instead of 0.20 mm. All 750 source frames remain available in CPU memory. This does not establish diagnostic equivalence or eliminate memory limits on old hardware.

Validation uses `.scripts/test-win7-desktop.cjs`, a hidden/offscreen Electron 22 window, the actual native local server and local study bundles. The 450×600×600 series opened in the feasibility pass; the final 800×800×750 synthetic stress fixture loaded successfully with software rendering, five canvases and no graphics-process crash. Its synthetic anatomy cannot produce a reliable automatic jaw arch, so this test does not establish clinical panorama quality. The user's Windows 7 computer and actual large study still need a retest of version 0.1.3. No speed equivalence to Windows 10+ is claimed.

Reproduction:

1. To reproduce the superseded experiment, run `node .scripts/prepare-win7-desktop.cjs --desktop --software-experiment` in a fresh staging directory. It snapshots the separate Windows project into `tmp/windows-legacy-desktop-20261119/app`; it does not edit the original project.
2. Run `node --max-old-space-size=8096 .scripts/build-legacy-viewer.cjs --software-experiment`. All compiler and asset-copy destinations are redirected to the separate `viewer-dist` folder. The loader changes only the software-profile budget expression.
3. Build the staged native app with `npm.cmd run build`; package with electron-builder, `--win --x64 --config electron-builder.win7.json --publish never`.
4. Run the test with the Electron 22 executable. `ORBITAL_LEGACY_FIXTURE` optionally selects a fixture directory containing `_viewer/representations.json`.

Evidence and installer are under `tmp/windows-legacy-desktop-20261119/`. `interface-verification.json` records identical viewer CSS, unchanged original desktop source and unchanged production web bundle SHA-256. `release-verification.json` verifies that the packaged native files match the tested staged code and that the packaged HTML references the final viewer bundle. No production publication or Windows 10+ rebuild was performed.

Background: [Electron's Windows 7/8 support boundary](https://www.electronjs.org/blog/windows-7-to-8-1-deprecation-notice) and [Chromium's SwiftShader configuration](https://chromium.googlesource.com/chromium/src/+/1330866/docs/gpu/swiftshader.md).
