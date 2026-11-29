# Shared Windows volume backend: implemented experimental foundation

Status: isolated local prototype. Not installed in the doctor's cabinet, not a replacement release, no production deployment. Existing Windows 10+ source and production viewer bundle hashes are unchanged.

Later milestone: native calculated MPR is now connected to the original three
desktop panes and tools. See [native MPR integration](native-mpr-ui-2026-11-19.md)
for current evidence and remaining product work; the earlier adapter-only
measurements below remain historical, with different benchmark boundaries.

## Implemented

Reusable code in `shared/volume`:

1. Versioned scalar-file/geometry manifest shared by both rendering paths.
2. Bounded, frame-at-a-time import of prepared uncompressed DICOM with physical layer sorting, canonical signed stored values, per-frame rescale, source identity, raw-data checksum and atomic generation publication.
3. GPU adapter fills one final render buffer in bounded ranges, then uses Cornerstone local images backed by subarray views of that buffer. Real 3D-texture activation follows filling.
4. Independent native x64 worker maps the same scalar file read-only and calculates requested planes/slabs. It supports nearest/trilinear interpolation and mean/min/max projections. An explicit close terminates work and releases its mapping.
5. Separate shared Cornerstone plane adapter displays those results as normal images with physical CT metadata. It uses existing Cornerstone rendering, not a new mobile UI or third-party viewer product.
6. Opt-in prepared-volume bridge in the real CornerstoneCacheService. It checks the selected series and source SOPs, reads bounded local ranges, preserves source VOI/physical positions, reuses the scalar array through both volume/VTK managers and disposes the cached volume on window unload. No flag means the existing loader is used.
7. Reusable loopback-only manifest/range routes with exact Host/Origin checks and no caller-controlled paths. The experimental desktop server resolves only a fixed synthetic fixture; study lifecycle integration remains separate.

The native process has no Electron addon ABI. Exactly the same source/data/native executable was exercised with Electron 22.3.27 and 43.4.0. These are development-machine tests, not proof of Windows 8.1 execution.

## Validation completed

- Synthetic signed 12-bit values in 16-bit storage, negative values, reversed file order, rotated patient axes and anisotropic spacing survive preparation.
- Fractional rescale uses floating rendering storage instead of truncating to integer; source stored values remain exact in the cache.
- Original DICOM inputs remain unchanged.
- Stale identity, invalid geometry/duplicate instances and corrupted scalar data are rejected.
- Cancellation leaves an earlier valid cache pointer unchanged.
- Actual GPU rendering of 800x800x750: all three planes nonempty, frame origins preserved, slice arrays share one buffer, cancellation before publication works, pixel cache returns to zero. Final large GPU run records no window errors.
- Native coordinate/voxel tests cover orthogonal planes, fractional interpolation, MIP slab, outside background; cancellation during a large in-flight slab terminates the worker.
- Native results for the 800x800x750 fixture match independently read scalar-file samples. Both Electron versions display three nonempty native planes without a cached 3D volume; pixel cache returns to zero.
- Early native display probe failed because local images lacked generalSeriesModule modality metadata. The shared plane adapter supplies it. Retested successfully on both runtimes.
- GPU probe windows are intentionally outside OHIF's ToolGroup/controller registry. Their CAMERA_RESET events are isolated from the application's resetCrosshairs handler; otherwise the standalone application's global handler throws for an unregistered viewport. Therefore this is engine/adapter validation, not completed OHIF tool integration.
- A very thin 800x800x3 GPU display probe intermittently produced an empty plane in the standalone harness. It is unresolved and is an integration test requirement, not evidence that all regular stacks display correctly. Full 750-frame runs passed.
- Added valid VOI metadata to prepared images and made the standalone probe await extension initialization. Small-series runs still include an intermittent blank result on Electron 22; this is not considered fixed.
- Actual OHIF route, original four windows/ToolGroups and toolbar: the full-resolution 750-frame prepared volume opened on Electron 22 and 43. Tests moved the real crosshair tool, checked world/canvas roundtrips and source SOP correspondence, reconstructed a manually drawn synthetic panorama plus nine sections, and expanded a section in its own panel. Screenshots were inspected. The test does not bypass the real ToolGroup reset handler.
- The stress phantom contains no anatomical jaw. Auto-detection rejects it with the expected manual-arch prompt; the test draws a known curve. This does not validate automatic arch detection on clinical data.
- Each actual-UI run used 229 bounded scalar requests and one original DICOM thumbnail. It did not stream/decode all 750 DICOM images again. The native-plane backend is still a separate engine/adapter probe and has not passed this whole UI workflow.
- The first full-UI screenshot exposed stale 0% progress: display sets expect original frame IDs, while prepared frames have local cache IDs. Progress now maps validated prepared frame references to actual cached pixels, with a completion event from the bridge. Derived labelmaps cannot complete source-study progress. Six focused progress tests pass.
- Final full-UI reports for both runtimes confirm 750/750 progress, completed manual reconstruction (not a transient busy canvas), section expansion and zero cached volumes after the unload handler. VTK and volume-level full-scalar access return the identical buffer. This is cache-ownership validation, not a measurement of complete OS memory release on the laptop.
- Bridge tests cover disabled/remote configuration, absent cache, mismatched source series/SOPs, concurrent-load deduplication, physical SOP order, completion and close/reopen. Route tests cover host/origin isolation, methods, identities and bounds. Machine reports now record running/failure states so an older success cannot mask a later failed probe.

