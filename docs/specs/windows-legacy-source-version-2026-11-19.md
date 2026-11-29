# Windows 7–8: compressed study identity and desktop layout

Scope: an isolated Windows 7–8 installer, version 0.1.1 / Electron 22.3.27. Windows 10+ source, installer and production web viewer remain unchanged. No production publication performed.

The screenshot's “Сжатая серия относится к предыдущей версии исследования” is reproducible: `openEmbeddedViewer` resolves the correct study access but omits `sourceVersion` from the CPU viewer bridge. The bundled viewer substitutes `src-stage2-v1`, its sample-study default, and correctly rejects the real representation index as a different version. The fix supplies both `s3Prefix` and the actual validated `sourceVersion` returned by local bundle access or the download grant. Version checking remains enabled; missing identity stops with an explicit error.

The CPU viewer starts in a mobile layout. The legacy bootstrap selects its existing `grid2x2` layout. Mobile primary-plane CSS previously overrode this layout; legacy-only CSS now excludes `mode-grid2x2` from those rules. The legacy updater always uses the win7 feed, including when this installer is tested on a newer OS.

Reproducible preparation: `node .scripts/prepare-win7-desktop.cjs [desktop-project-path]`. This copies source into `tmp/windows-legacy-20261119/app`, applies explicit checked patches and records hashes of original files. It never edits the original desktop project. The original project is not Git-controlled; reviewed preparation and bootstrap source are retained in this repository. Build in the staged app using its `npm.cmd run build`, then electron-builder with `--win --x64 --config electron-builder.win7.json --publish never`. The preparation refuses to overwrite an existing staging directory.

Validation: `.scripts/test-win7-bootstrap.cjs` runs under Electron 22.3.27 with isolated user data, a hidden window and local HTTP fixtures. It reproduces the original mismatch, checks the fixed handoff reaches the correct manifest, validates missing and numeric versions, checks actual 2×2 panel geometry, and decodes all 36 slices of a synthetic compressed study. Each of four Canvas buffers is checked for grayscale image content. Evidence, logs and installer are in `tmp/windows-legacy-20261119/`. The fixture comes from the earlier local mobile integration work and is not a patient study. Native Windows 7 hardware and the reported real patient study still require a user-side retest.

The supplied browser diagnostic is a separate path: `allocation-error` code 10001 and zero texture allocation mean the web viewer's dimension/detail policy refused the requested texture before allocating it. This is not evidence of a GPU context crash or a server download failure. The present fix does not alter that web policy or image quality.

Installer: `ORBITAL 3D (Win 7-8) Setup 0.1.1.exe`, 101,816,983 bytes. SHA-256: `6a834c20ef8e40b1dc562c8410b22d5d399175467d7c7a0d6c478bd90d314531`.
