import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { ActiveModels } from '../@types/bot';
import { Model } from '../@types/conversation';
import { GlobalConfig, ModelConfig, ModelItem } from '../@types/global-config';
import { isModelActive, resolveModelId } from '../utils/ModelSelection';
import useGlobalConfig from './useGlobalConfig';

const IMAGE_MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
];

const RECENT_MODEL_KEY = 'recentUseModelId';
const botModelKey = (botId: string) => `bot_model_${botId}`;

/**
 * The model state of the chat page, shared by every component that uses it.
 *
 * The model in use is not stored: it is resolved from the requested model,
 * the saved ones and the configuration whenever one of them changes, so that
 * it is right as soon as the configuration arrives.
 */
type ModelState = {
  /** The bot of the chat page and the models it offers. */
  botId: string | null;
  activeModels?: ActiveModels;
  /** The model picked or shown for that bot, or null for the saved one. */
  requested: { model: Model; botId: string | null } | null;
  setContext: (botId: string | null, activeModels?: ActiveModels) => void;
  /** The bot defaults to the page's; a loaded conversation tells its own. */
  request: (model: Model | null, botId?: string | null) => void;
};

export const useModelState = create<ModelState>((set, get) => ({
  botId: null,
  activeModels: undefined,
  requested: null,
  setContext: (botId, activeModels) => set({ botId, activeModels }),
  request: (model, botId) =>
    set({
      requested: model
        ? { model, botId: botId === undefined ? get().botId : botId }
        : null,
    }),
}));

/**
 * Sets the bot whose models the chat page offers. The page calls it once;
 * the other components read the same state through useModel.
 */
export const useModelContext = (
  botId: string | null | undefined,
  activeModels?: ActiveModels
) => {
  const setContext = useModelState((state) => state.setContext);
  useEffect(() => {
    setContext(botId ?? null, activeModels);
  }, [botId, activeModels, setContext]);
};

/** The models that the chat page offers, with what it shows for them. */
export const toModelItems = (
  models: readonly ModelConfig[],
  activeModels: ActiveModels | undefined,
  describe: (modelId: string) => string
): ModelItem[] =>
  models
    .filter((model) => isModelActive(activeModels, model.modelId))
    .map((model) => ({
      ...model,
      description: describe(model.modelId),
      supportMediaType: model.supportsImages ? IMAGE_MEDIA_TYPES : [],
      supportReasoning: model.reasoning !== 'none',
      forceReasoningEnabled: model.reasoning === 'always',
    }));

/** The models that the user saved, for the bot and for new chats in general. */
export const readSavedModels = (botId: string | null) => ({
  bot: botId ? localStorage.getItem(botModelKey(botId)) : null,
  recent: localStorage.getItem(RECENT_MODEL_KEY),
});

/** The model in use, from the most to the least specific choice. */
export const selectModelId = (
  models: readonly ModelItem[],
  state: Pick<ModelState, 'botId' | 'requested'>,
  saved: { bot: string | null; recent: string | null },
  defaultModel: string | undefined
): Model | undefined =>
  resolveModelId(
    models.map((model) => model.modelId),
    [
      state.requested?.botId === state.botId ? state.requested?.model : null,
      saved.bot,
      saved.recent,
      defaultModel,
    ]
  );

/** The name of a model, or its ID for a model that is not offered any more. */
type ModelNames = Pick<GlobalConfig, 'modelLabels'> &
  Partial<Pick<GlobalConfig, 'retiredModels'>>;

/** Whether Bedrock no longer offers the model; old conversations may name it. */
export const isRetiredModel = (
  config: ModelNames | undefined,
  modelId: Model | undefined
): boolean =>
  modelId !== undefined && (config?.retiredModels ?? []).includes(modelId);

/** The name of a model for the page, marked when it is retired. */
export const modelLabel = (
  config: ModelNames | undefined,
  modelId: Model | undefined,
  retired: (label: string) => string
): string => {
  const label = (modelId && config?.modelLabels[modelId]) || modelId || '';
  return isRetiredModel(config, modelId) ? retired(label) : label;
};

export const useIsRetiredModel = (modelId: Model | undefined): boolean => {
  const { data: globalConfig } = useGlobalConfig().getGlobalConfig();
  return isRetiredModel(globalConfig, modelId);
};

export const useModelLabel = (modelId: Model | undefined): string => {
  const { t } = useTranslation();
  const { data: globalConfig } = useGlobalConfig().getGlobalConfig();
  return modelLabel(globalConfig, modelId, (model) => t('model.retired', { model }));
};

const useModel = () => {
  const { t } = useTranslation();
  const { getGlobalConfig } = useGlobalConfig();
  const { data: globalConfig, error: modelsError } = getGlobalConfig();
  const { botId, activeModels, requested, request } = useModelState();

  const availableModels = useMemo(
    () =>
      toModelItems(globalConfig?.models ?? [], activeModels, (modelId) =>
        // Brand names are not translated; descriptions are optional.
        t(`model.${modelId}.description`, { defaultValue: '' })
      ),
    [globalConfig?.models, activeModels, t]
  );

  const modelId = useMemo(
    () =>
      selectModelId(
        availableModels,
        { botId, requested },
        readSavedModels(botId),
        globalConfig?.defaultModel
      ),
    [availableModels, requested, botId, globalConfig?.defaultModel]
  );

  const model = availableModels.find((m) => m.modelId === modelId);

  /** Picks a model and saves it for new chats, of the bot and in general. */
  const setModelId = useCallback(
    (model: Model) => {
      localStorage.setItem(RECENT_MODEL_KEY, model);
      if (botId) {
        localStorage.setItem(botModelKey(botId), model);
      }
      request(model);
    },
    [botId, request]
  );

  return {
    /** Undefined until the configuration with the models has arrived. */
    modelId,
    /** Set when the configuration with the models could not be loaded. */
    modelsError,
    model,
    availableModels,
    setModelId,
    /** Shows the model of a loaded conversation without saving it. */
    setModelIdWithoutSaving: request,
    /** Back to the saved model, when a new chat starts. */
    restoreSavedModel: useCallback(() => request(null), [request]),
    disabledImageUpload: (model?.supportMediaType.length ?? 0) === 0,
    disabledDocumentUpload: model?.supportsDocuments === false,
    acceptMediaType:
      model?.supportMediaType.flatMap((mediaType: string) => {
        const ext = mediaType.split('/')[1];
        return ext === 'jpeg' ? ['.jpg', '.jpeg'] : [`.${ext}`];
      }) ?? [],
    forceReasoningEnabled: model?.forceReasoningEnabled ?? false,
  };
};

export default useModel;
