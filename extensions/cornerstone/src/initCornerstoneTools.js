import {
  PanTool,
  WindowLevelTool,
  StackScrollTool,
  ZoomTool,
  LengthTool,
  AngleTool,
  MagnifyTool,
  init,
  addTool,
  annotation,
  ReferenceLinesTool,
  TrackballRotateTool,
  AdvancedMagnifyTool,
  OrientationMarkerTool,
  WindowLevelRegionTool,
} from '@cornerstonejs/tools';

import CalibrationLineTool from './tools/CalibrationLineTool';
import ImageOverlayViewerTool from './tools/ImageOverlayViewerTool';
import VolumeRotateMouseWheelTool from './tools/VolumeRotateMouseWheelTool';
import DentalImplantTool from './tools/DentalImplantTool';
import CrosshairsTool from './tools/DentalCrosshairsTool';
import DentalMagnifyTool from './tools/DentalMagnifyTool';
import DentalWindowLevelTool from './tools/DentalWindowLevelTool';
import { dentalMeasurementTools } from './tools/DentalMeasurementTools';

export default function initCornerstoneTools(configuration = {}) {
  CrosshairsTool.isAnnotation = false;
  ReferenceLinesTool.isAnnotation = false;
  AdvancedMagnifyTool.isAnnotation = false;

  init({
    computeWorker: {
      autoTerminateOnIdle: {
        enabled: true,
        idleTimeThreshold: 5000,
      },
    },
  });
  addTool(PanTool);
  addTool(WindowLevelTool);
  addTool(StackScrollTool);
  addTool(ZoomTool);
  addTool(LengthTool);
  addTool(AngleTool);
  addTool(MagnifyTool);
  addTool(CrosshairsTool);
  addTool(DentalMagnifyTool);
  addTool(DentalWindowLevelTool);
  addTool(ReferenceLinesTool);

  addTool(ReferenceLinesTool, { name: 'ReferenceLinesSagittal' });
  addTool(ReferenceLinesTool, { name: 'ReferenceLinesCoronal' });
  addTool(DentalImplantTool);
  dentalMeasurementTools.forEach(Tool => addTool(Tool));

  addTool(CalibrationLineTool);
  addTool(TrackballRotateTool);
  addTool(ImageOverlayViewerTool);
  addTool(AdvancedMagnifyTool);
  addTool(OrientationMarkerTool);
  addTool(WindowLevelRegionTool);
  addTool(VolumeRotateMouseWheelTool);
  // Modify annotation tools to use dashed lines on SR
  const annotationStyle = {
    textBoxFontSize: '15px',
    lineWidth: '1.5',
  };

  const defaultStyles = annotation.config.style.getDefaultToolStyles();
  annotation.config.style.setDefaultToolStyles({
    global: {
      ...defaultStyles.global,
      ...annotationStyle,
    },
  });
}

const toolNames = {
  Pan: PanTool.toolName,
  ArrowAnnotate: 'ArrowAnnotate',
  WindowLevel: WindowLevelTool.toolName,
  StackScroll: StackScrollTool.toolName,
  Zoom: ZoomTool.toolName,
  VolumeRotate: 'VolumeRotate',
  MipJumpToClick: 'MIPJumpToClick',
  Length: LengthTool.toolName,
  DragProbe: 'DragProbe',
  Probe: 'Probe',
  RectangleROI: 'RectangleROI',
  RectangleROIThreshold: 'RectangleROIThreshold',
  EllipticalROI: 'EllipticalROI',
  CircleROI: 'CircleROI',
  Bidirectional: 'Bidirectional',
  Angle: AngleTool.toolName,
  CobbAngle: 'CobbAngle',
  Magnify: MagnifyTool.toolName,
  Crosshairs: CrosshairsTool.toolName,
  Brush: 'Brush',
  PaintFill: 'PaintFill',
  ReferenceLines: ReferenceLinesTool.toolName,
  CalibrationLine: CalibrationLineTool.toolName,
  TrackballRotateTool: TrackballRotateTool.toolName,
  CircleScissors: 'CircleScissors',
  RectangleScissors: 'RectangleScissors',
  SphereScissors: 'SphereScissors',
  ImageOverlayViewer: ImageOverlayViewerTool.toolName,
  AdvancedMagnify: AdvancedMagnifyTool.toolName,
  UltrasoundDirectional: 'UltrasoundDirectional',
  UltrasoundAnnotation: 'UltrasoundPleuraBLine',
  SplineROI: 'SplineROI',
  LivewireContour: 'LivewireContour',
  PlanarFreehandROI: 'PlanarFreehandROI',
  OrientationMarker: OrientationMarkerTool.toolName,
  WindowLevelRegion: WindowLevelRegionTool.toolName,
  PlanarFreehandContourSegmentation: 'PlanarFreehandContourSegmentation',
  SegmentBidirectional: 'SegmentBidirectional',
  SegmentSelect: 'SegmentSelect',
  SegmentLabel: 'SegmentLabel',
  LabelmapSlicePropagation: 'LabelmapSlicePropagation',
  MarkerLabelmap: 'MarkerLabelmap',
  RegionSegmentPlus: 'RegionSegmentPlus',
  LivewireContourSegmentation: 'LivewireContourSegmentation',
  SculptorTool: 'SculptorTool',
  SplineContourSegmentation: 'SplineContourSegmentation',
  LabelMapEditWithContourTool: 'LabelMapEditWithContourTool',
  ScaleOverlay: 'ScaleOverlay',
  CenterCross: 'CenterCross',
  VerticalScaleOverlay: 'VerticalScaleOverlay',
  FocalPointCross: 'FocalPointCross',
  VolumeRotateMouseWheel: VolumeRotateMouseWheelTool.toolName,
  DentalImplant: DentalImplantTool.toolName,
  DentalMagnify: DentalMagnifyTool.toolName,
  DentalWindowLevel: DentalWindowLevelTool.toolName,
};

export { toolNames };
