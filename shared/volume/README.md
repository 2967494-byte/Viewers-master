# Shared prepared-volume prototype

One data contract, two rendering adapters. Local experimental modules, not yet
registered in the doctor's cabinet or the production viewer. No external viewer
implementation was copied. Both adapters use the existing Cornerstone build.

## Files

- `manifest.cjs`: environment-neutral v1 validation, pixel encoding, geometry and render scalar choice.
- `nodeCache.cjs`: one-frame-at-a-time preparation from **already uncompressed** DICOM, canonical stored pixels, checked geometry, checksum, atomic generation publication and bounded reads. The present import uses the existing decoded cache; it does not yet replace JPEG2000 preparation with a single pass.
- `cornerstoneAdapter.cjs`: reads at most 4 MiB at a time, applies per-frame rescale into one final GPU input buffer, then creates Cornerstone subarray-backed local images/volume. No whole-file Blob or retained full raw buffer in the renderer. Full GPU texture costs remain.
- `nativePlaneService.cjs`, `native/planeWorker.cpp`: independent x64 Windows process, read-only file mapping, patient-coordinate plane requests, nearest/linear sampling and mean/max/min slabs, small Float32 outputs. No Electron native-addon ABI dependency. Close terminates in-flight work and releases the mapping.
- `cornerstonePlaneAdapter.cjs`: turns calculated planes into normal Cornerstone images with CT/physical geometry metadata. It does not create a full volume texture. The desktop controller still needs to bind navigation and tools to this API.
- `localServer.cjs`: loopback-only manifest/range transport with exact Host/Origin checks, series/source identity validation and bounded reads. The desktop owner selects the cache; callers cannot supply filesystem paths.
- `planeNavigation.cjs`, `latestPlaneQueue.cjs`: physical plane geometry and one-active/latest-per-viewport scheduling for the native desktop controller.

An opt-in GPU bridge is connected to the actual CornerstoneCacheService in the
normal desktop UI. It requires loopback plus the local server's explicit
`desktopPreparedVolume.enabled` configuration. Without that flag the original
loader runs unchanged. The isolated development server serves only the synthetic
fixture; this is not yet a packaged study-lifecycle integration.

No production defaults or automatic hardware selection have changed. Shared
source is tested in Electron 22.3.27 and 43.4.0, not on Windows 8.1 hardware yet.
The native executable targets subsystem 6.01 with static CRT; target selection
alone does not prove old-OS/CPU compatibility.

## Contract v1

`current.json` points to a complete immutable `volume-*` generation containing
`manifest.json` and `scalars.raw`. The manifest binds data to a caller-provided
SHA-256 source identity and contains a checksum, byte count/type, dimensions,
LPS origin/direction/spacing, frame offsets, SOP identifiers, per-frame rescale
and stored min/max. No patient name is needed.

Layout is X-fastest, then Y, then Z; little-endian canonical logical stored
values, not windowed display pixels. Signed BitsStored/HighBit is normalized
without changing its logical value. Layers are sorted by patient position.
Irregular, tilted, inconsistent, color, multiframe, compressed or unsupported
encoding inputs fail explicitly in this initial importer. Do not silently
substitute geometry or reduce resolution.

The GPU adapter applies rescale once. Integral scaled values fitting int16 use
Int16Array; otherwise Float32Array preserves the normal rendering precision
without integer truncation. Original stored values remain exact in the cache.
Source volume integrity/identity is checked before serving ranges/planes. The
browser prototype trusts that local native check; it does not implement another
full-file hash pass in the renderer.

Cancellation/failure never publishes the incomplete generation. A valid old
pointer stays usable. Old complete generations are retained while readers may
use them; integration must implement reader-aware cleanup and place the cache
inside the study directory so deleting a study removes all derived data. A
caller reopens an existing valid cache rather than preparing it again. There is
no automatic study lifecycle integration yet.

Memory mapping still consumes resident RAM and can touch almost the entire
file for sagittal/oblique access. It is not a zero-memory or zero-disk-I/O mode.
The native service intentionally admits only one calculation at a time and has
a 30-second response deadline; obsolete-request scheduling belongs to the
controller. It currently supports regular planar/slab requests, not curved
panoramas or volume ray casting.

## Validation commands

From repository root:

