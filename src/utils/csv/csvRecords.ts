// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Reading a CSV file into records: in a worker of its own where the browser and
 * the file's size call for one, otherwise here, and in either case cancelable.
 * Two failures of the worker switch it off for the rest of the session.
 */
import Papa from 'papaparse';
import { logDebug, logWarn } from '@/utils';
import { normalizeCsvHeader } from '@/utils/data/csvNormalization';
import { sniffCsvEncoding, type CsvEncoding } from '@/utils/csv/csvEncoding';
import { stripCsvPreamble } from '@/utils/csv/csvPreamble';
import type { CsvParseResult } from '@/utils/csv/csvTypes';

type NavigatorWithUAData = Navigator & {
  userAgentData?: { brands?: Array<{ brand: string; version: string }> };
};

const CSV_WORKER_MIN_CHROME_VERSION = 125;
// Only enable workers for larger files to avoid overhead for tiny CSVs (~40KB ≈ 400-600 rows)
const CSV_WORKER_SIZE_THRESHOLD_BYTES = 40_000;
const CSV_WORKER_CONTEXT = 'csvWorker';
const CSV_WORKER_TIMEOUT_MS = 12_000;
const CSV_WORKER_FAILURE_DISABLE_THRESHOLD = 2;
let cachedWorkerSupport: boolean | null = null;
let workerFailureCount = 0;
let workerPermanentlyDisabled = false;

const getTimeoutError = (): Error => {
  const error = new Error('CSV worker timed out');
  error.name = 'TimeoutError';
  return error;
};

const getAbortError = (): Error => {
  try {
    return new DOMException('Parsing aborted', 'AbortError');
  } catch {
    return Object.assign(new Error('Parsing aborted'), { name: 'AbortError' });
  }
};

