# Native plane measurements — 19 November 2026

The isolated native-plane viewer now binds dental measurements to the validated
source identity and patient LPS coordinates, rather than a GPU volume or a
temporary calculated image ID. The existing GPU path retains its volume binding.

Planar rulers and the native planar angle retain their original geometry when
scrolling and zooming. Parallel displaced slices show the existing dashed
off-slice indication; unrelated oblique planes hide planar annotations, which
reappear on return. Spatial rulers accept points from different MPR panes.

The native planar angle uses DentalAngle2D in the MPR tool group. GPU viewports
continue to use their existing Angle tool. Measurements remain in memory during
the current study; project/disk persistence is not implemented by this change.

Input is rejected while a source plane is pending. A capture-phase snapshot also
checks the image, camera and element rectangle before the delayed Cornerstone
mouse callback accepts a point, preventing a click on one displayed frame from
being applied to a later frame or transform.

Closing the source removes only its native annotations, including unfinished
drafts and active edit listeners. Other source identities and GPU annotations
are preserved.

## Verification

- Fourteen unit checks cover native/GPU routing, source isolation, readiness,
  geometry, scroll/zoom return and completed/draft cleanup.
- The native session lifecycle harness passes.
- Actual UI harness `.scripts/test-native-measurements.cjs` passes on Electron
  22.3.27 and 43.4.0: 2D ruler, 90-degree planar angle, cross-pane spatial ruler,
  scrolling/return, pan/zoom, oblique/return, pending/changed-transform click
  rejection, and cleanup on source close. No renderer errors were recorded.
- Distances agree with the actual picked patient coordinates within 1e-6 mm.
  Synthetic mouse locations are quantized to screen pixels by the browser;
  this is accounted for separately from the distance calculation.

These are engineering checks on the development computer, not clinical
validation or a performance measurement on the old 4 GB laptop. The production
distribution and installed Windows 10+ application are not replaced.
