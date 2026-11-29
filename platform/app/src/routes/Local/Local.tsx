import React, { useEffect, useRef, useState } from 'react';
import classnames from 'classnames';
import { useNavigate } from 'react-router-dom';
import { DicomMetadataStore, MODULE_TYPES, useSystem } from '@ohif/core';
import { Typography } from '@ohif/ui';
import Dropzone from 'react-dropzone';

import filesToStudies from './filesToStudies';
import { extensionManager } from '../../App';
import { Button, Icons, useModal } from '@ohif/ui-next';
import S3BrowseModal from '../../components/S3BrowseModal/S3BrowseModal';
import S3ProgressModal from '../../components/S3ProgressModal/S3ProgressModal';
import { s3FileService } from '../../utils/S3FileService';
import { useS3Loader } from '../../utils/useS3Loader';
import { setPatientReturnUrl } from '@ohif/core/src/constants/orbitalPatientReturn';
import { isLocalPreparedStudy } from '../../utils/localPreparedStudy';

const getLoadButton = (onDrop, text, isDir) => {
  return (
    <Dropzone
      onDrop={onDrop}
      noDrag
    >
      {({ getRootProps, getInputProps }) => (
        <div {...getRootProps()}>
          <Button
            variant="default"
            className="min-w-32 bg-purple-600 hover:bg-purple-700 text-white border-none shadow-md transition-all active:scale-95"
            disabled={false}
            onClick={() => {}}
          >
            {text}
            {isDir ? (
              <input
                {...getInputProps()}
                webkitdirectory="true"
                mozdirectory="true"
                style={{ display: 'none' }}
              />
            ) : (
              <input
                {...getInputProps()}
                style={{ display: 'none' }}
              />
            )}
          </Button>
        </div>
      )}
    </Dropzone>
  );
};

type LocalProps = {
  modePath: string;
};

