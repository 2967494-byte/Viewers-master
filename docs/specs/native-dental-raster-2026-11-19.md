# Native dental raster calculation — local prototype, 19 November 2026

This milestone implements panorama and cross-section calculation from the same
read-only scalar mapping used by native MPR. The existing manual dental editor
is now connected, including axial source scrolling, nine sections, expanded
live section and tilt. Automatic arch detection and the skull 3D pane remain
unsupported in this prototype. Production and installed Windows
10+ application files are unchanged.

## Implementation

- Native worker operation 3 accepts per-column origin, vertical pixel vector
  and slab sample vector in voxel coordinates. The Node transport converts
  patient LPS coordinates using the validated shared manifest.
- The worker reuses the MPR sampler, including per-frame slope/intercept before
  interpolation. CPR excludes out-of-volume samples from mean/MIP; completely
  unsampled pixels remain NaN. This matches the existing dental reconstruction,
  rather than adding an artificial background into partly covered slabs.
- `nativeDentalRaster.ts` uses the existing `curveFrame`, `sectionFrame` and
  `trimEmptyRasterRows`. Panorama/section grids match the established editor
  (including its existing raster limits), with no additional downsampling.
- A job contains at most 32 columns and one million samples. The next job is
  submitted only after the previous one completes, allowing queued MPR updates
  to run between batches. A cancelled reconstruction submits no further jobs.
  Closing the session terminates the native process even during calculation.
- `getDesktopNativeDentalRaster()` provides the async capability used by the
  existing editor. MPR and dental calls share one latest-per-key queue and
  worker: three MPR keys plus panorama and section keys. Superseded results are
  discarded; the renderer receives only Float32 result rasters.
- The existing `ManualPanorama` receives the native capability as an optional
  prop, leaving its regular GPU sampler and UI intact. Source-layer navigation
  uses explicit source-layer capabilities instead of pretending the one-image
  stack contains the complete volume. Panorama snapshots remain associated with
  the validated manifest object. Expanded sections retain their previous real
  raster until a current replacement completes; stale async results cannot
  overwrite a newer section, including after unmount.
- The loopback-only `curved-raster` endpoint uses the same Host, Origin, source
  identity and series checks as MPR. Its JSON body is bounded to 1 MiB; native
  dimensions and sample counts are validated independently before dispatch.

No native full-volume texture, second scalar array or unfolded 3D volume is
allocated by these operations. A mapped file's resident working set can still
grow with the pages touched; this is not a promise of fixed low RAM use.

## Validation

`.scripts/test-native-dental-raster.cjs` compares **every output pixel** with the
current JavaScript reconstruction on a signed synthetic volume with anisotropic
spacing, a rotated patient transform and differing per-frame slope/intercept.
It covers mean/MIP, axial/oblique up vectors, section tilt -30/0/+30 degrees,
partial slab coverage, empty rows, NaN masks and physical raster extents.

All 16 raster comparisons were identical after Float32 conversion. Tests also
check invalid requests, bounded batches, cancellation between batches, worker
termination during a calculation and unchanged scalar-file checksum. Report:
`tmp/native-dental-raster-test.json`.

MPR service/navigation and local-route regressions pass, including the new
bounded curved-raster endpoint and binary NaN preservation. Development UI
builds are isolated under `tmp/windows-shared-volume-ui`; actual MPR regression
reports identify each tested Electron runtime. Both Electron 22.3.27 and 43.4.0
display the original manual editor with panorama, nine sections and expanded
tilted section on the 800 x 800 x 750 prepared synthetic volume. These runs use
zero scalar-range downloads and zero full-volume cache entries; the native
worker supplies 52 small curved-raster batches as well as MPR images. They
include close during a calculation and no captured browser errors. Reports and
screenshots: `tmp/windows-shared-volume-ui/native-ui-*` and `native-dental-ui-*`.
The integration build omits minification for development; this is not an
installer or Celeron/4 GB performance result. The two new async ownership tests
and 56 existing reconstruction/editor/live-frame unit tests pass. The regular
GPU route also passes the actual 750-frame UI regression (panorama, nine
sections, expansion, complete loading progress and close).

## Next integration work

Connect the shared snapshot to the normal fourth-pane panorama and validate
its navigation with all MPR crosshairs. Automatic anatomical arch detection needs
a bounded native sampling strategy and anatomical fixtures; the synthetic
phantom cannot validate it. Skull 3D, measurement persistence, study/cache
lifecycle and actual old-laptop testing remain required before an installer or
rollout. This milestone does not claim those workflows are complete.

## Study transition correction

The interactive synthetic preview previously rejected a different series with
"close the previous study". It now aborts pending opening, detaches listeners,
removes its crosshair annotations and plane resources, and awaits native worker
shutdown before opening another prepared series. A generation check prevents a
late manifest/error/close completion from overwriting the newer session.
Unprepared sources show an explicit synthetic-only message and opaque error
panels; the previous snapshot/editor closes rather than remaining visible under
the newly selected source. This does not prepare or enable real DICOM studies.

Crosshairs hover tolerates missing/empty annotations during initial loading and
teardown. Tests cover serialized replacement, concurrent opening, rejected-source
cleanup, reopen, cancellation and late manifest races in
`.scripts/test-native-plane-lifecycle.cjs`; the actual UI regression covers hover
after teardown and four error panels for an unprepared source. The Crosshairs and
manual-editor unit suites pass (44 tests).

## Native crosshair click correction

Cornerstone's native `_jump` compared GPU volume actor IDs, which are absent on
calculated-plane stack viewports. The dental tool now compares explicit prepared
source identities for these viewports, valid only while bound to the current
live session. Ordinary GPU viewports retain the original actor-ID comparison;
unrelated stacks, mismatched sources and closed native sources are rejected.
No fake `getAllVolumeIds` method or hidden GPU volume is introduced.

The native UI probe now dispatches standard DOM mouse-down/up events through
Cornerstone's real listeners, rather than calling `setToolCenter` directly. It
checks that the resulting crosshair and all image planes pass through the
clicked patient coordinate. The tool unit suite covers native `_jump`, source
mismatch and unchanged GPU scene comparison (18 tests).


Update: the native automatic arch search, regular fourth-pane panorama,
synchronized MPR navigation and automatic editor are now connected and tested
on a real series. See `native-automatic-panorama-2026-11-19.md` for current scope and validation;
earlier remaining-scope lists above describe the preceding milestone.
