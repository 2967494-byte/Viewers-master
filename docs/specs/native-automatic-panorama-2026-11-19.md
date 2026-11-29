# Native automatic panorama — 19 November 2026

The isolated plane-backend prototype now uses the existing fourth-pane
AutomaticPanoramaPane, shared PanoramaSession and manual arch editor. No
production distribution or installed Windows build is replaced.

## Calculation

Automatic arch detection retains the existing algorithm. An optional async
plane source replaces only its sampling stage: at most 40 patient-LPS planes,
each at most 160 × 160 pixels, with the same max projection over z−2, z, z+2 mm.
The native mapper samples the original scalar cache with per-frame rescale and
trilinear interpolation. Only these bounded search planes enter JavaScript;
no second decoded volume, raw scalar-range download or full 3D texture is used.
The search does not return an invented template when support is insufficient.

The native dental raster then reconstructs the panorama from original voxels,
using the established CPR output grid, thickness/projection and empty-row
trimming. Default height is 140 mm and slab thickness 20 mm. Existing GPU
sampling, reconstruction and display paths remain available.

## Interface and ownership

Native sessions are keyed by the validated manifest object, shared with the
editor and cancelled on pane/source replacement. The existing automatic editor
can open the computed arch and raster without another arch search. Manual
edits publish back into this same session.

Navigation compares explicit native source identities and frame-of-reference
UIDs. Panorama selection uses the full manifest's navigation bounds, then moves
the real Crosshairs tool. MPR camera changes update panorama markers without
recalculating its raster. The native pane offers the arch editor but does not
offer a skull toggle before skull rendering is implemented. Native editor
labels likewise do not claim a live skull in an empty pane.

## Validation

- Existing search/session/editor/pane suites: 65 passing tests; a separate async
  search test verifies the same detected arch for synchronous and async planes.
- Native raster regression: 16 panoramas/sections compare all pixels against
  the original reconstruction, including rotated geometry and signed rescale.
- Actual real-study UI smoke passes on Electron 22.3.27 and 43.4.0: painted
  494 × 276 panorama, panorama pointer selection moves the three MPR planes
  with final patient-plane offsets below 0.01 mm; axial scrolling moves the
  panorama marker without another CPR request; the automatic editor opens.
  Reports omit patient names and paths. Neither run downloads raw scalar ranges
  or caches a full-volume object.
- Previous native UI smoke still passes: continuous MPR movement, thick slab,
  failed-update recovery, native manual drawing/sections/tilt and shutdown.

Results are on the development PC. Actual old-laptop timings, broader clinical
arch quality, measurement persistence, implants and skull 3D remain to validate
or implement before release.
