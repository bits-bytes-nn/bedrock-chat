import { z } from "zod";
import { TIdentityProvider } from "./identity-provider";
import { App } from "aws-cdk-lib";
import { SEARCH_API_ENGINES } from "./bedrock-policies";

export const BotStoreLanguageSchema = z.enum([
  "en",
  "de",
  "fr",
  "es",
  "ja",
  "ko",
  "zhhans",
  "zhhant",
  "it",
  "nb",
  "th",
  "id",
  "ms",
]);

/**
 * A boolean from cdk.json or parameter.ts, or "true" or "false" from a `-c` option,
 * which the CDK CLI passes as a string. Anything else is rejected.
 */
const ALL_IPV6 = [
  "0000:0000:0000:0000:0000:0000:0000:0000/1",
  "8000:0000:0000:0000:0000:0000:0000:0000/1",
];

// A list of CIDR ranges, trimmed and without blank entries, so that the WAF
// IP sets and the check whether the list restricts anything see the same list.
const ipRanges = (defaults: string[]) =>
  z
    .array(z.string())
    .default(defaults)
    .transform((ranges) =>
      ranges.map((range) => range.trim()).filter((range) => range !== "")
    );

const contextBoolean = z.union([
  z.boolean(),
  z.enum(["true", "false"]).transform((value) => value === "true"),
]);

/**
 * A number from cdk.json or parameter.ts, or a numeric string from a `-c` option or
 * an environment variable, which may use exponent notation (the backend writes a
 * small rate limit as "1e-05"). An empty or non-numeric string is rejected instead
 * of becoming 0, which would turn guards such as the cost alarm or the knowledge
 * base limit off.
 */
const contextNumber = z.union([
  z.number(),
  z
    .string()
    .trim()
    .min(1, "Expected a number")
    .transform(Number)
    .pipe(z.number().finite()),
]);

/**
 * Base parameters schema that is common across all entry points
 */
const BaseParametersSchema = z.object({
  // CDK Environments
  envName: z
    .string()
    .max(10)
    .regex(/^$|^[a-zA-Z][a-zA-Z0-9]*$/)
    .default("default"),
  envPrefix: z.string().default(""),

  // Bedrock configuration
  bedrockRegion: z.string().default("us-east-1"),
  enableBedrockGlobalInference: contextBoolean.default(true),
  enableBedrockCrossRegionInference: contextBoolean.default(true),
});

/**
 * Helper function to get environment variables with fallback
 * @param name Environment variable name
 * @param defaultValue Default value if environment variable is not set
 * @returns The environment variable value or default value
 */
function getEnvVar(name: string, defaultValue?: string): string | undefined {
  const value = process.env[name];
  return value !== undefined ? value : defaultValue;
}

function getBooleanEnvVar(name: string): boolean | undefined {
  const value = getEnvVar(name);
  return value === undefined ? undefined : value === "true";
}

// Region of AgentCore Web Search, the internet search engine without an API key.
// It is offered in fewer Regions than Bedrock models. Empty uses bedrockRegion.
export const webSearchRegionSchema = z
  .string()
  .regex(/^$|^[a-z]{2}(-[a-z]+)+-\d+$/, "must be a Region code such as ap-northeast-1")
  .default("");

/** The Region that chat handlers search with AgentCore Web Search in. */
export const resolveWebSearchRegion = (params: {
  webSearchRegion: string;
  bedrockRegion: string;
}): string => params.webSearchRegion || params.bedrockRegion;

/**
 * Parameters schema for the main Bedrock Chat application
 */
