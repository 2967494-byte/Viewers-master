import {
  ensureDecodeWorkers,
  installDecodeWorkerLifecycle,
  releaseDecodeWorkers,
} from './releaseDecodeWorkers';
import { EVENTS, eventTarget } from '@cornerstonejs/core';

jest.mock('@cornerstonejs/core', () => ({
  EVENTS: {
    IMAGE_VOLUME_LOADING_COMPLETED: 'IMAGE_VOLUME_LOADING_COMPLETED',
    VOLUME_LOADED: 'VOLUME_LOADED',
  },
  eventTarget: new EventTarget(),
  getWebWorkerManager: jest.fn(),
}));

describe('releaseDecodeWorkers', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not terminate workers while processing or loadCounters are non-zero', () => {
    const manager = {
      workerRegistry: {
        dicomImageLoader: {
          processing: true,
          loadCounters: [0, 0],
          instances: [{}, {}],
        },
      },
      terminate: jest.fn(),
    };
    expect(releaseDecodeWorkers(manager)).toBe(false);
    expect(manager.terminate).not.toHaveBeenCalled();

    manager.workerRegistry.dicomImageLoader.processing = false;
    manager.workerRegistry.dicomImageLoader.loadCounters = [0, 1];
    expect(releaseDecodeWorkers(manager)).toBe(false);
    expect(manager.terminate).not.toHaveBeenCalled();
  });

  it('terminates idle workers and skips when already terminated', () => {
    const manager = {
      workerRegistry: {
        dicomImageLoader: {
          processing: false,
          loadCounters: [0, 0],
          instances: [{}, {}],
        },
      },
      terminate: jest.fn(() => {
        manager.workerRegistry.dicomImageLoader.instances = [null as any, null as any];
      }),
    };
    expect(releaseDecodeWorkers(manager)).toBe(true);
    expect(manager.terminate).toHaveBeenCalledWith('dicomImageLoader');
    expect(releaseDecodeWorkers(manager)).toBe(false);
  });

  it('ensureDecodeWorkers re-registers when slots are null or below minWorkers', () => {
    const workerFn = jest.fn();
    const manager = {
      workerRegistry: {
        dicomImageLoader: {
          workerFn,
          processing: false,
          loadCounters: [0, 0],
          instances: [null, null],
        },
      },
      registerWorker: jest.fn(),
    };

    expect(ensureDecodeWorkers(undefined, manager)).toBe(true);
    expect(manager.registerWorker).toHaveBeenCalledWith('dicomImageLoader', workerFn, {
      maxWorkerInstances: 2,
      overwrite: true,
    });

    manager.registerWorker.mockClear();
    manager.workerRegistry.dicomImageLoader.instances = [{}, {}] as any[];
    expect(ensureDecodeWorkers(2, manager)).toBe(false);
    expect(ensureDecodeWorkers(3, manager)).toBe(true);
    expect(manager.registerWorker).toHaveBeenCalledWith('dicomImageLoader', workerFn, {
      maxWorkerInstances: 3,
      overwrite: true,
    });
  });

  it('schedules idle release after volume load completes and cancels on new volume or study release', () => {
    const core = require('@cornerstonejs/core');
    const workerFn = jest.fn();
    const manager = {
      workerRegistry: {
        dicomImageLoader: {
          workerFn,
          processing: false,
          loadCounters: [0],
          instances: [{}],
        },
      },
      terminate: jest.fn(() => {
        manager.workerRegistry.dicomImageLoader.instances = [null as any];
      }),
      registerWorker: jest.fn(() => {
        manager.workerRegistry.dicomImageLoader.instances = [{}];
      }),
    };
    core.getWebWorkerManager.mockReturnValue(manager);

    const cleanup = installDecodeWorkerLifecycle(5000);
    eventTarget.dispatchEvent(new Event(EVENTS.IMAGE_VOLUME_LOADING_COMPLETED));
    jest.advanceTimersByTime(3000);
    expect(manager.terminate).not.toHaveBeenCalled();

    eventTarget.dispatchEvent(new Event(EVENTS.VOLUME_LOADED));
    jest.advanceTimersByTime(5000);
    expect(manager.terminate).not.toHaveBeenCalled();

    eventTarget.dispatchEvent(new Event(EVENTS.IMAGE_VOLUME_LOADING_COMPLETED));
    jest.advanceTimersByTime(5000);
    expect(manager.terminate).toHaveBeenCalledTimes(1);

    eventTarget.dispatchEvent(new Event(EVENTS.VOLUME_LOADED));
    expect(manager.registerWorker).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('orbital:release-study-resources'));
    expect(manager.terminate).toHaveBeenCalledTimes(2);
    cleanup();
  });
});
