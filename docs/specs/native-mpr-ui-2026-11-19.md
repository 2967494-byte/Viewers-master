# Native calculated MPR in the common desktop UI

Status: isolated experimental milestone, not an installer or production rollout.
The Windows 10+ project and existing released viewer artifacts are unchanged.

## Connected

The same OHIF desktop viewport component/service, toolbar and original Dental
Crosshairs now display calculated planes in the three MPR panes. Selection is
explicit, loopback-only `desktopPreparedVolume: { enabled: true, backend:
'planes' }`. All other configurations retain the existing loading path.

- `shared/volume/planeNavigation.cjs` creates physically oriented initial and
  oblique requests from DICOM LPS geometry. Output sampling uses full source
  spacing; it never reduces the stored volume to fit a graphics budget.
- `shared/volume/latestPlaneQueue.cjs` permits one active native calculation,
  with at most one pending replacement for each of three viewports. Obsolete
  results do not replace newer pixels. Closing aborts transport and the worker.
- `desktopNativePlanes.ts` validates selected series/SOP association, owns local
  plane images, maps camera movement to requests and restores pan/zoom/VOI after
  image replacement. Pure pan/zoom does not resample. Native capabilities expose
  source navigation bounds and actual CPU slab calculations to the existing
  Crosshairs tool; no dummy full volume is created.
- The original right scrollbar and zoom buttons are reused. Image filters and
  crosshair grip controls are installed on the calculated images. Readiness
  waits for an actual image-rendered event, rather than only caching pixels.
- The loopback transport accepts bounded JSON plane requests and explicit worker
  close, with the same exact Host/Origin and series/source identity checks.

This is native CPU **calculation**, with existing Cornerstone 2D image display.
It does not establish a fully software Canvas path on computers without usable
graphics. There is no full 3D texture in this mode.

## Problems found and corrected

The existing rendering telemetry called `cache.getVolume(undefined)` for a
stack-backed MPR pane, interrupting the render batch. It now skips volume-only
diagnostics when no volume exists and does not invent full-volume readiness.

Crosshairs also expects slab APIs and source navigation bounds. Those are now
implemented explicitly for native planes. Clipping a drag against a one-slice
calculated image would incorrectly restrict motion through the source volume.

Suppressed initial/replacement camera events prevent temporary StackViewport
camera resets from moving the shared crosshair. After replacement the tool's
annotation camera metadata is refreshed without changing its physical point.

## Validation

Synthetic full-resolution 800 x 800 x 750 prepared source. Actual desktop route
and original tools tested on staged Electron 22.3.27 and 43.4.0:

- Three nonempty images, physical world/canvas roundtrips, no cached 3D volume,
  no scalar-range requests and only one original DICOM thumbnail.
- Real Crosshairs tool movement followed by newly calculated image planes at
  the same patient point (plane offset error below 0.01 mm).
- Thirty rapid wheel events discard intermediate work; the original right
  scrollbar selects source layer 450 (displayed as 451/750).
- Slab thickness/MIP/reset, preserved window/level, pan/zoom without another
  plane request, original plus button and oblique pixel/camera alignment.
- Closing releases calculated image pixels and exits the native worker.
  Both final reports confirm closing during an actual heavy calculation,
  rather than only after the process becomes idle.
- No captured unhandled window errors in successful runs.

Focused tests cover rotated/anisotropic/oblique geometry, physical far-edge
comparison, bounded queue supersession/close, loopback request validation,
source navigation bounds and telemetry compatibility. Existing GPU-route
panorama/nine-section/expanded-section integration also passed after this work.

Reports/screenshots: `tmp/windows-shared-volume-ui/native-ui-{22.3.27,43.4.0}.*`.
The `initialReadyMs` phase includes startup and source checksum, but excludes
preparing/decompressing the existing cache. `totalMs` includes scripted tool
interactions and close; it is not an opening-time benchmark.

Final minified development-PC warm-cache runs reached usable MPR at 4.339 s
(Electron 22) and 3.807 s (Electron 43), including the existing source checksum.
These are MPR-only readiness values, not full panorama/3D readiness or laptop
predictions. Preparation/decompression was already complete.