function Local({ modePath }: LocalProps) {
  const { servicesManager } = useSystem();
  const { customizationService } = servicesManager.services;
  const navigate = useNavigate();
  const { show, hide } = useModal();
  const dropzoneRef = useRef();
  const [dropInitiated, setDropInitiated] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const appConfig = (window as any).config || {};
  const nativeFolder = isLocalPreparedStudy(appConfig, location.hostname) &&
    typeof (window as any).orbitalNativeStudy?.openFolder === 'function';
  const openNativeFolder = async () => {
    setNativeError(null);
    setDropInitiated(true);
    try { await (window as any).orbitalNativeStudy.openFolder(); }
    catch (error) { setNativeError(String(error.message || error)); }
    finally { setDropInitiated(false); }
  };
  // Only hideCloudStorage gates the button (standaloneMode may still enable S3 speed tests).
  const hideCloudStorage = Boolean(appConfig.hideCloudStorage);

  const LoadingIndicatorProgress = customizationService.getCustomization(
    'ui.loadingIndicatorProgress'
  );

  // Initializing the dicom local dataSource
  const dataSourceModules = extensionManager.modules[MODULE_TYPES.DATA_SOURCE];
  const localDataSources = dataSourceModules.reduce((acc, curr) => {
    const mods = [];
    curr.module.forEach(mod => {
      if (mod.type === 'localApi') {
        mods.push(mod);
      }
    });
    return acc.concat(mods);
  }, []);

  const firstLocalDataSource = localDataSources[0];
  const dataSource = firstLocalDataSource.createDataSource({});

  const microscopyExtensionLoaded = extensionManager.registeredExtensionIds.includes(
    '@ohif/extension-dicom-microscopy'
  );

  const onDrop = async acceptedFiles => {
    if (nativeFolder) { await openNativeFolder(); return; }
    setPatientReturnUrl(null);
    const studies = await filesToStudies(acceptedFiles, dataSource);

    const query = new URLSearchParams();

    if (microscopyExtensionLoaded) {
      const smStudies = studies.filter(id => {
        const study = DicomMetadataStore.getStudy(id);
        return (
          study.series.findIndex(s => s.Modality === 'SM' || s.instances[0].Modality === 'SM') >= 0
        );
      });

      if (smStudies.length > 0) {
        smStudies.forEach(id => query.append('StudyInstanceUIDs', id));
        modePath = 'microscopy';
      }
    }

    studies.filter(id => id).forEach(id => query.append('StudyInstanceUIDs', id));
    navigate(`/${modePath}?${decodeURIComponent(query.toString())}`);
  };

  const { loadFromS3, loading: s3Loading, error: s3Error, setError: setS3Error, progress: s3Progress } =
    useS3Loader(modePath);

  useEffect(() => {
    if (s3Error) {
      setDropInitiated(false);
    }
  }, [s3Error]);

  const handleS3StreamLoad = async (prefix: string) => {
    hide(); // Закрываем окно браузера S3
    setS3Error(null);
    setDropInitiated(true);
    loadFromS3(prefix);
  };

  const handleS3Load = () => {
    show({
      content: S3BrowseModal,
      title: 'Orbital3D S3 Explorer',
      contentProps: {
        onConfirm: handleS3StreamLoad,
        hide: hide,
      },
    });
  };

  useEffect(() => {
    document.body.classList.add('bg-white');
    return () => {
      document.body.classList.remove('bg-white');
    };
  }, []);

  return (
    <Dropzone
      ref={dropzoneRef}
      onDrop={acceptedFiles => {
        setDropInitiated(true);
        onDrop(acceptedFiles);
      }}
      noDrag
    >
      {({ getRootProps }) => (
        <div
          {...getRootProps()}
          style={{ width: '100%', height: '100%', backgroundColor: 'white' }}
        >
          <div className="flex h-screen w-screen items-center justify-center p-4" style={{ backgroundColor: 'white' }}>
            <div
              className="mx-auto space-y-4 rounded-2xl py-16 px-16 drop-shadow-2xl border-2 border-dashed border-purple-500/30 transition-all duration-500"
              style={{
                backgroundColor: 'white',
                boxShadow: '0 10px 40px rgba(147, 51, 234, 0.15)'
              }}
            >
              <div className="space-y-4 text-center">
                <div className="flex justify-center mb-6">
                </div>
                {dropInitiated ? (
                  <div className="flex flex-col items-center justify-center gap-4">
                     <div className="flex flex-col items-center justify-center gap-2">
                        <div className="text-purple-600 font-bold text-2xl mb-2" id="indexing-progress">
                           {/* Сюда будем выводить прогресс через DOM для скорости */}
                           {s3Loading ? s3Progress.text : 'Инициализация...'}
                        </div>
                        <div className="w-64 bg-gray-100 rounded-full h-2 overflow-hidden border border-purple-100">
                           <div id="indexing-bar" className="bg-purple-500 h-full w-0 transition-all duration-300" style={s3Loading ? { width: `${s3Progress.percent}%` } : undefined}></div>
                        </div>
                     </div>
                     <p className="text-gray-400 text-sm italic">
                        Подготовка DICOM объектов...
                     </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <Typography variant="h4" className="text-purple-600 font-bold tracking-tight" component="h1">
                      Orbital3D Viewer
                    </Typography>
                    <p className="text-gray-600 text-lg font-medium">
                      {nativeFolder ? 'Выберите папку DICOM для открытия исследования' : <>Перетащите DICOM файлы сюда <br />для локальной загрузки</>}
                    </p>
                    <p className="text-gray-400 text-xs uppercase tracking-widest font-bold">
                      или выберите источник ниже
                    </p>
                  </div>
                )}
              </div>
              {!dropInitiated && (
                <div className="flex justify-center flex-wrap gap-4 pt-8">
                  {nativeFolder ? <Button data-testid="native-open-folder" onClick={openNativeFolder}
                    className="min-w-32 bg-purple-600 hover:bg-purple-700 text-white">Локальная папка</Button> : <>
                    {getLoadButton(onDrop, 'Локальные файлы', false)}
                    {getLoadButton(onDrop, 'Локальная папка', true)}
                  </>}
                  {!nativeFolder && !hideCloudStorage && (
                    <Button
                      variant="default"
                      className="min-w-32 bg-blue-600 hover:bg-blue-700 text-white border-none shadow-md shadow-blue-500/20 active:scale-95 transition-all"
                      onClick={handleS3Load}
                    >
                      Загрузить из S3
                    </Button>
                  )}
                </div>
              )}
              {(s3Error || nativeError) && !dropInitiated && (
                <p className="text-center text-sm text-red-500 mt-4 px-4 break-words">
                  {nativeError || s3Error}
                </p>
              )}
              {!dropInitiated && (
                <p className="text-center text-[10px] text-gray-400 mt-8 font-medium italic opacity-50 uppercase tracking-widest">
                  Данные обрабатываются локально и не передаются на сервер
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </Dropzone>
  );
}

export default Local;
