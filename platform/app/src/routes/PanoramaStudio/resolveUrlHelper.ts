export function isManualPanoramaRequested(search: string): boolean {
  return new URLSearchParams(search || '').get('manual') === '1';
}

export function resolvePanoramaEditorUrl(config: any, token: string): string {
  const encodedToken = encodeURIComponent(token);
  const configured = config?.viewerIntegration?.panoResolveUrl;
  if (typeof configured === 'string' && configured.trim()) {
    return configured.includes('{token}')
      ? configured.replace('{token}', encodedToken)
      : `${configured.replace(/\/$/, '')}/${encodedToken}`;
  }

  const viewerResolveUrl = config?.viewerIntegration?.resolveUrl;
  if (typeof viewerResolveUrl === 'string' && viewerResolveUrl.trim()) {
    try {
      const origin = new URL(
        viewerResolveUrl.replace('{token}', 'token'),
        typeof window !== 'undefined' ? window.location.origin : 'https://admin.orbital3d.ru'
      ).origin;
      return `${origin}/panorama/editor/resolve/${encodedToken}`;
    } catch {
      // Fall back to relative same-origin path below.
    }
  }

  return `/panorama/editor/resolve/${encodedToken}`;
}
