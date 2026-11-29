# Native viewer loading comparison: Starviewer, 3D Slicer, InVesalius

Source review only, 2026-11-19. No product was benchmarked on the Celeron N2830 / Windows 8.1 / 4 GB machine. No application implementation, dependencies, UI, existing Windows 10+ build or production deployment changed. Source algorithms were not copied into our product.

## Reproducible source snapshots

| Project | Inspected revision | Local evidence |
|---|---|---|
| Starviewer | `bfbbe81602549b994ca2acb64b97600ef4328559` | `tmp/starviewer-source-review`, prior Starviewer review |
| 3D Slicer | `250dc5f4dbf1609954f5af4a484c6ea89e9186b9` | `tmp/native-viewer-comparison/slicer`, revision and recursive tree JSON beside it |
| InVesalius | `3dca0f4f1a51428267bdcad0ea873d57bf036c42` | `tmp/native-viewer-comparison/invesalius`, revision and recursive tree JSON beside it |

Snapshots of Slicer/InVesalius are selected source files, not runnable installations. Findings concern inspected default/common paths, not every plugin or image format.

## Comparison

| Aspect | Our legacy 0.1.7 | Starviewer | 3D Slicer | InVesalius |
|---|---|---|---|---|
| Main local input path | Local HTTP object -> Blob/File -> DICOM image loader -> image-backed volume/cache | Native filename list -> VTK/DCMTK or VTK/GDCM reader -> volume | DICOM plugin -> native ITK series reader (GDCM/DCMTK) -> VTK/MRML volume | DICOM group -> GDCM per-file reader -> NumPy disk-backed scalar matrix |
| Bulk storage observed | Decoded source images remain in volume/cache; prepared source DICOM/Blob is released | vtkImageData, reused by volume/display objects | Shared MRML image data; explicit ownership transfer of ITK pixel buffer into VTK in scalar reader | np.memmap temporary file, reopened from stored metadata; small slice buffers |
| Avoiding copies | Source release already removes one redundant prepared-file retention; not necessarily three full CPU copies | Reader preallocates output for extent and copies each frame; some conversions allocate temporaries | SetVoidArray of ITK buffer + ContainerManageMemoryOff avoids a full pixel copy at that boundary; not universal zero-copy | Slice extraction uses np.array and converter DeepCopy, but on selected slice/slab, not normally a full second display volume |
| Standard MPR | GPU sampling of full adaptive 3D texture | vtkImageReslice / vtkImageResliceMapper CPU resampling, slice display | vtkImageReslice CPU resampling; XY/UVW transforms and output extents; slice textures/display | Orthogonal NumPy matrix slicing; oblique transform calls into native Rust interpolation in inspected snapshot; VTK displays slice output |
| Full 3D required for ordinary slices? | Current path creates a 3D texture | Not required by inspected MPR path; q3dviewer separate | Not required by inspected slice path; Volume Rendering module separate | Ordinary GetSlices path operates on selected matrix slices; volume rendering separate |
| Read/display scheduling | Loading and graphics uploads/rendering overlap | Background volume job completes, real volume replaces dummy inputs | Reader Update completes before image data is attached to new MRML node; prepared readers can be reused | Import fills/flushed memmap before project slice matrix is installed |
| Concurrency evidence | Four bounded image tasks | ThreadWeaver jobs, shared requesters, configurable concurrent-volume cap | Parallel preparation of multiple loadables with bounded thread count; not proof of per-frame parallelism | Inspected single-frame import loop sequential; heavy image operations native despite Python orchestration |
| Strongest transferable idea | Existing clinical tools/UI worth retaining | Phase separation and volume-oriented loader | Explicit buffer ownership, shared volume + per-view coordinate transforms | Persistent scalar data/memory mapping + bounded slice buffers |
| Key uncertainty for old laptop | Measured severe stalls and memory pressure | Actual speed/compatibility untested | Large general-purpose app, not evidence of low-memory success | Disk-backed oblique/slab access and full scans can still be slow; some import paths propose resizing |

All three use native imaging components and separate the scalar volume from its per-view images. They do not have identical storage or reading mechanisms. VTK is a common foundation, but just adopting VTK does not establish a performance improvement.

## 3D Slicer: inspected evidence

### DICOM reading

