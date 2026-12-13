import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ModelConfig } from '../../@types/global-config';
import {
  isRetiredModel,
  modelLabel,
  readSavedModels,
  selectModelId,
  toModelItems,
  useModelState,
} from '../useModel';

const model = (
  modelId: string,
  overrides: Partial<ModelConfig> = {}
): ModelConfig => ({
  modelId,
  label: modelId,
  provider: 'Anthropic',
  supportsImages: true,
  supportsDocuments: true,
  reasoning: 'toggle',
  ...overrides,
});

const MODELS = [
  model('claude-v5.5-opus'),
  model('claude-v5.5-sonnet', { supportsImages: false }),
  model('gpt-6.2-sol', { reasoning: 'always' }),
];
const DEFAULT = 'claude-v5.5-sonnet';

const items = (activeModels?: Record<string, boolean>) =>
  toModelItems(MODELS, activeModels, () => '');

/** The model the page uses for the current store state. */
const selected = (activeModels?: Record<string, boolean>) => {
  const state = useModelState.getState();
  return selectModelId(
    items(activeModels),
    state,
    readSavedModels(state.botId),
    DEFAULT
  );
};

describe('model selection', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    useModelState.setState({
      botId: null,
      activeModels: undefined,
      requested: null,
    });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('starts with the configured default, then the last model used', () => {
    expect(selected()).toBe(DEFAULT);

    storage.set('recentUseModelId', 'claude-v5.5-opus');
    expect(selected()).toBe('claude-v5.5-opus');
  });

  test('has no model until the models arrive', () => {
    expect(
      selectModelId(
        [],
        useModelState.getState(),
        { bot: null, recent: 'claude-v5.5-opus' },
        DEFAULT
      )
    ).toBeUndefined();
  });

  test('a shown conversation model holds until a new chat', () => {
    storage.set('recentUseModelId', 'claude-v5.5-opus');

    useModelState.getState().request('gpt-6.2-sol');
    expect(selected()).toBe('gpt-6.2-sol');

    useModelState.getState().request(null);
    expect(selected()).toBe('claude-v5.5-opus');
  });

  test('a bot uses its saved model, not the one shown before it', () => {
    storage.set('recentUseModelId', 'claude-v5.5-opus');
    storage.set('bot_model_bot1', 'gpt-6.2-sol');
    useModelState.getState().request('claude-v5.5-sonnet');

    useModelState.getState().setContext('bot1');

    expect(selected()).toBe('gpt-6.2-sol');
  });

  test('a loaded bot conversation keeps its model once the page knows the bot', () => {
    storage.set('bot_model_bot1', 'gpt-6.2-sol');
    useModelState.getState().request('claude-v5.5-sonnet', 'bot1');

    useModelState.getState().setContext('bot1');

    expect(selected()).toBe('claude-v5.5-sonnet');
  });

  test('a model that the bot turned off is not used', () => {
    storage.set('recentUseModelId', 'claude-v5.5-opus');

    expect(selected({ claudeV55Opus: false })).toBe(DEFAULT);
  });
});

describe('toModelItems', () => {
  test('keeps the order and derives what the page offers', () => {
    const result = items({ claudeV55Opus: false });

    expect(result.map((m) => m.modelId)).toEqual([
      'claude-v5.5-sonnet',
      'gpt-6.2-sol',
    ]);
    expect(result[0].supportMediaType).toEqual([]);
    expect(result[0].forceReasoningEnabled).toBe(false);
    expect(result[1].supportReasoning).toBe(true);
    expect(result[1].forceReasoningEnabled).toBe(true);
  });
});

describe('model labels', () => {
  const config = {
    modelLabels: { 'claude-v5.5-opus': 'Claude 5.5 (Opus)', 'claude-v3.5-sonnet': 'Claude 3.5 (Sonnet)' },
    retiredModels: ['claude-v3.5-sonnet'],
  };
  const retired = (label: string) => `${label} (retired)`;

  test('names offered and retired models, marking retired ones', () => {
    expect(modelLabel(config, 'claude-v5.5-opus', retired)).toBe('Claude 5.5 (Opus)');
    expect(modelLabel(config, 'claude-v3.5-sonnet', retired)).toBe('Claude 3.5 (Sonnet) (retired)');
    expect(isRetiredModel(config, 'claude-v3.5-sonnet')).toBe(true);
  });

  test('falls back to the ID, also for a backend without retiredModels', () => {
    expect(modelLabel({ modelLabels: {} }, 'unknown-model', retired)).toBe('unknown-model');
    expect(isRetiredModel({ modelLabels: {} }, 'claude-v3.5-sonnet')).toBe(false);
    expect(modelLabel(undefined, undefined, retired)).toBe('');
  });
});