const getChromeMajorVersion = (): number | null => {
  if (typeof navigator === 'undefined') return null;

  const uaData = (navigator as NavigatorWithUAData).userAgentData;

  const brandVersion =
    uaData?.brands?.find((brand) => /Chrom(e|ium)/i.test(brand.brand))
      ?.version ?? null;
  if (brandVersion) {
    const parsed = Number.parseInt(brandVersion.split('.')[0] ?? '', 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  const ua = navigator.userAgent || '';
  const match = ua.match(/Chrom(e|ium)\/(\d+)/i);
  if (match?.[2]) {
    const parsed = Number.parseInt(match[2], 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return null;
};

const isAbortOrTimeoutError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const maybeError = error as { name?: string };
  return maybeError.name === 'AbortError' || maybeError.name === 'TimeoutError';
};

const resetWorkerFailureState = (): void => {
  if (!workerPermanentlyDisabled) {
    workerFailureCount = 0;
  }
};

const markWorkerFailure = (error: unknown): void => {
  if (workerPermanentlyDisabled) return;

  workerFailureCount += 1;
  if (workerFailureCount >= CSV_WORKER_FAILURE_DISABLE_THRESHOLD) {
    workerPermanentlyDisabled = true;
    logWarn(
      'CSV worker permanently disabled after repeated failures',
      { failureCount: workerFailureCount, error },
      CSV_WORKER_CONTEXT,
    );
  }
};

const isCsvWorkerEnabled = (): boolean => {
  if (workerPermanentlyDisabled) {
    logDebug(
      'CSV worker disabled after repeated failures',
      { failureCount: workerFailureCount },
      CSV_WORKER_CONTEXT,
    );
    return false;
  }
  return true;
};

export const resetCsvWorkerStateForTests = (): void => {
  if (process.env.NODE_ENV !== 'test') return;
  cachedWorkerSupport = null;
  workerFailureCount = 0;
  workerPermanentlyDisabled = false;
};

const hasModuleWorkerSupport = (): boolean => {
  if (cachedWorkerSupport !== null) {
    return cachedWorkerSupport;
  }

  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    cachedWorkerSupport = false;
    return cachedWorkerSupport;
  }

  const chromeVersion = getChromeMajorVersion();
  if (chromeVersion && chromeVersion < CSV_WORKER_MIN_CHROME_VERSION) {
    logDebug(
      'CSV worker disabled for Chrome version guard',
      { chromeVersion },
      CSV_WORKER_CONTEXT,
    );
    cachedWorkerSupport = false;
    return cachedWorkerSupport;
  }

  try {
    const blob = new Blob(['self.onmessage = () => {};'], {
      type: 'application/javascript',
    });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url, {
      type: 'module',
      name: 'csv-worker-probe',
    });
    worker.terminate();
    URL.revokeObjectURL(url);
    cachedWorkerSupport = true;
  } catch (error) {
    logWarn(
      'CSV worker probe failed, falling back to main thread',
      { error },
      CSV_WORKER_CONTEXT,
    );
    cachedWorkerSupport = false;
  }

  return cachedWorkerSupport;
};

export const shouldUseCsvWorker = (file?: File): boolean => {
  if (!isCsvWorkerEnabled()) {
    return false;
  }
  if (!file) return false;
  if (file.size < CSV_WORKER_SIZE_THRESHOLD_BYTES) {
    return false;
  }
  return hasModuleWorkerSupport();
};

const parseWithWorker = (
  file: File,
  options: {
    previewRows?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
    encoding?: CsvEncoding;
  },
): Promise<CsvParseResult> =>
  new Promise((resolve, reject) => {
    try {
      const worker = new Worker(
        new URL('../../workers/csvParser.worker.ts', import.meta.url),
        {
          type: 'module',
          name: 'csv-parser',
        },
      );

      const timeoutId = setTimeout(() => {
        worker.terminate();
        reject(getTimeoutError());
      }, options.timeoutMs ?? CSV_WORKER_TIMEOUT_MS);

      const cleanup = (): void => {
        clearTimeout(timeoutId);
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        if (options.signal) {
          options.signal.removeEventListener('abort', handleAbort);
        }
        worker.terminate();
      };

      const handleMessage = (event: MessageEvent): void => {
        const data = event.data as
          | { type: 'complete'; payload: CsvParseResult }
          | { type: 'error'; payload?: { message?: string } };

        if (data?.type === 'complete') {
          cleanup();
          resolve(data.payload);
          return;
        }

        if (data?.type === 'error') {
          cleanup();
          reject(new Error(data.payload?.message ?? 'CSV worker error'));
        }
      };

      const handleError = (event: ErrorEvent): void => {
        cleanup();
        reject(event.error ?? new Error(event.message ?? 'CSV worker failed'));
      };

      const handleAbort = (): void => {
        // `cleanup` terminates the worker, which stops the parse immediately —
        // a cancel message would never be processed before termination.
        cleanup();
        reject(getAbortError());
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);
      if (options.signal) {
        if (options.signal.aborted) {
          handleAbort();
          return;
        }
        options.signal.addEventListener('abort', handleAbort);
      }

      worker.postMessage({
        type: 'parse',
        payload: {
          file,
          previewRows: options.previewRows,
          encoding: options.encoding,
        },
      });
    } catch (error) {
      reject(
        error instanceof Error
          ? error
          : new Error('CSV worker could not be started'),
      );
    }
  });

const parseInline = (
  file: File,
  options: {
    previewRows?: number;
    signal?: AbortSignal;
    encoding?: CsvEncoding;
  },
): Promise<CsvParseResult> =>
  new Promise((resolve, reject) => {
    let aborted = false;

    const abortParsing = (): void => {
      const abortFn = (Papa as unknown as { abort?: () => void }).abort;
      if (typeof abortFn === 'function') {
        abortFn();
      }
    };

    const cleanup = (): void => {
      if (options.signal) {
        options.signal.removeEventListener('abort', handleAbort);
      }
    };

    const handleAbort = (): void => {
      aborted = true;
      abortParsing();
      cleanup();
      reject(getAbortError());
    };

    Papa.parse<Record<string, unknown>, File>(file, {
      worker: false,
      header: true,
      skipEmptyLines: true,
      preview: options.previewRows,
      encoding: options.encoding,
      transformHeader: normalizeCsvHeader,
      beforeFirstChunk: stripCsvPreamble,
      complete: (result) => {
        cleanup();
        if (!aborted) {
          resolve(result);
        }
      },
      error: (error) => {
        cleanup();
        reject(error);
      },
    });

    if (options.signal) {
      if (options.signal.aborted) {
        handleAbort();
        return;
      }
      options.signal.addEventListener('abort', handleAbort);
    }
  });

export type ParseCsvOptions = {
  useWorker?: boolean;
  previewRows?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Skips the sniffing step when the caller already determined the encoding. */
  encoding?: CsvEncoding;
};

export const parseCsvRecords = async (
  file: File,
  options: ParseCsvOptions = {},
): Promise<CsvParseResult> => {
  const requestedWorker = options.useWorker ?? shouldUseCsvWorker(file);
  const encoding = options.encoding ?? (await sniffCsvEncoding(file));
  const preferWorker = requestedWorker && isCsvWorkerEnabled();

  if (preferWorker) {
    if (!hasModuleWorkerSupport()) {
      logDebug(
        'CSV worker skipped because runtime does not support module workers',
        undefined,
        CSV_WORKER_CONTEXT,
      );
    } else {
      try {
        const result = await parseWithWorker(file, {
          previewRows: options.previewRows,
          signal: options.signal,
          timeoutMs: options.timeoutMs,
          encoding,
        });
        resetWorkerFailureState();
        return result;
      } catch (error) {
        if (isAbortOrTimeoutError(error)) {
          throw error;
        }
        markWorkerFailure(error);
        logWarn(
          'CSV worker parsing failed, falling back to main thread',
          { error },
          CSV_WORKER_CONTEXT,
        );
      }
    }
  }

  return parseInline(file, {
    previewRows: options.previewRows,
    signal: options.signal,
    encoding,
  });
};
