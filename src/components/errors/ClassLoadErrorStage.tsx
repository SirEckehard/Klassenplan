// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowClockwiseIcon } from '@phosphor-icons/react';
import WorkspaceErrorStage from '@/components/errors/WorkspaceErrorStage';
import { retryClassLoad } from '@/hooks/persistence/classLoadStatus';
import { cardSurfaceClass, logError, primaryButtonClass } from '@/utils';

/**
 * In place of a layer while the classes could not be read: the classes are
 * still stored, so neither the first screen nor an empty class may stand
 * here — both would say they are gone.
 */
export default function ClassLoadErrorStage() {
  const { t } = useTranslation(['generator', 'common']);
  const [isBusy, setIsBusy] = React.useState(false);

  const handleRetry = () => {
    setIsBusy(true);
    retryClassLoad()
      .catch((error: unknown) => {
        logError(
          'Loading the classes again failed',
          { error },
          'ClassLoadErrorStage',
        );
      })
      .finally(() => setIsBusy(false));
  };

  return (
    <WorkspaceErrorStage>
      <div
        role="alert"
        className={`${cardSurfaceClass} flex flex-col items-start gap-3 border border-(--border-card) p-6`}
      >
        <h2 className="text-lg font-semibold">{t('classLoadError.title')}</h2>
        <p className="text-sm text-(--text-muted)">
          {t('classLoadError.body')}
        </p>
        <button
          type="button"
          onClick={handleRetry}
          disabled={isBusy}
          aria-busy={isBusy || undefined}
          className={`${primaryButtonClass} gap-2`}
        >
          <ArrowClockwiseIcon className="h-4 w-4" aria-hidden="true" />
          {t('common:common.retry')}
        </button>
      </div>
    </WorkspaceErrorStage>
  );
}
