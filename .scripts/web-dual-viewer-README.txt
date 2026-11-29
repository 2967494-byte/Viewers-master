Canvas navigation fix (25 November 2026): production 20261125T100203Z-web-dual-gpu-cpu.
Native Canvas camera bridge: shared/volume/canvasPlaneCamera.cjs.
Required mouse/navigation acceptance: node .scripts/probe-cpu-crosshair-input.cjs
Local CPU report includes displayBackend per MPR viewport. CPU worker unchanged.

Maintained full description (Russian): docs/ПРОСМОТРЩИКИ-И-СБОРКИ-2026-11-20.md
First v2 release (historical): 20261122T153117Z-web-dual-gpu-cpu
Test stand is a separate v9 build: https://enikey.tech/test/

WEB GPU + CPU composition (22 November 2026)

Production entry: https://admin.orbital3d.ru/3dviewer/
Deployment host: 158.160.140.203, /var/www/orbital3d-viewer/3dviewer
The enikey /test stand and both Windows installer families are separate.

Build: node .scripts/build-web-dual.cjs
Output: tmp/web-dual-release-20261122/dist (not platform/app/dist).
The webpack pre-loader .scripts/dual-viewer-loader.cjs composes the existing GPU
viewer with the tested full-interface CPU backend in
pilots/web-canvas-full-20261121. Geometry/kernel dependencies are shared with
pilots/web-canvas-mpr-20261121; do not delete these folders as unused experiments.
The standard build does not activate this production composition by itself.

Ordinary GPU is the default. A remembered failure of the same source revision (24-hour expiry), an unavailable
volume API, an impossible texture dimension / existing hard detail-policy limit,
or a confirmed volume graphics error chooses CPU. Network, permissions and decode
failures alone do not select CPU. No free RAM/VRAM measurement is inferred.

A backend change releases the study and navigates to the same original CRM launch
URL, destroying the former JS heap/GL contexts/workers. Access is resolved again;
no launch token, signed grant or medical metadata is saved by this mechanism.
Only a SHA-256 source/revision hash and timestamp are stored (up to 32 entries).
The former global CPU preference is ignored. Other studies try GPU normally.
A non-authorizing CPU query flag prevents
a reload loop if both storages are blocked. A local File selection must be repeated.
Selecting a different local/manual source clears the former launch URL.

CPU keeps full-resolution per-slice pixels in one worker. Cloud preparation has
a bounded two-frame pipeline; local multiframe sources remain serial. Decoder
concurrency remains one in CPU mode. Owned loader/cache objects are released
after transfer, including late completions on cancellation. No full-volume
MPR texture exists. Small 2D display textures are used where supported; when
WebGL is absent, StackViewport uses Canvas2D. This is not a guarantee against RAM
exhaustion or a browser/OS process kill, and CPU movement can be slower.
CPU voxel budget defaults to 1536 MiB, configurable for the next opening in the
CPU menu (768/1024/1536/2048). This is not total browser RAM or available memory.
Optional skull rendering still needs WebGL and has a separate explicit budget.
Experimental isolation/automatic comparison controls are not in the doctor UI.

Existing CRM telemetry wire modes describe quality profiles, not the compute
backend. CPU uses profileReason=cpu-compatibility, textureBytes=0 and no GPU
budget; raw CPU budget remains in the downloadable CPU report. Mode event code
20020 marks a backend choice. The CRM advertises cpuDiagnosticsVersion=1 before
clients attach optional bounded diagnostics.cpu metadata. Older servers retain
the old wire contract. Preparation snapshots are scheduled every five seconds,
plus ready/failure/close, independently of decoding and display. They contain
stage durations, queue and byte estimates, counters, a 16-event ring and runtime
counters. Overlapping cumulative stage times must not be added as elapsed time.
A small local checkpoint and an unfinished prior checkpoint are downloadable;
unfinished does not prove a crash (another tab may still be preparing).
Automatic backend changes show a neutral preparation overlay, not a graphics
warning. CPU preparation shows progress and a smoothed approximate remaining
time after enough progress has been observed. No source resolution change.
Server extension backup: /root/viewer-cpu-diagnostics-backup-1795360474.
Server commit: f03a98492d26da84abe9e45b8fec285bcab75c7a.

Validation before staging:
 node .scripts/test-web-dual-cloud.cjs
 node .scripts/test-web-dual.cjs
 node .scripts/test-web-dual-features.cjs
 node .scripts/test-orbital.cjs
 plus platform/core/src/constants/orbitalViewerBackend.test.ts
Cloud tests intercept a synthetic CRM and synthetic JPEG2000 object grants
locally. They exercise real context loss, synthetic GL OOM, dimension rejection,
network failure, Canvas display, remembered CPU and return to GPU.

Deployment: python -X utf8 .scripts/deploy-web-dual.py probe
            python -X utf8 .scripts/deploy-web-dual.py stage
            python -X utf8 .scripts/deploy-web-dual.py activate
Rollback:   python -X utf8 .scripts/deploy-web-dual.py rollback
Stage gates require exact tested index and worker hashes. Activation is an atomic
symlink switch and verifies HTTPS, old/new hashed assets, runtime config and
unchanged CRM/services/nginx. Old hashed assets are retained for open pages.
Runtime app-config.js is preserved from production. Each release keeps its
deployment.json; the local release folder also contains source-snapshot.json.
