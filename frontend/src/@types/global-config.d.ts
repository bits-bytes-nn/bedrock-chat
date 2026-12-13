/** A model that users can choose, as /config/global describes it. */
export interface ModelConfig {
  modelId: string;
  label: string;
  provider: string;
  supportsImages: boolean;
  /** False for models that cannot read PDF and Office files; text files still work. */
  supportsDocuments: boolean;
  /** "toggle": the user turns reasoning on or off; "always": it is always on. */
  reasoning: 'none' | 'toggle' | 'always';
}

export interface GlobalConfig {
  /** In the order of the model picker. */
  models: ModelConfig[];
  /** The names of every model, also of those that are not offered here or retired. */
  modelLabels: Record<string, string>;
  /** Models that Bedrock no longer offers; old conversations name them. */
  retiredModels: string[];
  defaultModel: string;
  logoPath: string;
  /** Whether bots and conversations can be searched (the bot store is on). */
  searchEnabled: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface GetGlobalConfigResponse extends GlobalConfig {}

export interface ModelItem extends ModelConfig {
  description: string;
  supportMediaType: string[];
  supportReasoning: boolean;
  forceReasoningEnabled: boolean;
}