## Measurements and their limits

Fixture: synthetic full-resolution 800x800x750, 960,000,000 stored bytes. Preparation from the existing decoded DICOM cache took 20.328 s on the development machine. This is a separate, one-time operation and currently adds a pass after the earlier JPEG2000 preparation.

Representative final Electron 22 measurements:

| Quantity | Shared GPU path | Native calculated planes |
|---|---:|---:|
| Final GPU input fill/create | 13.405 s | Not performed |
| Fetch three planes through display, including deliberate 600 ms settle delay | Not the same benchmark stage | 1.531 s |
| Whole isolated probe, including source checksum, viewer startup and rendering | 23.045 s | 7.083 s |
| Sampled peak sum of Electron-process working sets | 3315.5 MiB | 421.5 MiB |
| Sampled graphics helper working set peak (host RAM) | 2119.4 MiB | 122.1 MiB |
| Native plane-worker peak working set, separate process | None | 920.9 MiB |
| Pixel data cached in renderer for displayed planes | Full volume 915.5 MiB, plus graphics allocations | 7.02 MiB |

Electron 43 native display probe: 1.522 s through display including settle delay; sampled Electron process peak 471.7 MiB; native-worker peak 920.9 MiB. GPU path was also exercised on Electron 43; see machine-readable reports for final rerun.

Standalone native calculations after mapping took approximately 57 ms axial, 52 ms coronal and 563 ms sagittal in the latest helper test. The sagittal path touches widely spaced mapped pages and is markedly slower. These are warm-cache development-PC values; no cold-disk or old-laptop guarantee follows.

Reports are in `tmp/shared-volume-large/{gpu,planes}-test-{22.3.27,43.4.0}.json` and `native-plane-test.json`. Native timing excludes the earlier checksum pass. Full Electron probe total includes it; the OS cache was warm. Phase timings differ, so they must not be advertised as equivalent whole-product opening times or an 8x speedup.

Working-set sums are process resident-memory estimates, may include shared pages, and are not unique physical RAM or VRAM. The plane worker's peak is separate from Electron's peak. Adding their separate maxima gives a rough upper-bound-style comparison (~1.31 GiB in the legacy plane probe), not a sampled simultaneous system-memory maximum. Mapping can touch most of the source volume; this is not a zero-RAM backend.

## Meaning for architecture

The common prepared format works with both adapters. Avoiding Blob/full-file copies alone does not remove the cost of a large GPU texture. The native-plane experiment provides a concrete lower-memory route for MPR while retaining Cornerstone image display and a shared codebase. It does not yet implement the doctor's complete workflow.

## Remaining product work

- Integrate source identity, readiness, one-pass compressed preparation where possible, cache reuse and deletion into the common desktop study lifecycle. Current builder consumes already prepared DICOM; older complete generations await reader-aware cleanup.
- Native MPR is connected to the existing OHIF viewport IDs/ToolGroups with crosshair, pan/zoom/VOI, scrollbar, slab, oblique-plane and close checks. Latest-per-viewport scheduling is implemented. Complete measurement persistence and clinical validation remain; see the later milestone linked above.
- Integrate curved panorama, arch editing, cross-sections, implants and optional skull 3D with the native-plane path. Those functions are not automatically supplied by three planar requests. Existing GPU panorama/editor/section UI has passed the synthetic integration test above.
- Test real studies including irregular geometry rejection, thin volumes, varying rescale, image position conventions and clinical tool correctness.
- Test native executable and both paths on the actual old laptop, cold/warm disk, responsiveness and repeated close/reopen. Do not ship or change automatic selection based solely on development-machine results.

No new user installer was produced: the unfinished controller/tool integration must not be presented as a complete viewer release.

## Old-laptop acceptance run

Required target remains the actual Celeron N2830 / 4 GB / Windows 8.1 laptop;
running Electron 22 on the development PC does not replace this test.

After native UI integration, produce a separate experimental build/profile and
use the same locally downloaded 750-frame study as the baseline. Record click
to first usable slices, click to all required views ready, cache preparation
separately, source versus displayed resolution, peak process working sets,
native calculation timing and UI responsiveness. Compare first prepared open
and repeat open; preparation time must not disappear from the report.

Close during opening and after readiness, then reopen at least three times.
Verify child-process exit, stopped pending calculations and memory returning
near the idle baseline. Confirm pan/zoom, window/level, crosshairs, measurements,
arch editing and section navigation preserve patient geometry. A successful
single opening is not sufficient evidence of stable memory cleanup or an 8x
speed improvement. Do not change installed Windows 10+ or production defaults
as part of this laptop experiment.