const BedrockChatParametersSchema = BaseParametersSchema.extend({
  webSearchRegion: webSearchRegionSchema,

  // Frontend WAF toggle (CloudFront scope)
  // Set to 'false' if you're unable to deploy resources in us-east-1
  enableFrontendWaf: contextBoolean.default(true),

  // Frontend (CloudFront) IPv6 toggle
  enableFrontendIpv6: contextBoolean.default(true),

  // IP address restrictions - enforced by WAF if enabled
  allowedIpV4AddressRanges: ipRanges(["0.0.0.0/1", "128.0.0.0/1"]),
  allowedIpV6AddressRanges: ipRanges(ALL_IPV6),
  publishedApiAllowedIpV4AddressRanges: ipRanges(["0.0.0.0/1", "128.0.0.0/1"]),
  publishedApiAllowedIpV6AddressRanges: ipRanges(ALL_IPV6),

  // Optional list of allowed countries specified as ISO 3166-1 alpha-2 codes
  allowedCountries: z.array(z.string()).default([]),

  // Authentication and user management
  identityProviders: z
    .unknown()
    .transform((val) =>
      Array.isArray(val) ? (val as TIdentityProvider[]) : []
    )
    .pipe(z.array(z.custom<TIdentityProvider>()))
    .default([]),
  userPoolDomainPrefix: z.string().default(""),
  allowedSignUpEmailDomains: z.array(z.string()).default([]),
  // Off by default: members of CreatingBotAllowed can create knowledge bases, each
  // with its own OpenSearch Serverless collection.
  autoJoinUserGroups: z.array(z.string()).default([]),
  // Off by default: users are created by an administrator.
  selfSignUpEnabled: contextBoolean.default(false),

  // Performance and availability
  enableRagReplicas: contextBoolean.default(true),
  enableLambdaSnapStart: contextBoolean.default(true),

  // Custom domain configuration
  alternateDomainName: z.string().default(""),
  hostedZoneId: z.string().default(""),

  // BotStore
  enableBotStore: contextBoolean.default(true),
  enableBotStoreReplicas: contextBoolean.default(false),
  botStoreLanguage: BotStoreLanguageSchema.default("en"),

  // ID token refresh interval
  tokenValidMinutes: contextNumber.default(30),

  // Global model configuration
  // If not configured (empty array), all models are available
  globalAvailableModels: z.array(z.string()).default([]),

  // Default model to be selected when user first visits the app
  defaultModel: z.string().optional(),

  // Model used for generating conversation titles
  // (defaults to defaultModel, then a hardcoded default in get_title_model())
  titleModel: z.string().optional(),

  // Internet search of chats without a bot. Empty turns it off. An engine with an
  // API key gets a secret in the stack, which the admin fills in after the deploy.
  defaultChatSearchEngine: z
    .enum(["", "duckduckgo", "agentcore", ...SEARCH_API_ENGINES])
    .default(""),

  // Frontend branding
  logoPath: z.string().default(""),

  // Operations
  // Email address subscribed to alarm notifications. Leave empty to only create the topic.
  alarmEmail: z.string().default(""),
  // Alarm when the chat answers of a day cost more than this, in USD (0 turns it off).
  // Computed with the model prices in the backend, including published APIs.
  dailyChatCostAlarmUsd: contextNumber.pipe(z.number().min(0)).default(100),
  // Bots with their own knowledge base per user; each has an OpenSearch Serverless
  // collection billed while it exists. 0 means no limit. Admins are not limited.
  maxDedicatedKnowledgeBasesPerUser: contextNumber.pipe(z.number().int().min(0)).default(2),
  // Days to keep the hourly conversation exports for usage analysis. They contain
  // conversation text, including deleted conversations.
  usageAnalysisRetentionDays: contextNumber.pipe(z.number().int().min(1)).default(90),
  // Requests per second for the REST and WebSocket APIs. API Gateway's account limit
  // still applies; these defaults only stop runaway clients.
  apiThrottleRateLimit: contextNumber.default(500),
  apiThrottleBurstLimit: contextNumber.default(1000),

  // debug parameter
  devAccessIamRoleArn: z.string().default("")
});

/**
 * Parameters schema for API publishing
 */