`Modules/Scripted/DICOMPlugins/DICOMScalarVolumePlugin.py`:
- `readerApproaches`: GDCM with DCMTK fallback, explicit DCMTK/GDCM, Archetype.
- `createSeriesReader`: builds vtkITKArchetypeImageSeriesScalarReader for grayscale data, supplies ordered file list, asks for native scalar type, native coordinate orientation and origin, chooses native image IO.
- `loadFilesWithSeriesReader`: calls reader.Update(), normalizes VTK spacing/origin via vtkImageChangeInformation, attaches output to MRML volume and sets RAS-to-IJK separately. This division must not be mistaken for discarding physical geometry.
- `prepareReaders`: can prepare multiple loadables in parallel, retains the prepared reader for subsequent load. The comment notes first reader initialization may not be thread-safe and is initialized separately. This is not a reason to increase our four-frame concurrency on a two-core PC.

Source: https://github.com/Slicer/Slicer/blob/250dc5f4dbf1609954f5af4a484c6ea89e9186b9/Modules/Scripted/DICOMPlugins/DICOMScalarVolumePlugin.py

### Buffer ownership

`Libs/vtkITK/vtkITKArchetypeImageSeriesScalarReader.cxx`, scalar series macro:
- ITK ImageSeriesReader reads source files; optional orientation filter depending on settings.
- Uses UpdateLargestPossibleRegion: this is a full-volume read in this path, not proof of mmap/out-of-core loading.
- Obtains ITK pixel container's buffer pointer.
- Installs that pointer into VTK scalar data using SetVoidArray, then calls ContainerManageMemoryOff on the ITK container. Ownership is transferred rather than duplicating the final full pixel array at this handoff.
- The single-file macro follows a similar ownership handoff.

This does not prove codecs, reorientation, other plugins or filters never allocate another full buffer. Native ownership transfer cannot be assumed to work across an Electron process boundary without an explicit design.

Source: https://github.com/Slicer/Slicer/blob/250dc5f4dbf1609954f5af4a484c6ea89e9186b9/Libs/vtkITK/vtkITKArchetypeImageSeriesScalarReader.cxx

### Slice processing versus 3D

`Libs/MRML/Logic/vtkMRMLSliceLayerLogic.cxx`: native vtkImageReslice objects for XY and UVW; transforms convert view coordinates to volume voxel coordinates. Output extents follow view dimensions, supporting also lightbox/multiple slices. These must not be described as always a single depth-one array in all layouts. Input references the volume image data pipeline, not independently decoded data for every view. Interpolation defaults to linear; labels can use nearest neighbor.

`vtkMRMLSliceLogic.cxx`: composes slice layers, has ExtractModelTexture, connects slice results to display textures. Volume ray casting is a separate module and optional operation in user documentation.

Sources:
- https://github.com/Slicer/Slicer/blob/250dc5f4dbf1609954f5af4a484c6ea89e9186b9/Libs/MRML/Logic/vtkMRMLSliceLayerLogic.cxx
- https://github.com/Slicer/Slicer/blob/250dc5f4dbf1609954f5af4a484c6ea89e9186b9/Libs/MRML/Logic/vtkMRMLSliceLogic.cxx
- https://slicer.readthedocs.io/en/latest/user_guide/modules/volumerendering.html

## InVesalius: inspected evidence

### Disk-backed scalar preparation is actually in the import route

`invesalius/control.py::OpenDicomGroup`: selects group file list, spacing, orientation and import resolution. For single-frame series calls image_utils.dcm2memmap, then sets Slice.matrix and matrix_filename. It also computes full-array min/max after import. The helper import resolves image_utils to imagedata_utils.py; it is not just an unused experimental function.

`invesalius/data/imagedata_utils.py`:
- `read_dcm_slice_as_np2`: gdcm.ImageReader -> gdcm_to_numpy; optional scipy zoom if resolution_percentage < 1.
- `dcm2memmap`: creates a temporary np.memmap int16 array of volume shape, sequentially reads each file into a frame, writes it at its oriented destination, flushes, scans min/max, returns matrix and filename.
- `slice_.py::OpenMatrix`: reopens an existing file with shape/dtype rather than decoding DICOM again.

Memory mapping means the OS may load/evict file-backed pages on demand. It does not make RAM use zero, bypass all disk I/O or guarantee that a whole scan remains nonresident. Full min/max touches all data; oblique planes can touch many pages; HDD/random access may dominate. A persistent derived cache avoids reimport only when identities and metadata are preserved and reopen uses that cache.

