# OpenJPEG vs OpenHTJ2K — local speed/resource experiment

No app changes or replacement decoder installed. Benchmark: `.scripts/benchmark-jpeg2000.cjs`. Detailed results: `tmp/decoder-comparison-20261119/electron22/summary.json` and individual three-round reports. Official OpenHTJ2K demo WASM/JS artifacts were downloaded from https://htj2k-demo.pages.dev/ on Nov 19; exact hashes are in `artifact-hashes.json`. The demo build's exact source revision was not established; do not assume it matches a release tag. The official Node adapter and `web/src/wrapper.cpp` were inspected to handle the API correctly.

Current baseline is `@cornerstonejs/codec-openjpeg` 1.3.0's decode-only WASM. Both codecs decode the same JPEG2000 Part 1 inputs at native resolution with one decode thread, produce 16-bit output and run in fresh Electron 22.3.27 processes (`ELECTRON_RUN_AS_NODE=1`, Node 16.17.1) on AMD Ryzen 7 7730U. This validates the WASM path on the legacy app engine, **not** Windows 7 OS compatibility or old Celeron throughput. Initial Node 25 trials are retained separately and are not mixed with final Electron measurements.

Two existing local fixtures: clinical 600×600 signed 16-bit irreversible JPEG2000 .91, and synthetic 800×800 16-bit. Forty evenly spaced frames from each series, four warmups and three fresh-process rounds per variant. Encoded frames are loaded before timing, GC is requested after warmup, decoded outputs are not retained. Output copy/conversion to the required 16-bit pixels is included in decode time; checksum and fixture disk reading are excluded. CPU time includes checksum/loop overhead; it is process CPU consumption, not utilization percentage. MaxRSS is the whole isolated test process lifetime peak, not just the decoder or full viewer. WASM heap is logical linear-memory size, not necessarily committed physical RAM. No patient fields or input files were uploaded.

## Electron 22 medians, 40 frames

| Fixture | Decoder | Decode time | Process CPU | Peak process RSS | WASM heap |
|---|---|---:|---:|---:|---:|
| Clinical 600² | Current OpenJPEG | 910.75 ms | 1219 ms | 94.60 MiB | 50 MiB |
| Clinical 600² | OpenHTJ2K SIMD planar | 810.12 ms | 1124 ms | 109.48 MiB | 69.19 MiB |
| Clinical 600² | OpenHTJ2K SIMD streaming | 778.13 ms | 1078 ms | 82.73 MiB | 16 MiB |
| Synthetic 800² | Current OpenJPEG | 621.54 ms | 954 ms | 100.23 MiB | 50 MiB |
| Synthetic 800² | OpenHTJ2K SIMD planar | 455.36 ms | 906 ms | 160.87 MiB | 119.63 MiB |
| Synthetic 800² | OpenHTJ2K SIMD streaming | 409.01 ms | 766 ms | 93.56 MiB | 16 MiB |

Streaming cuts elapsed decode time about 14.6% and 34.2%, process CPU about 11.6% and 19.7%, and peak test RSS about 12.5% and 6.7%, respectively. Its WASM heap is 68% smaller. These are small-sample local measurements and cannot support an 8× whole-viewer speed claim. Ordinary planar OpenHTJ2K uses more memory and is unsuitable as the sole basis for recommending replacement on a 4 GB machine.

## Pixel correctness

Planar output returns native signed int32 pixels, which are converted to 16-bit. Streaming emits big-endian unsigned packed samples with a DC offset for signed components; the adapter reverses byte order and that declared offset to restore signed stored values. Streaming hashes match planar OpenHTJ2K hashes for all 40 selected frames of both fixtures. No resolution reduction is enabled.

Neither OpenHTJ2K mode is bit-identical to OpenJPEG on these lossy codestreams. On three fully compared frames per fixture: 6,628 of 1,080,000 clinical samples differ (0.614%); 4,657 of 1,920,000 synthetic samples differ (0.243%). Maximum absolute difference is one stored pixel unit. This may be irreversible wavelet rounding, but conformance and clinical equivalence have not been established; do not describe it as proven harmless or HU-identical. Additional lossless/conformance and CT validations are required before adopting a decoder.

## Implication for the current laptop

Observed preparation at 2–3 files/s implies roughly 250–375 seconds for 750 frames. Preparation includes compressed input reading, JPEG2000 decoding, DICOM serialization, output validation and approximately 1.2 GB of output writes for a 900²×750 study. The status does not isolate pure decoder time. A faster decoder can only reduce its share. Existing GPU waits and the subsequent source-cache/GPU texture load remain. The Android comparison likewise does not establish a codec bottleneck without matching source/display resolution and rendering paths.

Recommendation: keep the current release experiment unchanged while measuring its second opening. Retain OpenHTJ2K streaming SIMD as a candidate for a separate codec integration/validation benchmark. Pure native C++ builds and HTJ2K representation migration are not tested by this experiment.
