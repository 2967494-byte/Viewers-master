# Starviewer: loading and slice processing review

Scope: source inspection only. No viewer integration, copied production algorithms, dependency changes or deployment. Existing Windows 10+ and legacy binaries remain unchanged.

Repository: https://github.com/starviewer-medical/starviewer
Inspected commit: `bfbbe81602549b994ca2acb64b97600ef4328559` (devel snapshot).
Local checkout: `tmp/starviewer-source-review`. A selected-file reading snapshot is also in `tmp/starviewer-reading-review`.

## What the code establishes

### 1. Reading is a volume job, not a browser request pipeline

`starviewer/src/core/volumereader.cpp`, `VolumeReader::executePixelDataReader`: returns immediately if pixel data is already loaded; builds a file list, chooses a reader, runs it, assigns its output to the Volume, then performs spacing/postprocessing. Progress events do not themselves publish partially loaded volume data to the viewer.

`volumereaderjobfactory.cpp`: a job is shared by requesters of the same volume; concurrent volume jobs have a configurable resource restriction policy. `volumereaderjob.cpp::run` executes reading on the ThreadWeaver job thread. This does NOT establish per-frame parallel decoding, or that more workers would help the two-core laptop.

`q2dviewer.cpp::loadVolumesAsynchronously` attaches dummy inputs while reading. `volumeReaderJobFinished` installs real inputs only after successful completion. Rendering follows via the finished command / setNewVolumes path.

Source: https://github.com/starviewer-medical/starviewer/blob/bfbbe81602549b994ca2acb64b97600ef4328559/starviewer/src/core/q2dviewer.cpp

### 2. Different native readers serve different transfer syntaxes

`volumepixeldatareaderfactory.cpp::getSuitableReader`: default VTK-DCMTK; JPEG2000 (.90/.91) or segmented palette chooses VTK-GDCM unless settings explicitly force a reader. Therefore the DCMTK loop below describes the normal prepared uncompressed route, NOT proof of the JPEG2000 decoder's behavior.

`volumepixeldatareadervtkdcmtk.cpp::read`: passes filenames to the native reader, calls Update(), then exposes its vtkImageData through VolumePixelData.

`vtkdcmtkimagereader.cpp::loadData`: allocates output scalars for the requested extent once, obtains a pointer, iterates source files and increments the destination pointer by frame size. `copyDcmtkImageToBuffer` copies a frame from DCMTK's intermediate representation; type conversion may allocate additional temporary data. This is not zero-copy decoding.

`volumepixeldatareadervtkgdcm.cpp`: calls the GDCM-backed reader and assigns its output. Monochrome data follows the direct imageData output path; color conversions may allocate additional results.

`volumepixeldata.cpp::setData(vtkImageData*)` assigns the VTK object; it does not DeepCopy pixels in that method. Another overload accepting raw bytes explicitly allocates and memcpy's. No global claim that Starviewer never duplicates memory is justified.

Sources:
- https://github.com/starviewer-medical/starviewer/blob/bfbbe81602549b994ca2acb64b97600ef4328559/starviewer/src/core/volumepixeldatareaderfactory.cpp
- https://github.com/starviewer-medical/starviewer/blob/bfbbe81602549b994ca2acb64b97600ef4328559/starviewer/src/core/vtkdcmtkimagereader.cpp

### 3. The inspected MPR path computes planes from a shared input

`extensions/main/mpr2d/qmprextension.cpp::setInput` connects sagittal/coronal vtkImageReslice filters to m_volume->getVtkData(). Outputs become separate one-slice display volumes; the input image metadata list is reused. `updatePlane` sets the reslice axes, output spacing and a plane/slab extent, then calls Update(). It does not generate an entire resampled 3D volume for each plane angle.

`vtkImageReslice` is a native threaded image filter; its plane calculation is a CPU resampling path. This is distinct from uploading an entire scalar volume into a WebGL 3D texture and sampling it in each viewport's shader.

`volumedisplayunit.cpp` uses a custom subclass of vtkImageResliceMapper with streaming enabled and a vtkImageSlice. `vtkimagereslicemapper2.h/.cpp` shows the subclass exposes the standard reslice output and coordinate matrix. This does NOT mean Starviewer avoids graphics entirely: slice display still uses VTK rendering. Full volume rendering in `q3dviewer.cpp` uses vtkSmartVolumeMapper, separate from this MPR path.

