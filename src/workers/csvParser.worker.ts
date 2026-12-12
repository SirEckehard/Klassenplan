// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import Papa from 'papaparse';
import { normalizeCsvHeader } from '@/utils/data/csvNormalization';
import { stripCsvPreamble } from '@/utils/csv/csvPreamble';

/**
 * One worker instance handles exactly one parse and closes afterwards, so no
 * request ids are needed. Cancellation is done by terminating the worker from
 * the client — see `parseWithWorker` in `utils/csv/csvRecords`.
 */
type CsvWorkerRequest = {
  type: 'parse';
  payload: { file: File; previewRows?: number; encoding?: string };
};

type CsvWorkerResponse =
  | { type: 'complete'; payload: Papa.ParseResult<Record<string, unknown>> }
  | { type: 'error'; payload: { message: string } };

const postError = (message: string): void => {
  postMessage({
    type: 'error',
    payload: { message },
  } satisfies CsvWorkerResponse);
};

const handleParse = (
  file: File,
  previewRows?: number,
  encoding?: string,
): void => {
  try {
    Papa.parse<Record<string, unknown>, File>(file, {
      worker: false,
      header: true,
      skipEmptyLines: true,
      preview: previewRows,
      encoding,
      transformHeader: normalizeCsvHeader,
      beforeFirstChunk: stripCsvPreamble,
      complete: (results) => {
        postMessage({
          type: 'complete',
          payload: results,
        } satisfies CsvWorkerResponse);
        close();
      },
      error: (error: unknown) => {
        const message =
          error instanceof Error
            ? error.message
            : 'CSV worker encountered an unknown error';
        postError(message);
        close();
      },
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'CSV worker failed to start parsing';
    postError(message);
    close();
  }
};

addEventListener('message', (event: MessageEvent<CsvWorkerRequest>) => {
  const data = event.data;
  if (data?.type !== 'parse') return;

  handleParse(
    data.payload.file,
    data.payload.previewRows,
    data.payload.encoding,
  );
});
