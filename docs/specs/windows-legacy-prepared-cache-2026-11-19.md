# Windows 7–8: local prepared DICOM cache, 0.1.6 candidate

Local experiment only; no deployment, Windows 10+ rebuild or source change in the separate original desktop project. Prepared runtime and the viewer source transform are isolated in `tmp/windows-legacy-diagnostic-prepared-20261119`. Production viewer SHA256 remains `2fc287132e7a86eedcd0386253c2a31133c00d666f3bae77231f4f6aa4ec27e5`.

## Doctor workflow

Download saves the existing compressed representation, then reports `Подготовка данных: n из total`. A separate Node worker expands one frame at a time, without a whole-volume allocation. The download action becomes a red trash icon with a tooltip naming both local copies. Delete cancels preparation, closes an open view for that study, and removes its entire checked study directory. Selected/list local flags are cleared.

Already downloaded studies are prepared on their first open in 0.1.6, with a host loading screen and real frame progress; they need not be downloaded again. Subsequent opens reuse prepared data. Unsaved studies retain the existing remote/compressed path. No server-side preparation or new remote API is added.

## Storage / compatibility

Compressed data remain under `userData/Studies/<safe-id>/_viewer`; derived files are under `_prepared`, not Program Files or a Windows temporary directory that may disappear unpredictably. They survive app updates and are deleted with the source. A 750×800×800×16-bit fixture occupies roughly 960 MB of additional derived pixel storage. This is not an additional full-volume in-memory allocation.

Supported compressed inputs in this candidate: single-frame monochrome JPEG 2000 DICOM, 8 or 16 allocated bits, transfer syntax .90/.91. Ordinary implicit/explicit little-endian inputs are copied. Unsupported formats fail preparation with an error and preserve the downloaded source. No claim of universal DICOM preparation support.

The worker uses the currently bundled OpenJPEG WASM decoder. It does not yet introduce a different decoder. dcmjs writes explicit-VR little-endian DICOM with the same stored pixel samples, dimensions, pixel representation, bit depth, UIDs, geometry and rescale fields. This avoids JPEG 2000 decompression on viewing; uncompressed parsing, scaling, disk reading, CPU image caching and GPU upload still occur. Existing lossy-source pixels are preserved exactly; original acquisition detail lost before download cannot be restored.

Each frame is validated against decoder output before atomic publication. A final ready marker is published only after all frames succeed. Its identity includes source version, representation, generation and file list; stale or incomplete data are not served. Cancellation prevents completion; retries rebuild partial derived data. Original compressed files remain intact.

The existing local HTTP server serves prepared frames behind the same resource paths, falling back to compressed files when no valid prepared cache exists. Content-Length is set for local files. The viewer, metadata index, display sample count and common desktop CSS stay unchanged.

## Memory lifecycle

Ordinary WADO-URI images retain their parsed input DICOM in `image.data` and dataset/file caches. With uncompressed sources that would retain another full-volume copy. The isolated S3 loader releases that parsed source and file-manager Blob after decoded pixel ownership is established. The image retains its pixel array, image-frame attributes and metadata supplied by the existing S3 metadata index. Like WADO-RS images, these S3 images no longer expose a raw `image.data` dataset. Direct `dicomfile` paths and normal web/Win10 builds are unchanged. Export of complete source bytes from `image.data` is not supported by this prepared S3 path; originals remain on disk.

F8 includes cumulative `preparedImageMemory` counters, along with the previous separate read/decode/upload measurements. Counts are not freed OS memory measurements. Async timings overlap and contain scheduling waits.

## Validation / evidence

- `node .scripts/test-legacy-prepared-cache.cjs`: actual JPEG 2000 conversion, output stored-pixel validation, UID/geometry/rescale preservation, original file hashes, version rejection, path rejection, cancellation, retry, reuse and pixel ownership after source release.
- Electron 22 full 800×800×750 fixture: actual HTTP response is uncompressed DICOM, all 750 frames load, unchanged 629 display positions and norm16 texture. Three source frames and three pixel positions per frame are compared against loaded pixel values, accounting for rescale. Five canvases and the shared toolbar remain present.
- All 750 temporary source datasets released; loaded image cache remains 960,000,000 bytes, observed JS heap approximately 1.02 GB rather than retaining another 960 MB input dataset copy. This is not OS RSS or VRAM.
- Actual `deleteLocalStudy` tested on a dedicated synthetic study containing both compressed and prepared files; both disappear and a neighboring study remains.
- F8 export exercised with privacy assertions. Packaged native helpers, decoder runtime and viewer hash match tested staging outputs. Common CSS and original desktop source hashes match their baselines.
- On the development AMD computer, prepared opening measured approximately 20 seconds, and another run overlapping installer packaging approximately 29 seconds. The earlier compressed run was 13–18 seconds. This is **not evidence of an overall speedup** on a fast CPU: more disk/loopback I/O can dominate. The user's old Celeron must be measured. No 8× claim.
- Initial preparation runs once and has its own cost; the two successful viewer tests reused the complete cache. They do not time first preparation. Small-frame tests do exercise initial preparation.

## Decoder research (primary sources, reviewed Nov 19)

OpenHTJ2K supports both Part 1 JPEG 2000 and HTJ2K, BSD-3-Clause, native SIMD variants including SSE2, and WASM. It is the strongest permissively licensed candidate for a separate identical-pixels benchmark. Windows 7 compatibility, signed CT behavior and old-CPU memory/speed are not validated here: https://github.com/osamu620/OpenHTJ2K .

Grok supports JPEG 2000/HTJ2K and publishes faster benchmarks in some workloads; its AGPLv3 licensing and modern build requirements need evaluation before integrating it into this app. Published multi-core geospatial benchmarks do not predict this two-core CT workload: https://github.com/GrokImageCompression/grok .

OpenJPH is BSD-2-Clause and targets HTJ2K. It is not a direct decoder replacement for our current Part 1 files without changing the delivered representation. The JPEG committee describes HTJ2K's throughput gains and reversible transcoding, but those codec-level claims are not guarantees for whole-study opening: https://openjph.org/ and https://jpeg.org/jpeg2000/htj2k.html .

Reproduce: prepare with `node .scripts/prepare-win7-desktop.cjs --desktop --prepared-cache`, build viewer with `node .scripts/build-legacy-viewer.cjs --prepared-cache`, build staged native app, then package with `electron-builder.win7.json --publish never`. The staging target must not already exist. Install over the old legacy app without uninstalling; open the same downloaded study, allow first preparation to finish, then compare the second opening and export F8.
