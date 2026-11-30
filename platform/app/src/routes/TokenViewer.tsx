import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useS3Loader } from '../utils/useS3Loader';
import { s3FileService } from '../utils/S3FileService';
import { validateViewerLaunch } from '../utils/viewerLaunch';
import StudyLoadingScreen from '../components/StudyLoadingScreen/StudyLoadingScreen';
import { getViewerOpenTracker } from '@ohif/core/src/constants/orbitalOpenTelemetry';
import { patientCardReturnUrl, returnToPatientCard, setPatientReturnUrl } from '@ohif/core/src/constants/orbitalPatientReturn';

const TokenViewer: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const { loadFromS3, error, progress } = useS3Loader('segmentation/dicomlocal');
  const navigate = useNavigate();
  const [accessError, setAccessError] = useState<string | null>(null);
  const [accessGranted, setAccessGranted] = useState(false);
  const config = (window as any).config || {};
  const disabled = Boolean(config.disableTokenViewer);
  const resolveUrl = config.viewerIntegration?.resolveUrl || '';

  useEffect(() => {
    const controller = new AbortController();
    setAccessError(null);
    setAccessGranted(false);
    setPatientReturnUrl(null);
    const resolve = async () => {
      let httpStatus: number | undefined;
      try {
        if (disabled || !resolveUrl) throw new Error('Открытие из личного кабинета пока не подключено.');
        if (!token) throw new Error('Не указан код доступа к исследованию.');
        s3FileService.clearStudyAccess();
        const response = await fetch(resolveUrl.replace('{token}', encodeURIComponent(token)), {
          credentials: 'include', signal: controller.signal, referrerPolicy: 'no-referrer', cache: 'no-store',
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) {
          httpStatus = response.status;
          if (httpStatus === 401) throw new Error('Войдите в личный кабинет и откройте исследование заново.');
          if (httpStatus === 403) throw new Error('Кабинет отказал в доступе к исследованию.');
          if (httpStatus === 404 || httpStatus === 410) {
            if (new URLSearchParams(window.location.search).get('viewerBackend') === 'cpu') {
              throw new Error('Режим совместимости (CPU) уже включён для этого снимка, но временная ссылка истекла. Вернитесь в карточку пациента и откройте исследование заново.');
            }
            throw new Error('Ссылка на исследование больше не действует. Откройте исследование заново из личного кабинета.');
          }
          throw new Error('Не удалось получить доступ к исследованию из личного кабинета.');
        }
        const launch = validateViewerLaunch(await response.json());
        if (controller.signal.aborted) return;
        s3FileService.setStudyAccess(launch.s3Prefix, launch.access.resources, launch.access.expiresAt);
        setAccessGranted(true);
        await loadFromS3(launch.s3Prefix, {
          sourceVersion: launch.sourceVersion,
          patientReturnUrl: patientCardReturnUrl(launch.s3Prefix, resolveUrl, window.location.href),
          // Back must skip the short-lived launch URL once the study is open.
          replaceHistoryEntry: true,
          signal: controller.signal,
        });
      } catch (failure: any) {
        if (controller.signal.aborted || failure?.name === 'AbortError') return;
        getViewerOpenTracker()?.fail('access-or-index-error', httpStatus);
        setAccessError(failure?.message || 'Ошибка доступа к исследованию');
      }
    };
    resolve();
    return () => controller.abort();
  }, [token, disabled, resolveUrl, loadFromS3]);

  const message = accessError || error;
  return (
    <StudyLoadingScreen accessGranted={accessGranted} progress={progress} error={message} onBack={() => {
      if (!returnToPatientCard(url => window.location.replace(url))) navigate('/', { replace: true });
    }} />
  );
};
export default TokenViewer;
