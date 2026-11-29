# Native real-study local import — 19 November 2026

The opt-in local prototype now opens a selected real uncompressed DICOM series
through the original desktop MPR interface and native plane worker. The installed
Windows app and production distributions remain unchanged.

## Interactive workflow

Run `Открыть реальный снимок (тест).cmd` in the repository root. Select a folder
containing one DICOM series. A preparation window shows source checking,
metadata preparation and scalar-volume preparation; closing it cancels work.
The viewer opens automatically when preparation completes. Reopening unchanged
source files reuses the content-identified scalar cache.

Returning to the loading menu now offers a native "Локальная папка" button.
Selecting another folder runs the same preparation in the existing window,
closes the old renderer/server/native mapping and installs a new one-series
registry before opening its viewer route. Cancelling the picker retains the
previous study. An import failure attempts to reopen the previous source and
reports the failure. This replaces the generic browser file loader only for
the explicit loopback/native/prepared-study configuration with its preload.
Normal browser and installed desktop paths keep their existing UI.

The preload exposes only a no-argument folder-picker action, not filesystem
paths or general IPC. The main process accepts it only from its own main frame
at the current loopback origin. Node 16 keep-alive sockets are tracked and
closed when the old server shuts down, avoiding an indefinite switch wait.

The original synthetic launcher remains a separate test. Import uses a separate
`real-native-<Electron version>` profile under
`tmp/windows-shared-volume-ui/profiles`. Real input files are read-only; all
derived DICOM copies, indexes and scalars stay in this development profile.
No source file is rewritten or deleted.

## Data and runtime

- `shared/volume/localStudy.cjs` hashes original contents and relative paths,
  detects source changes while copying, preserves copied DICOM bytes, builds a
  metadata-only DICOM JSON index, then calls the shared scalar-volume preparer.
- The source folder must be separate from the cache. Symlink entries are not
  followed by the recursive `.dcm` enumeration. Multiple spatial series, compressed
  transfer syntaxes, irregular geometry, multiframe, color and unsupported
  encodings are rejected explicitly by the importer/shared preparer.
- A folder containing exactly one spatial monochrome volume series plus a
  separate singleton derived color image without patient-plane geometry is
  supported. The latter is auxiliary preview data, not a volume member. It is
  hashed for source identity but excluded from the volume and metadata index;
  every original remains unchanged. Unknown extra series, multiple candidate
  volumes and malformed members are not silently filtered or picked by size.
  This handles the validated 551-file folder (550 raw CT slices and one JPEG
  color preview) without introducing a decoder or reducing slice resolution.
- A unique staging folder receives all derived files. A ready bundle is
  published by directory rename only after metadata and the scalar generation
  are complete. Cooperative cancellation removes the import's staging folder;
  forced termination can leave an unpublished partial folder, never a ready
  bundle.
- Preparation runs in a Node worker, separate from the main process and UI.
  Progress messages are throttled to at most 10 per second plus phase completion.
  A shared cancellation flag is checked between files; shutdown waits briefly
  for cleanup before terminating an unresponsive worker.
- The staging server's in-process registry exposes only selected prepared
  series. Manifest/range/plane routes retain loopback Host/Origin/source checks.
  Native calculation uses the prepared mapping rather than downloading scalar
  ranges to the renderer or allocating a complete GPU volume.
- Local original metadata/files live under `_viewer/local-original/`, so the
  existing exact-object access grants retain their `_viewer/` scope. A new
  `isLocalPreparedStudy` path requires loopback plus explicit main-process native
  configuration. It reads its single index through granted URLs; it does not
  impersonate a JPEG2000 representation or widen public-web raw access.

## Validation

Tests cover unchanged source checksums, content-version changes, atomic
cancellation, reuse, original metadata paths, scalar cache validation, loopback
configuration, forbidden metadata paths/duplicates and the previous web loader.

The user-selected real series has 526 frames of 549 x 549 pixels, spacing 0.3 mm
and a 317,073,852-byte scalar file (about 302 MiB). Reports intentionally omit
patient names, images and the selected source path.

Actual desktop UI checks pass on Electron 22.3.27 and 43.4.0: three nonempty
MPR canvases, patient-coordinate round trips, mouse-click crosshair movement,
wheel navigation and no captured interaction errors. Zero scalar-range fetches
and zero full-volume cache objects; six plane requests and one original DICOM
thumbnail were used during each interaction test. Readback waits for browser
paint after logical rendering readiness to avoid classifying an unpresented
first frame as a blank image.

Development-PC results, with the source/cache already in the OS file cache:

| Runtime | Preparation/check | Viewer open to painted MPR |
| --- | --- | --- |
| Electron 22 | 857 ms, existing scalar cache reused | 3,771 ms |
| Electron 43 | 9,076 ms, first preparation in its separate profile | 4,349 ms |

Later interaction runs overwrite the per-runtime report; use their exact
`prepareMs`, `reused` and `openMs` fields rather than treating the table as a
fixed benchmark. These values do not predict the Windows 8.1 / N2830 / 4 GB
laptop. The first preparation is additional to viewer opening.

Reports: `tmp/windows-shared-volume-ui/real-native-*.json`.

Setting `ORBITAL_REAL_SWITCH_SOURCE` during the real-study smoke test exercises
the actual return button, the loading-menu folder button and main-process IPC
for A → B → A in one window. It also checks picker cancellation, rejected IPC
from the data/progress page, three painted canvases, source identity in all
three panes, the fresh registry, and zero full-volume cache entries. Reports
contain only dimensions/status/counts, not patient names or source paths.

## Remaining scope

This is a local development import, not integration with the doctor's downloaded
study lifecycle. ZIP/JPEG2000 import, cache ownership/deletion/version UI,
automatic arch detection, normal fourth-pane panorama, skull 3D and complete
measurement persistence remain pending. Validate real old-laptop timing and
repeated close/reopen before packaging. No automatic browser fallback is enabled
by this work.


Update: the native automatic arch search, regular fourth-pane panorama,
synchronized MPR navigation and automatic editor are now connected and tested
on a real series. See `native-automatic-panorama-2026-11-19.md` for current scope and validation;
earlier remaining-scope lists above describe the preceding milestone.