Import offers resolution reduction to fit available memory. We should borrow storage principles, not silently borrow that policy; all benchmark candidates must use resolution_percentage=1 and all source slices.

Sources:
- https://github.com/invesalius/invesalius3/blob/3dca0f4f1a51428267bdcad0ea873d57bf036c42/invesalius/control.py
- https://github.com/invesalius/invesalius3/blob/3dca0f4f1a51428267bdcad0ea873d57bf036c42/invesalius/data/imagedata_utils.py
- https://numpy.org/doc/stable/reference/generated/numpy.memmap.html

### Slice processing and small copies

`slice_.py::get_image_slice`: axial/coronal/sagittal views select matrix planes; normal orthogonal path creates NumPy arrays from slices. Slab/projection paths select more planes. With nonzero orientation calls transforms.apply_view_matrix_transform. The inspected snapshot imports invesalius_rs for transforms and mips; transforms.rs supplies native interpolation functions (linear, cubic, Lanczos among options). A Python UI is not evidence that every voxel is processed in a Python loop.

`slice_.py::GetSlices`: caches current slice image/mask per orientation; selected image goes through window/level and color/overlay processing.

`converters.py::to_vtk`: numpy_to_vtk for selected output, then vtkImageData.DeepCopy. It is not zero-copy, but the ordinary display copy concerns a plane/slab, not a full second 3D source volume.

Sources:
- https://github.com/invesalius/invesalius3/blob/3dca0f4f1a51428267bdcad0ea873d57bf036c42/invesalius/data/slice_.py
- https://github.com/invesalius/invesalius3/blob/3dca0f4f1a51428267bdcad0ea873d57bf036c42/invesalius/data/converters.py
- https://github.com/invesalius/invesalius3/blob/3dca0f4f1a51428267bdcad0ea873d57bf036c42/invesalius_rs/src/transforms.rs

## Routes for our existing product

| Route | Expected architectural effect, not measured speed | Work and limitations |
|---|---|---|
| A. Hold volume rendering until source data ready | Isolates overlap/driver contention; avoids repeated graphics updates during read | Lowest relative effort; still final large texture; may delay first image; must truly stop uploads, not just hide canvases |
| B. Prepared lossless scalar file + direct final-buffer loading, existing GPU renderer | Removes repeated DICOM parsing and many browser objects on prepared reopen; explicit memory ownership can reduce copying | New volume adapter/cache format; existing full texture/driver pressure remains. Sending one giant HTTP Blob can negate gains |
| C. Native shared/mapped scalar volume + requested plane service, existing desktop UI | Avoid full 3D texture for MPR; small image outputs to renderer; reuse full-resolution data | Larger change; oblique/slab CPU speed and disk locality must be measured; panorama and skull 3D need dedicated paths; implement coordinate/intensity contracts |

Recommendation: use A as a short controlled experiment; build minimal B/C data backend benchmark before choosing architecture. For the 4 GB target, C has the strongest structural reason to reduce graphics pressure, but B may deliver sufficient improvement with less UI/backend change. No measured evidence yet selects a winner.

A 900x900x750 16-bit source is 1,215,000,000 bytes (1158.7 MiB). Three orthogonal 16-bit planes at 900x900, 900x750 and 900x750 total 4,320,000 bytes (4.12 MiB). This illustrates display payload size only: source/mapped pages, RGBA output, decoder scratch, masks, OS caching and 3D/panorama memory still exist. It is NOT a promise of a 4 MiB application or 280x speedup.

## Benchmark needed before integration

Same source study, original resolution, same laptop, separate cold and warm runs. Compare current 0.1.7 with read-only backend steps: scalar preparation (one-time), prepared reopen, first useful three planes, full readiness, orthogonal scroll, oblique rotation, thick slab, panorama, close/reopen. Measure source fidelity, rescale/signedness and patient-coordinate geometry, wall time, peak system/process memory, graphics wait and cancellations. Distinguish first displayed plane from fully loaded source and do not call a skipped volume operation a loading speedup.

Use stored min/max and other invariant metadata after validation instead of rescanning the entire volume on every view change. Bound requests to newest requested state, reuse plane buffers and cancel obsolete calculations. These are our proposed implementation rules, not claims that every inspected product already implements them.

Starviewer/InVesalius GPL source is evidence for principles, not code copied into our product. Native VTK/ITK library selection, versions supporting Windows 8.1 and transitive licenses require separate validation. No old-OS compatibility or clinical correctness follows automatically from matching this architecture.