During selected plane manipulations, qmprextension.cpp switches interpolation to nearest-neighbor (e.g. lines around 669/771) and returns to cubic after interaction (around 726/845). This changes temporary interpolation, not stored voxel resolution. Copying that UI behavior would require explicit evaluation; the user has rejected visibly degraded display modes.

Sources:
- https://github.com/starviewer-medical/starviewer/blob/bfbbe81602549b994ca2acb64b97600ef4328559/starviewer/src/extensions/main/mpr2d/qmprextension.cpp
- https://github.com/starviewer-medical/starviewer/blob/bfbbe81602549b994ca2acb64b97600ef4328559/starviewer/src/core/volumedisplayunit.cpp
- https://vtk.org/doc/nightly/html/classvtkImageReslice.html

## Comparison with our current legacy path

Our `platform/app/src/utils/orbitalS3ImageLoader.ts` has four bounded image tasks: local object retrieval -> Blob/File -> dicomfile loader -> image-backed volume/cache. The isolated prepared-cache build releases uncompressed source datasets/Blob handles via `.scripts/legacyPreparedImageMemory.ts`, but decoded pixels remain required by the volume. It is incorrect to reintroduce the generic claim that we necessarily retain three complete CPU copies: source-release diagnostics demonstrate one redundant source-file copy is already removed.

`extensions/cornerstone/src/utils/adaptiveVolumeTexture.ts` plus the isolated instrumentation in `.scripts/legacy-rendering-loader.cjs` manage a full 3D texture and incremental uploads. Laptop logs show significant graphics synchronization stalls while source reading continues. Counter elapsed times overlap and cannot be summed into sequential stages.

The inspected Starviewer path avoids browser Blob/File/worker messaging for local native loading, has one volume-oriented native reading job, separates completion from display activation, and calculates plane outputs in the inspected MPR module. Those are architectural differences, not benchmarked performance results.

## Experiments to apply principles without replacing our UI

1. **Separate volume loading from rendering.** Experimental legacy-only switch: hold real viewport/texture activation until volume data is ready, with progress in our existing loading UI. Establish from tracing that the switch actually prevents allocation/upload/expensive panorama or 3D work; hiding canvases alone is insufficient. Measure wall time, peak memory, responsiveness and cancellation against 0.1.7. This isolates overlap/driver contention, but may delay first image and does not by itself reduce the eventual full texture footprint.

2. **Prepared scalar volume instead of prepared DICOM series.** At download/preparation, write lossless stored scalar data and an indexed geometry manifest. Opening reads into the final owned buffer instead of hundreds of DICOM browser objects. Requires a new adapter because the current volume pipeline is image-backed. Native memory ownership and renderer access must be designed explicitly: reading one giant file through HTTP/Blob/arrayBuffer can create another huge copy and negate the benefit. Options to benchmark include bounded native reads / memory mapping with plane service, or direct final-buffer filling where supported. Preserve per-frame geometry, orientation, spacing, signedness, rescale, source identity and validation. A derived cache must be atomically published, cancelable and deleted with its study. First streaming open without cache remains a separate case.

3. **Plane rendering backend with our desktop tools.** A native worker/process owns the source volume, calculates requested planes/slabs, and sends only small outputs plus transforms to our current interface. Avoid a full 3D texture for MPR. Keep measurement geometry in patient coordinates and validate linked crosshairs, oblique planes, intensities, filters, zoom/pan and cancellation. Panorama, curved cross-sections and full skull 3D require explicit additional implementations; they are not automatically solved by three orthogonal planes. Rendering the full-resolution source on CPU is not the old coarse/mobile fallback, but it is a substantial backend change and CPU interaction speed on N2830 is unproven.

Recommended order: a small load-vs-render isolation experiment, then native prepared-volume/plane benchmark outside production UI, then only proven changes into the existing desktop view. No whole-product fork needed.

## Acceptance and limits

- Same source study and same old laptop, cold/warm opening distinguished.
- Measure first useful image AND fully ready interactive volume, not just a nonempty window.
- Record total wall time, peak process/OS memory, graphics wait, active reads, closure and repeated opening. Verify source voxel values and patient-coordinate geometry; do not silently downsample.
- 30–40 seconds is the user's EZ observation and a comparison target, not a promised Starviewer or proposed-backend result.
- Starviewer was not executed or benchmarked on the old laptop. Source inspection cannot establish its speed or Windows 8.1 binary compatibility.
- Starviewer code is GPLv3. This review records principles and code locations; no implementation was copied into our application. Any future code reuse requires dependency/license review.
- Current closure telemetry lacks an initiator reason. Add explicit reason/call-site logging before relying on it to diagnose the reported automatic closure.
