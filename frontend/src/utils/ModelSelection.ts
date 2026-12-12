import { ActiveModels } from '../@types/bot';
import { toCamelCase } from './StringUtils';

/** Whether a bot offers the model; models it does not list are offered. */
export const isModelActive = (
  activeModels: ActiveModels | undefined,
  modelId: string
): boolean => activeModels?.[toCamelCase(modelId)] !== false;

/**
 * The model to use: the first of the candidates that is offered, else the first
 * offered model. Candidates go from the most to the least specific: the model
 * picked or shown now, the model saved for the bot, the last model used and the
 * configured default.
 */
export const resolveModelId = (
  offered: readonly string[],
  candidates: readonly (string | null | undefined)[]
): string | undefined =>
  candidates.find(
    (candidate): candidate is string =>
      !!candidate && offered.includes(candidate)
  ) ?? offered[0];
