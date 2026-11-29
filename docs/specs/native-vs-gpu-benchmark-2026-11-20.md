# Local GPU/native-plane comparison — 20 November 2026

The CPU plane prototype is not a universal replacement for the existing GPU
viewer on Windows 10+. On capable graphics hardware the GPU path remains the
preferred interaction path. The native mapper is a candidate for constrained
hardware, where avoiding a full 3D GPU texture can permit a study to open.

## Setup and scope

`.scripts/benchmark-native-vs-gpu.cjs` runs the original four-pane UI with the
same prepared synthetic 800 × 800 × 750 Int16 source, Electron 43.4.0,
1440 × 1000 visible window, and four seconds of simultaneous three-pane oblique
rotation. Runs are sequential, in separate processes/profiles, on the development
computer with warm disk cache. Both use the shared prepared-source loader, so
this isolates rendering/loading architecture rather than comparing unchanged
installed binaries or DICOM decoder performance. The GPU path retains its
adaptive volume policy; the CPU path samples original resolution.

An initial hidden-window trial produced approximately 1 Hz presentation for
both paths due to background window scheduling. Those presentation numbers were
discarded; the reports below are from visible windows, with occlusion
backgrounding disabled. The timing is one paired exploratory run, not a
statistical hardware survey or an old-laptop benchmark.

Reports: `tmp/windows-shared-volume-ui/benchmark-{gpu,planes}-43.4.0.json`.

| Metric | Existing GPU pipeline | Native plane prototype |
| --- | ---: | ---: |
| Prepared study to MPR ready | 8,898 ms | 2,442 ms |
| Completed view updates over 4 seconds, each pane | 207 / 207 / 207 | 16 / 15 / 15 |
| Update rate per pane | about 52/s | about 4/s |
| Median completed-frame interval | 16.8 ms | 261–265 ms |
| 95th percentile frame interval | 33.4 ms | 298–301 ms |
| Additional final target settling | 0 ms | 438 ms |
| Cornerstone image cache at readiness | 916.75 MiB | 8.24 MiB |
| Renderer process working set after rotation | 1,233.68 MiB | 335.36 MiB |
| GPU process working set after rotation | 1,600.83 MiB | 179.23 MiB |
| Separate native mapper working set | none | 918.72 MiB |

Working sets are OS process residency, not private committed memory, free RAM,
or direct video-memory measurements. Native residency includes reclaimable
file-mapped source pages. Summing working sets can double-count shared pages;
the mapper must not be omitted to make the CPU path look artificially cheap.
The full native source remains on disk; an 8 MiB image cache does not mean the
whole application uses 8 MiB.

## Interpretation

The prototype has a real memory benefit but a large interaction disadvantage
for three simultaneous full-resolution oblique planes. Its current globally
serialized native queue, full-plane computation and per-plane transport/display
are candidates for profiling. These numbers do not identify which cost dominates
and do not justify unbounded parallel workers on a 4 GB machine.

Keep the existing GPU viewer as the default on capable Windows 10+ computers.
Continue the native path as an explicitly tested alternative for hardware on
which that default fails. Before deciding routing, repeat on a real study and
the old laptop, and profile calculation versus transport/upload time. Neither
the production distribution nor installed Windows 10+ application was replaced.

## Corrected presentation defect

Navigation previously rotated the old flat slice texture before the matching
oblique pixels arrived. The native presentation adapter now draws each completed
plane with the camera snapshot belonging to that plane, restoring the latest
navigation target immediately after the synchronous draw. Target, display and
input snapshots copy vector arrays rather than retaining mutable VTK references.
It creates no second volume and no persistent screenshot/canvas overlay.

The adapter supports the current context-pool renderer, tiled GPU draw and CPU
custom pipeline; it removes its wrappers after the last native viewport unbinds.
Existing GPU viewports are unaffected.

`.scripts/test-native-plane-presentation.cjs` covers temporary camera ownership,
restoration on errors, unrelated viewports and teardown. Actual UI regression
`.scripts/test-native-plane-rotation.cjs` passes on Electron 22.3.27 and 43.4.0:
holding the native calculation leaves displayed pixels unchanged, the desired
target remains available outside drawing, intermediate image IDs advance while
rotation continues, and the final plane normal matches the final target. This
corrects a misleading visual transition; it does not remove CPU calculation
latency or establish equivalence to the GPU path's smoothness.
