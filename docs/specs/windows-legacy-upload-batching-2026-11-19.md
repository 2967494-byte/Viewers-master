# Windows 7–8 upload investigation: local 0.1.5 candidate

Scope: isolated Electron 22 build only. The production viewer distribution, separate Windows 10+ project, source image pixels, display sampling and common UI are unchanged. No publication or server operation.

## Evidence from the supplied journal

`D:/orbital-diagnostics.txt` covers startup through approximately 120 seconds, not the complete five-minute report. Celeron N2830, two logical processors, 3979 MiB RAM, Windows 8.1. The actual viewer context is Intel HD / ANGLE D3D11 with norm16, despite an early disabled GPU feature snapshot. Source 900×900×750; display 414 Z positions. Last viewer snapshot: 101 source frames, 114.3 seconds since app start / 80.4 seconds since viewer-open. Graphic-process peak working set approximately 2032 MiB; free RAM minimum approximately 700 MiB. These are host RAM/process measurements, not free VRAM. No crash or context loss appears in this excerpt. Paging and pure decoder CPU time are not measured.

Draw count advances coincide with renderer poll delays of several seconds; this is a hypothesis about rendering/upload stalls, not proof of a particular driver defect or repeated volume allocation.

## Candidate

Build-time loader patches only the isolated distribution. The common source files and installed dependencies are not edited.

- Wrap static `vtkStreamingOpenGLTexture.update3DFromRaw` layer uploads in a synchronous scope.
- Defer adaptive texture error checks until the scope finishes submitting its uploads. Read `getError` once per underlying GL context per batch; all layer completion handlers conservatively see that result. Errors from the last layer are not missed. Existing fallback/context-loss handling stays in use. Paths outside the scope keep synchronous checks. No `gl.finish` added.
- Preserve precision, source frames, display Z mapping, transfer functions and rendering cadence. This does not add a coarser profile or postpone all rendering until completion.
- Bounded cumulative local counters: volume allocations, uploads, batch time, error-check time, and file-read/decode completion counts, elapsed sums, maximums and active/peak concurrency. No image IDs, paths, patients, pixel buffers or URLs are stored. Native F8 export includes those counters.
- Read/decode elapsed measurements include async waits and UI scheduling; concurrent sums overlap and must not be added as sequential wall-clock stages. GL call durations measure JavaScript submission/blocking, not asynchronous GPU execution time. Allocation count is per scalar texture context; it is not a complete driver allocation trace.

## Validation

- `node .scripts/test-legacy-upload-batch.cjs`: late upload failure, nested batches, synchronous fallback, exception cleanup, no cross-batch error leakage, actual source transform parsing, untouched normal build paths.
- Existing adaptive-volume tests run through the legacy source transform: 23 passed, including policy refusal, upload allocation failure recovery, profile switching and detail safeguards.
- Actual Electron 22 / AMD D3D11 test, compressed synthetic 800×800×750 local series: all 750 source frames loaded, same 629 displayed Z positions, same norm16 format, five canvases and full desktop toolbar. Synthetic panorama cannot validate anatomical detection.
- F8 handler exercised, journal exported and privacy assertions passed; read/decode counters both reach 750 with no errors.
- Test-only GL API instrumentation was installed equally in baseline and candidate before context creation.

Measured runs on the development computer (not the reported Intel):

| Run | App start to loaded | After document navigation | GL getError calls | getError submission/wait sum |
|---|---:|---:|---:|---:|
| 0.1.4 baseline | 16.737 s | 15.090 s | 633 | 1.273 s |
| Candidate first | 18.092 s | 14.910 s | 53 | 0.818 s |
| Candidate final, preparation counters | 13.375 s | 12.031 s | 53 | 0.669 s |

Counts confirm fewer driver round trips. These few nonrandomized runs do not establish a reliable total speedup; no 8× claim is supported. The scalar volume allocated once in the measured candidate, which does not support the repeated-full-texture hypothesis on this test machine. The large initial wait still exists. Actual old Intel performance and working-set changes require running the candidate there.

## Reproduce / next measurement

Prepare: `node .scripts/prepare-win7-desktop.cjs --desktop --upload-batching` (refuses an existing stage). Build: `node .scripts/build-legacy-viewer.cjs --upload-batching`. Stage: `tmp/windows-legacy-diagnostic-upload-20261119`. Build staged native app, then electron-builder with `electron-builder.win7.json --publish never`.

Install local 0.1.5 over the current legacy app without uninstalling. Open the same already-downloaded study, export F8 during slow loading and again near completion. Compare progress, stalls, memory and operation counters. Do not infer that the Windows 10+ viewer should receive this change before the old-device result is reviewed. Persistent prepared-volume caching and native decoder replacement are separate architectural work, not implemented by this experiment.