```powershell
node .scripts/test-shared-scalar-volume.cjs
powershell -NoProfile -ExecutionPolicy Bypass -File .scripts/build-shared-plane-worker.ps1
node .scripts/prepare-shared-scalar-fixture.cjs --large
node .scripts/test-native-plane-service.cjs
node .scripts/test-shared-volume-routes.cjs
node .scripts/test-desktop-prepared-bridge.cjs
```

The fixture preparation command uses the existing isolated synthetic prepared
study under `tmp`; it never reads installed doctor's studies. The Electron probe
is `.scripts/test-shared-volume-electron.cjs`; run it through either staged
Electron with `ORBITAL_VOLUME_CACHE` pointing to the fixture root. Set
`ORBITAL_VOLUME_BACKEND=planes` for native planes or omit it for full GPU volume.
Separate profiles/reports are written under the fixture root. These are
development probes, not end-user installation instructions.

`.scripts/build-shared-viewer.cjs` builds the original desktop UI into
`tmp/windows-shared-volume-ui/viewer-dist`, without replacing `platform/app/dist`.
`.scripts/prepare-shared-ui-stage.cjs` stages a synthetic-only local server.
Run `.scripts/test-shared-volume-desktop-ui.cjs` through either staged Electron
to test the real route, progress, tool geometry, manual CPR/sections and unload.
Reports/screenshots are under `tmp/windows-shared-volume-ui`. This stage contains
development-machine absolute paths and is not an installer.

## Integration still required

The format/native process are shared across both Windows generations. The GPU
bridge has also been exercised in the original four-window OHIF route on both
Electron generations: physical crosshair movement, source SOP mapping, manual
panorama reconstruction, nine sections and expansion of a section. One DICOM
thumbnail is still requested; the 750-frame volume is read through bounded scalar
ranges. The synthetic phantom has no jaw, so automatic anatomical arch detection
is not validated by this test.

The native-plane path is now connected to the original three desktop MPR panes
behind explicit `backend: 'planes'` loopback configuration. Real crosshairs,
wheel/right scrollbar, pan/zoom/VOI preservation, slab calculations, oblique
planes and close have integration tests on both runtimes. See
`docs/specs/native-mpr-ui-2026-11-19.md` for evidence and remaining gaps.
Must still implement/validate full clinical measurement persistence, automatic
arch detection, normal fourth-pane panorama navigation, implants and skull 3D.
Native MPR tool tests do not establish that these remaining workflows are ready.

Native panorama/cross-section **calculation** now has a bounded column-raster
operation and an async editor capability. The existing manual dental editor is
connected (panorama, nine sections, live expanded section/tilt and axial source
scrolling). Pixel comparisons and UI checks pass on both runtimes. Automatic
arch detection, regular fourth-pane panorama and skull 3D remain pending. See
`docs/specs/native-dental-raster-2026-11-19.md` for scope and validation.

Before rollout: real old-laptop cold/warm tests; source identity/version and
cache deletion integration; all diagnostic close reasons;
single-pass compressed import if justified; old OS native binary compatibility;
full clinical geometry/pixel checks. Automatic fallback and installers remain
unchanged until those steps pass.

An isolated real-study launcher now imports a selected uncompressed DICOM folder
in a worker and opens it in the native MPR path on both runtimes. See
`docs/specs/native-real-study-2026-11-19.md` for workflow, measurements and remaining
clinical/download integration. This does not enable arbitrary browser uploads
or change the production fallback.


Update: the native automatic arch search, regular fourth-pane panorama,
synchronized MPR navigation and automatic editor are now connected and tested
on a real series. See `../../docs/specs/native-automatic-panorama-2026-11-19.md` for current scope and validation;
earlier remaining-scope lists above describe the preceding milestone.

Update, 20 November: current-study native rulers/angles and cleanup are covered
in `../../docs/specs/native-measurements-2026-11-19.md`. Native frame presentation
now retains the completed plane's camera while the next reslice is pending.
The paired GPU/native benchmark shows a memory advantage but substantially
slower simultaneous oblique interaction in the current CPU prototype. Keep the
existing GPU viewer as the default on capable hardware; see
`../../docs/specs/native-vs-gpu-benchmark-2026-11-20.md` for measured scope and limits.