These runs used approximately 524/608 MiB peak summed
Electron process working sets, with the separate native worker peaking near
922 MiB. These are separate host-RAM measurements, not VRAM or unique system RAM;
their separate maxima are not a simultaneous total. They do not predict the
Celeron/4 GB laptop's timing. Some early integration runs omitted minification
for faster debugging; use final report/build identity for any comparison.

## Before a doctor-facing build

The follow-up milestone connects native curved panorama and sections in the
existing manual arch editor; see `native-dental-raster-2026-11-19.md`. The normal
fourth-pane panorama, automatic arch detection, skull 3D, implants and complete
measurement persistence are still required. Calculated image IDs currently change per replacement;
annotation visibility/persistence when revisiting a plane must be implemented
and validated before enabling this workflow for clinical use.

The development server resolves a fixed synthetic cache via development-machine
paths. Integrate actual study selection, preparation/readiness, source version
changes, cache deletion and session replacement into the common desktop study
lifecycle. One selected regular series is supported; output/slab work limits
produce an explicit error rather than silently reducing image detail.

Then package an isolated test build for the actual Windows 8.1 / N2830 / 4 GB
laptop, compare cold/warm openings, responsiveness and repeated close/reopen.
Do not ship or change automatic backend selection based on these PC-only tests.

## Continuous MPR interaction

MPR now uses a progressive per-viewport pump in front of the shared native
queue. It publishes completed full-resolution planes during continuous input,
then calculates the newest pending target. Only one target is retained behind
each active calculation; image replacement is serialized, and closing/unbinding
prevents late publication. The last frame matches the final camera plane.
Dental raster jobs retain their existing strict latest-result semantics.

This fixes starvation caused by discarding every completed MPR frame whenever
the mouse had already supplied a newer target. The desired camera, zoom and VOI
are retained while intermediate images catch up; this does not promise a fixed
frame rate or reduce output resolution. During motion an intermediate slice
can lag the current target; the exact terminal position is validated separately.

The native UI test now moves two planes continuously for 1.2 seconds, requires
multiple image replacements before input stops, and verifies final physical
plane offsets below 0.01 mm. Existing close, slab, pan/zoom, crosshair and dental
checks remain in that same run. Actual old-laptop responsiveness still needs
verification on that laptop.

Plane replacement also normalizes its display-property snapshot: a null,
missing or invalid VOI range falls back to the current plane image's initial
window. Valid user ranges are copied unchanged. This avoids passing null into
StackViewport.setVOIGPU, which dereferences `lower`. Unit tests cover the
fallback and preservation; both the synthetic UI test and real-study smoke
inject a transient null range into synchronized plane replacements.

## Thick MPR slabs

The renderer now splits large MPR output into row tiles of at most 8 million
samples per native request. Each output pixel still uses the complete slab at
the same spatial/depth step and the same mean/MIP/MinIP projection. No layers
are skipped, no image downsampling is introduced and no partial tile is
presented as a completed slice. The existing 512 depth-sample limit remains;
the worker's per-request 64-million-sample validation is unchanged.

Tiles use the shared queue, allowing other viewports to run between requests.
Only one output plane plus one tile is assembled for a viewport. Session
closure stops between tiles and still terminates an active native calculation.
The current image stays visible during work, with progress. A failed update
shows an explicit "previous slice" warning rather than covering a valid image;
initial study failures still use a blocking error.

Native tests compare tiled mean/max/min against untiled planes, including
rotated anisotropic geometry and cancellation. A 600 × 600 × 200 MIP (72 million
samples, previously rejected) passes independent scalar-file sample comparisons
in 10 requests. On this development PC that run took 2,675 ms; this is not an
old-laptop timing. Original desktop UI checks in Electron 22/43 also verify a
30-mm slab, retained visible pixels while pending, an injected request failure,
non-covering warning and recovery on the following scroll.


Update: the native automatic arch search, regular fourth-pane panorama,
synchronized MPR navigation and automatic editor are now connected and tested
on a real series. See `native-automatic-panorama-2026-11-19.md` for current scope and validation;
earlier remaining-scope lists above describe the preceding milestone.