const ApiPublishParametersSchema = BaseParametersSchema.extend({
  webSearchRegion: webSearchRegionSchema,
  // API publishing configuration
  // API Gateway takes a fractional rate, and whole numbers for the others.
  publishedApiThrottleRateLimit: contextNumber.pipe(z.number().positive()).optional(),
  publishedApiThrottleBurstLimit: contextNumber
    .pipe(z.number().int().positive())
    .optional(),
  publishedApiQuotaLimit: contextNumber.pipe(z.number().int().positive()).optional(),
  publishedApiQuotaPeriod: z.enum(["DAY", "WEEK", "MONTH"]).optional(),
  publishedApiDeploymentStage: z.string().default("api"),
  publishedApiId: z.string().optional(),
  publishedApiAllowedOrigins: z.string().default('["*"]'),
  // Model settings of the main API, passed through as-is.
  globalAvailableModels: z.string().default("[]"),
  defaultModel: z.string().default(""),
  titleModel: z.string().default(""),
}).superRefine((params, ctx) => {
  // API Gateway needs both values of a usage plan's throttle and of its quota.
  const pairs: [string, unknown, string, unknown][] = [
    [
      "PUBLISHED_API_THROTTLE_RATE_LIMIT",
      params.publishedApiThrottleRateLimit,
      "PUBLISHED_API_THROTTLE_BURST_LIMIT",
      params.publishedApiThrottleBurstLimit,
    ],
    [
      "PUBLISHED_API_QUOTA_LIMIT",
      params.publishedApiQuotaLimit,
      "PUBLISHED_API_QUOTA_PERIOD",
      params.publishedApiQuotaPeriod,
    ],
  ];
  for (const [name, value, otherName, otherValue] of pairs) {
    if ((value === undefined) !== (otherValue === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Set both ${name} and ${otherName}, or neither.`,
      });
    }
  }
});

/**
 * Parameters schema for Bedrock Custom Bot
 */
const BedrockCustomBotParametersSchema = BaseParametersSchema.extend({
  // Bot configuration
  ownerUserId: z.string(),
  botId: z.string(),
  documentBucketName: z.string(),
  knowledge: z.string(),
  knowledgeBase: z.string(),
  guardrails: z.string(),
  enableRagReplicas: z
    .string()
    .optional()
    .transform((val) => val === "true")
    .default(false),
});

/**
 * Parameters schema for shared Knowledge Bases
 */
const BedrockSharedKnowledgeBasesParametersSchema = BaseParametersSchema.extend({
  // Knowledge Base configuration
  sharedKnowledgeBases: z.string(),
  documentBucketName: z.string(),
  enableRagReplicas: z
    .string()
    .optional()
    .transform((val) => val === "true")
    .default(false),
});

/**
 * Type definitions for each parameter set
 */
// Input types (for user input, default values are optional)
export type BedrockChatParametersInput = z.input<
  typeof BedrockChatParametersSchema
>;

// Output types (for function returns, all properties are required)
export type BedrockChatParameters = z.infer<typeof BedrockChatParametersSchema>;
export type ApiPublishParameters = z.infer<typeof ApiPublishParametersSchema>;
export type BedrockCustomBotParameters = z.infer<
  typeof BedrockCustomBotParametersSchema
>;
export type BedrockSharedKnowledgeBasesParameters = z.infer<
  typeof BedrockSharedKnowledgeBasesParametersSchema
>;

/**
 * Parse and validate parameters for the main Bedrock Chat application.
 * If you omit parametersInput, context parameters and environment variables are used.
 * @param app CDK App instance
 * @param parametersInput (optional) Input parameters that should be used instead of context parameters
 * @returns Validated parameters object
 */
export function resolveBedrockChatParameters(
  app: App,
  parametersInput?: BedrockChatParametersInput
): BedrockChatParameters {
  // If parametersInput is provided, use it directly
  if (parametersInput) {
    return BedrockChatParametersSchema.parse(parametersInput);
  }

  // Get environment variables
  const envName = app.node.tryGetContext("envName") || "default";
  const envPrefix = envName === "default" ? "" : envName;

  // Otherwise, get parameters from context
  const contextParams = {
    envName,
    envPrefix,
    bedrockRegion: app.node.tryGetContext("bedrockRegion"),
    webSearchRegion: app.node.tryGetContext("webSearchRegion"),
    enableFrontendWaf: app.node.tryGetContext("enableFrontendWaf"),
    enableFrontendIpv6: app.node.tryGetContext("enableFrontendIpv6"),
    allowedIpV4AddressRanges: app.node.tryGetContext(
      "allowedIpV4AddressRanges"
    ),
    allowedIpV6AddressRanges: app.node.tryGetContext(
      "allowedIpV6AddressRanges"
    ),
    allowedCountries: app.node.tryGetContext("allowedCountries"),
    identityProviders: app.node.tryGetContext("identityProviders"),
    userPoolDomainPrefix: app.node.tryGetContext("userPoolDomainPrefix"),
    allowedSignUpEmailDomains: app.node.tryGetContext(
      "allowedSignUpEmailDomains"
    ),
    autoJoinUserGroups: app.node.tryGetContext("autoJoinUserGroups"),
    selfSignUpEnabled: app.node.tryGetContext("selfSignUpEnabled"),
    publishedApiAllowedIpV4AddressRanges: app.node.tryGetContext(
      "publishedApiAllowedIpV4AddressRanges"
    ),
    publishedApiAllowedIpV6AddressRanges: app.node.tryGetContext(
      "publishedApiAllowedIpV6AddressRanges"
    ),
    enableRagReplicas: app.node.tryGetContext("enableRagReplicas"),
    enableBedrockGlobalInference: app.node.tryGetContext(
      "enableBedrockGlobalInference"
    ),
    enableBedrockCrossRegionInference: app.node.tryGetContext(
      "enableBedrockCrossRegionInference"
    ),
    enableLambdaSnapStart: app.node.tryGetContext("enableLambdaSnapStart"),
    alternateDomainName: app.node.tryGetContext("alternateDomainName"),
    hostedZoneId: app.node.tryGetContext("hostedZoneId"),
    enableBotStore: app.node.tryGetContext("enableBotStore"),
    enableBotStoreReplicas: app.node.tryGetContext("enableBotStoreReplicas"),
    botStoreLanguage: app.node.tryGetContext("botStoreLanguage"),
    globalAvailableModels: app.node.tryGetContext("globalAvailableModels"),
    defaultModel: app.node.tryGetContext("defaultModel"),
    titleModel: app.node.tryGetContext("titleModel"),
    defaultChatSearchEngine: app.node.tryGetContext("defaultChatSearchEngine"),
    logoPath: app.node.tryGetContext("logoPath"),
    devAccessIamRoleArn: app.node.tryGetContext("devAccessIamRoleArn"),
    tokenValidMinutes: app.node.tryGetContext("tokenValidMinutes"),
    alarmEmail: app.node.tryGetContext("alarmEmail"),
    dailyChatCostAlarmUsd: app.node.tryGetContext("dailyChatCostAlarmUsd"),
    maxDedicatedKnowledgeBasesPerUser: app.node.tryGetContext(
      "maxDedicatedKnowledgeBasesPerUser"
    ),
    usageAnalysisRetentionDays: app.node.tryGetContext("usageAnalysisRetentionDays"),
    apiThrottleRateLimit: app.node.tryGetContext("apiThrottleRateLimit"),
    apiThrottleBurstLimit: app.node.tryGetContext("apiThrottleBurstLimit"),
  };

  return BedrockChatParametersSchema.parse(contextParams);
}

/**
 * Get Bedrock Chat parameters based on environment name.
 * If you omit envName, "default" is used.
 * If you omit parametersInput, context parameters and environment variables are used.
 * @param app CDK App instance
 * @param envName (optional) Environment name. Used as map key if provided
 * @param paramsMap (optional) Map of parameters. If not provided, use context parameters
 * @returns Validated parameters object
 */
export function getBedrockChatParameters(
  app: App,
  envName: string | undefined,
  paramsMap: Map<string, BedrockChatParametersInput>
): BedrockChatParameters {
  if (envName == undefined) {
    if (paramsMap.has("default")) {
      // Use parameter.ts instead of context parameters
      const params = paramsMap.get("default") || {};
      return resolveBedrockChatParameters(app, {
        envName: "default",
        envPrefix: "",
        ...params,
      });
    } else {
      // Use CDK context parameters (cdk.json or -c options)
      return resolveBedrockChatParameters(app);
    }
  } else {
    // Lookup envName in parameter.ts
    if (!paramsMap.has(envName)) {
      throw new Error(`Environment ${envName} not found in parameter.ts`);
    }

    const params = paramsMap.get(envName) || {};
    const envPrefix = envName === "default" ? "" : envName;

    return resolveBedrockChatParameters(app, {
      envName,
      envPrefix,
      ...params,
    });
  }
}

/**
 * Parse and validate parameters for API publishing.
 * This function is executed by CDK in CodeBuild launched via the API.
 * Therefore, this is not intend to be set values using cdk.json or parameter.ts.
 * @returns Validated parameters object from environment variables
 */
export function resolveApiPublishParameters(): ApiPublishParameters {
  const envVars = {
    envName: getEnvVar("ENV_NAME"),
    envPrefix: getEnvVar("ENV_PREFIX"),
    bedrockRegion: getEnvVar("BEDROCK_REGION"),
    webSearchRegion: getEnvVar("WEB_SEARCH_REGION"),
    enableBedrockGlobalInference: getBooleanEnvVar(
      "ENABLE_BEDROCK_GLOBAL_INFERENCE"
    ),
    enableBedrockCrossRegionInference: getBooleanEnvVar(
      "ENABLE_BEDROCK_CROSS_REGION_INFERENCE"
    ),
    publishedApiThrottleRateLimit: getEnvVar(
      "PUBLISHED_API_THROTTLE_RATE_LIMIT"
    ),
    publishedApiThrottleBurstLimit: getEnvVar(
      "PUBLISHED_API_THROTTLE_BURST_LIMIT"
    ),
    publishedApiQuotaLimit: getEnvVar("PUBLISHED_API_QUOTA_LIMIT"),
    publishedApiQuotaPeriod: getEnvVar("PUBLISHED_API_QUOTA_PERIOD"),
    publishedApiDeploymentStage: getEnvVar("PUBLISHED_API_DEPLOYMENT_STAGE"),
    publishedApiId: getEnvVar("PUBLISHED_API_ID"),
    publishedApiAllowedOrigins: getEnvVar("PUBLISHED_API_ALLOWED_ORIGINS"),
    globalAvailableModels: getEnvVar("GLOBAL_AVAILABLE_MODELS"),
    defaultModel: getEnvVar("DEFAULT_MODEL"),
    titleModel: getEnvVar("TITLE_MODEL"),
  };

  return ApiPublishParametersSchema.parse(envVars);
}

/**
 * Parse and validate parameters for Bedrock Custom Bot.
 * This function is executed by CDK in CodeBuild launched via the API.
 * Therefore, this is not intend to be set values using cdk.json or parameter.ts.
 * @returns Validated parameters object from environment variables
 */
export function resolveBedrockCustomBotParameters(): BedrockCustomBotParameters {
  const envVars = {
    envName: getEnvVar("ENV_NAME"),
    envPrefix: getEnvVar("ENV_PREFIX"),
    bedrockRegion: getEnvVar("BEDROCK_REGION"),
    ownerUserId: getEnvVar("OWNER_USER_ID"),
    botId: getEnvVar("BOT_ID"),
    documentBucketName: getEnvVar("BEDROCK_CLAUDE_CHAT_DOCUMENT_BUCKET_NAME"),
    knowledge: getEnvVar("KNOWLEDGE"),
    knowledgeBase: getEnvVar("KNOWLEDGE_BASE"),
    guardrails: getEnvVar("GUARDRAILS"),
    enableRagReplicas: getEnvVar("ENABLE_RAG_REPLICAS"),
  };

  return BedrockCustomBotParametersSchema.parse(envVars);
}

/**
 * Parse and validate parameters for shared Knowledge Bases.
 * This function is executed by CDK in CodeBuild launched via the API.
 * Therefore, this is not intend to be set values using cdk.json or parameter.ts.
 * @returns Validated parameters object from environment variables
 */
export function resolveBedrockSharedKnowledgeBasesParameters(): BedrockSharedKnowledgeBasesParameters {
  const envVars = {
    envName: getEnvVar("ENV_NAME"),
    envPrefix: getEnvVar("ENV_PREFIX"),
    bedrockRegion: getEnvVar("BEDROCK_REGION"),
    sharedKnowledgeBases: getEnvVar("SHARED_KNOWLEDGE_BASES"),
    documentBucketName: getEnvVar("BEDROCK_CLAUDE_CHAT_DOCUMENT_BUCKET_NAME"),
    enableRagReplicas: getEnvVar("ENABLE_RAG_REPLICAS"),
  };

  return BedrockSharedKnowledgeBasesParametersSchema.parse(envVars);
}
