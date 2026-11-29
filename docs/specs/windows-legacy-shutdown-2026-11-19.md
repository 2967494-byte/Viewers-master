# Legacy 0.1.7: shutdown isolation and prepared-load findings

Scope: local Windows 7–8 candidate only. No deployment or changes to web / Windows 10+ / original desktop source. Preparation/display behavior from 0.1.6 is unchanged; this is **not** a claimed first-opening performance fix.

## Supplied 0.1.6 journal

`D:/orbital-diagnostics2.txt`: one viewer-open at 40.102 s; last viewer snapshot at 236.348 s. Loaded 193/750 source frames after approximately 196 s. `preparedImageMemory.releasedFiles=193` and 312,965,354 source bytes demonstrate the prepared explicit little-endian path is used, not repeated JPEG2000 decoding. No context-loss/crash event in this excerpt.

At that snapshot cumulative read-completion elapsed is 670.0 s, versus uncompressed decode/postprocessing 33.6 s and adaptive driver error-check wait 15.2 s. These are asynchronous overlapping/scheduling-inclusive counters, not sequential wall-clock stages or isolated disk service time. Maximum read completion delay 35.0 s; maximum graphics error-check wait 7.225 s. All four image tasks are reading and none decoding at the last snapshot.

Minimum reported free system RAM is 14 MiB at 64.692 s; graphics-process peak working set approximately 2031 MiB. This is host memory, not free VRAM. CPU snapshots do not demonstrate sustained 100% total-machine CPU; other apps/kernel activity are not measured. Severe memory pressure is observed; paging/disk saturation are plausible but not directly measured. Thus prepared files have not solved this laptop's bottleneck and must not be promoted as an acceleration fix.

## Shutdown change

Actual Electron 22.3.27 probe confirms both WebContents.close and destroy exist: there is no evidence of a missing close method. However destruction of a loaded view is asynchronous. Previous code detached the view, requested close, cleared the reference and permitted a new view without awaiting destruction.

The new native helper requests terminal renderer cleanup: cancel volume loading, destroy image request pools, terminate decoder workers, destroy rendering engines and purge the image cache. It waits at most one second for that script; blocked rendering cannot indefinitely hold the parent process. It then stops and destroys the WebContents, waiting up to three seconds for its destroyed event. A failed destruction rejects the closing barrier and blocks a new opening. A destroyed WebContents is not a guarantee that the shared GPU process immediately returns all physical RAM or driver allocations.

Native code synchronously detaches and clears the old handle while preserving a Promise for its teardown. Both the close IPC and next open await that Promise. Repeated open IPCs share one pending opening rather than allocating concurrent views. This does not kill the doctor's cabinet or the shared GPU process. Existing first-load volume size, sampling and decoded disk cache remain unchanged.

Local diagnostics add close-start, cleanup-result (including source-cache before/after), close-complete and close-failed records. No patient identifiers or URLs are included.

The local server now closes/destroys its source file stream when the response finishes or the client cancels, rather than leaving a backpressured read stream detached from a closed socket. Aggregate local-image-io counters report native first-chunk, stream and response elapsed times, bytes, active/finished/cancelled counts and errors. These contain no file names or paths. Stream/response times include socket backpressure and are not pure disk-device service time. They can be compared with renderer-side read waits without adding more bulk reads or synchronous GPU checks.

## Validation

- Unit test with a permanently unresponsive executeJavaScript request forces bounded teardown and checks asynchronous destroy completion and repeated-close safety.
- Actual Electron 22 BrowserView integration, large local synthetic 800×800×750 study: first close at 35 loaded frames / 44,800,000 cache bytes; cleanup reports zero cache bytes and view destruction. Second open loads all 750 frames / 960,000,000 cache bytes; cleanup again reports zero. Both old views disappear from Electron's WebContents registry before the next step.
- Measured local close times 17 and 31 ms in that run; these do not predict the old Intel's timing or physical memory reclamation. Synthetic test passed on AMD with ample RAM, not on the reported Celeron/4 GB machine.
- Final rerun with native I/O metrics closes at 34 frames / 43,520,000 cache bytes, then reopens to all 750 frames / 960,000,000 bytes. Close times 25 and 72 ms; source caches return to zero. Native I/O reports two cancelled transfers, zero active transfers and zero read errors after completion. On this development-machine run native first-chunk maximum is 10 ms and completed response maximum is 43 ms; old-machine results remain unknown.
- Stage prepared via `.scripts/prepare-legacy-shutdown.cjs`; native app compiles, shared viewer bundle/CSS are unchanged from 0.1.6. Separate original desktop source and production bundle hashes are checked during release verification.

The important remaining performance issue is total host/driver memory pressure and reading/preparing the full volume, not codec selection alone. Before another broad performance claim, isolate native disk service, OS paging and graphics commitment. A renderer needing only active 2D planes rather than a large 3D texture is a larger engine change; it has not been implemented here.

Final installer verification passed: version 0.1.7, 102,136,975 bytes, SHA-256 `1d4f559aa42e3248013a309cf16883366a09e670c28454512ef4ecf58da0ca39`. Packaged native modules match compiled staging files; viewer JS/CSS match 0.1.6, and original desktop sources plus production viewer remain unchanged. Machine-readable checks are in the stage's `release-verification.json`. This candidate has not been deployed.
