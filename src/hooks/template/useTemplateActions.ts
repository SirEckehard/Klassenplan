// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * @internal
 * The room templates' actions of the seating context, over the repository.
 * Used by useSeatingPersistence; take them from the context hooks, not from
 * here.
 */
import { useCallback } from 'react';
import type {
  ClassroomScene,
  ClassroomTemplate,
  SaveTemplateError,
  SaveTemplateResult,
} from '@/types';
import { logError } from '@/utils';
import {
  RepositoryErrorType,
  type ISeatingPlanRepository,
} from '@/repositories';

export function useTemplateActions(repository: ISeatingPlanRepository) {
  // Template operations using repository (compatibility wrappers)
  const saveTemplate = useCallback(
    async (
      name: string,
      scene: ClassroomScene,
    ): Promise<SaveTemplateResult> => {
      const trimmed = name.trim();
      if (!trimmed) {
        return { success: false, error: 'empty' as SaveTemplateError };
      }

      // Check for duplicates
      const templatesResult = await repository.loadTemplates();
      if (!templatesResult.success) {
        logError(
          'Failed to load templates before saving',
          { error: templatesResult.error },
          'useSeatingPersistence',
        );
        return { success: false, error: 'storage' as SaveTemplateError };
      }

      const exists = templatesResult.data.some((t) => t.name === trimmed);
      if (exists) {
        return { success: false, error: 'duplicate' as SaveTemplateError };
      }

      // Save new template
      const template: ClassroomTemplate = {
        id: Date.now(),
        name: trimmed,
        scene,
      };

      const result = await repository.saveTemplate(template);
      if (result.success) {
        return { success: true };
      }

      if (result.error.type === RepositoryErrorType.DUPLICATE_KEY) {
        return { success: false, error: 'duplicate' as SaveTemplateError };
      }

      logError(
        'Failed to save template via repository',
        { error: result.error },
        'useSeatingPersistence',
      );
      return { success: false, error: 'storage' as SaveTemplateError };
    },
    [repository],
  );

  const updateTemplate = useCallback(
    async (id: number, scene: ClassroomScene): Promise<boolean> => {
      const result = await repository.updateTemplate(id, scene);
      if (!result.success) {
        logError(
          'Failed to update template via repository',
          { error: result.error, templateId: id },
          'useSeatingPersistence',
        );
      }
      return result.success;
    },
    [repository],
  );

  const loadTemplate = useCallback(async (): Promise<ClassroomTemplate[]> => {
    const result = await repository.loadTemplates();
    if (!result.success) {
      logError(
        'Failed to load templates via repository',
        { error: result.error },
        'useSeatingPersistence',
      );
      return [];
    }

    return result.data;
  }, [repository]);

  const deleteTemplate = useCallback(
    async (id: number): Promise<boolean> => {
      const result = await repository.deleteTemplate(id);
      if (!result.success) {
        logError(
          'Failed to delete template via repository',
          { error: result.error, templateId: id },
          'useSeatingPersistence',
        );
      }
      return result.success;
    },
    [repository],
  );

  const restoreTemplate = useCallback(
    async (
      id: number,
      template: ClassroomTemplate | null,
      index: number,
    ): Promise<boolean> => {
      const result = await repository.restoreTemplate(id, template, index);
      if (!result.success) {
        logError(
          'Failed to restore template via repository',
          { error: result.error, templateId: id },
          'useSeatingPersistence',
        );
      }
      return result.success;
    },
    [repository],
  );

  const renameTemplate = useCallback(
    async (
      id: number,
      newName: string,
    ): Promise<{
      success: boolean;
      error?: 'empty' | 'duplicate' | 'storage';
    }> => {
      const trimmed = newName.trim();
      if (!trimmed) {
        return { success: false, error: 'empty' };
      }

      // Check for duplicates (excluding current template)
      const templatesResult = await repository.loadTemplates();
      if (!templatesResult.success) {
        logError(
          'Failed to load templates before rename',
          { error: templatesResult.error },
          'useSeatingPersistence',
        );
        return { success: false, error: 'storage' };
      }

      const exists = templatesResult.data.some(
        (t) => t.id !== id && t.name === trimmed,
      );
      if (exists) {
        return { success: false, error: 'duplicate' };
      }

      const result = await repository.renameTemplate(id, trimmed);
      if (result.success) {
        return { success: true };
      }

      if (result.error.type === RepositoryErrorType.DUPLICATE_KEY) {
        return { success: false, error: 'duplicate' };
      }

      logError(
        'Failed to rename template via repository',
        { error: result.error, templateId: id },
        'useSeatingPersistence',
      );
      return { success: false, error: 'storage' };
    },
    [repository],
  );

  return {
    saveTemplate,
    updateTemplate,
    loadTemplate,
    deleteTemplate,
    restoreTemplate,
    renameTemplate,
  };
}
