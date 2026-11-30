import React, { memo, useEffect, useState } from 'react';
import { ViewportActionCorners, IconPresentationProvider, ToolButton } from '@ohif/ui-next';
import { useSystem } from '@ohif/core';
import { Toolbar } from '@ohif/extension-default/src/Toolbar/Toolbar';
import { ButtonLocation } from '@ohif/core/src/services/ToolBarService/ToolbarService';
import { useViewportHover } from '../hooks';

export type OHIFViewportActionCornersProps = {
  viewportId: string;
};

const CORNER_SECTIONS = [
  {
    key: 'topMiddle',
    Container: ViewportActionCorners.TopMiddle,
    buttonSection: 'viewportActionMenu.topMiddle',
    location: ButtonLocation.TopMiddle,
  },
  {
    key: 'topRight',
    Container: ViewportActionCorners.TopRight,
    buttonSection: 'viewportActionMenu.topRight',
    location: ButtonLocation.TopRight,
  },
  {
    key: 'leftMiddle',
    Container: ViewportActionCorners.LeftMiddle,
    buttonSection: 'viewportActionMenu.leftMiddle',
    location: ButtonLocation.LeftMiddle,
  },
  {
    key: 'rightMiddle',
    Container: ViewportActionCorners.RightMiddle,
    buttonSection: 'viewportActionMenu.rightMiddle',
    location: ButtonLocation.RightMiddle,
  },
  {
    key: 'bottomLeft',
    Container: ViewportActionCorners.BottomLeft,
    buttonSection: 'viewportActionMenu.bottomLeft',
    location: ButtonLocation.BottomLeft,
  },
  {
    key: 'bottomMiddle',
    Container: ViewportActionCorners.BottomMiddle,
    buttonSection: 'viewportActionMenu.bottomMiddle',
    location: ButtonLocation.BottomMiddle,
  },
  {
    key: 'bottomRight',
    Container: ViewportActionCorners.BottomRight,
    buttonSection: 'viewportActionMenu.bottomRight',
    location: ButtonLocation.BottomRight,
  },
] as const;

function getNonEmptyCornerKeys(toolbarService: any): string[] {
  return CORNER_SECTIONS.filter(
    ({ buttonSection }) => toolbarService.getButtonSection(buttonSection)?.filter(Boolean)?.length > 0
  ).map(({ key }) => key);
}

function OHIFViewportActionCornersComponent({ viewportId }: OHIFViewportActionCornersProps) {
  const { servicesManager } = useSystem();
  const { toolbarService } = servicesManager.services;
  // Use the viewport hover hook to track if viewport is hovered or active
  const { isHovered, isActive } = useViewportHover(viewportId);
  const [activeCorners, setActiveCorners] = useState<string[]>(() =>
    getNonEmptyCornerKeys(toolbarService)
  );

  useEffect(() => {
    const syncCorners = () => {
      const next = getNonEmptyCornerKeys(toolbarService);
      setActiveCorners(prev =>
        prev.length === next.length && prev.every((key, i) => key === next[i]) ? prev : next
      );
    };
    syncCorners();
    const sub = toolbarService.subscribe(toolbarService.EVENTS.TOOL_BAR_MODIFIED, syncCorners);
    return () => sub.unsubscribe();
  }, [toolbarService]);

  const shouldShowCorners = (isHovered || isActive) && activeCorners.length > 0;

  if (!shouldShowCorners) {
    return null;
  }

  return (
    <IconPresentationProvider
      size="medium"
      IconContainer={ToolButton}
      containerProps={{
        size: 'tiny',
        className: 'font-normal text-primary hover:bg-primary/25',
      }}
    >
      <ViewportActionCorners.Container>
        {CORNER_SECTIONS.map(({ key, Container, buttonSection, location }) =>
          activeCorners.includes(key) ? (
            <Container key={key}>
              <Toolbar
                buttonSection={buttonSection}
                viewportId={viewportId}
                location={location}
              />
            </Container>
          ) : null
        )}
      </ViewportActionCorners.Container>
    </IconPresentationProvider>
  );
}

const OHIFViewportActionCorners = memo(OHIFViewportActionCornersComponent);

export default OHIFViewportActionCorners;
