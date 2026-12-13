import { CfnOutput, RemovalPolicy, StackProps, IgnoreMode } from "aws-cdk-lib";
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  HttpMethods,
  ObjectOwnership,
} from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { Auth } from "./constructs/auth";
import { Api } from "./constructs/api";
import { Database } from "./constructs/database";
import { Frontend } from "./constructs/frontend";
import { WebSocket } from "./constructs/websocket";
import * as cdk from "aws-cdk-lib";
import { Embedding } from "./constructs/embedding";
import { UsageAnalysis } from "./constructs/usage-analysis";
import { TIdentityProvider, identityProvider } from "./utils/identity-provider";
import { ApiPublishCodebuild } from "./constructs/api-publish-codebuild";
import { WebAclForCognito } from "./constructs/webacl-for-cognito";
import { WebAclForPublishedApi } from "./constructs/webacl-for-published-api";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as iam from "aws-cdk-lib/aws-iam";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as path from "path";
import { BedrockCustomBotCodebuild } from "./constructs/bedrock-custom-bot-codebuild";
import { BedrockSharedKnowledgeBasesCodebuild } from "./constructs/bedrock-shared-knowledge-bases-codebuild";
import { BotStore, Language } from "./constructs/bot-store";
import { Duration } from "aws-cdk-lib";
import { metricsNamespace } from "./utils/metrics";
import { chatStackExportName } from "./utils/stack-names";
import { Monitoring } from "./constructs/monitoring";
import { ThrottleSettings } from "aws-cdk-lib/aws-apigatewayv2";
import { lambdaLogGroup } from "./utils/lambda-log-group";
import { SEARCH_API_ENGINES } from "./utils/bedrock-policies";
import { restrictsAddresses } from "./utils/ip-ranges";

export interface BedrockChatStackProps extends StackProps {
  readonly envName: string;
  readonly envPrefix: string;
  readonly bedrockRegion: string;
  /** Region of AgentCore Web Search (resolveWebSearchRegion). */
  readonly webSearchRegion: string;
  readonly webAclId: string;
  readonly identityProviders: TIdentityProvider[];
  readonly userPoolDomainPrefix: string;
  readonly publishedApiAllowedIpV4AddressRanges: string[];
  readonly publishedApiAllowedIpV6AddressRanges: string[];
  readonly allowedIpV4AddressRanges: string[];
  readonly allowedIpV6AddressRanges: string[];
  readonly allowedSignUpEmailDomains: string[];
  readonly autoJoinUserGroups: string[];
  readonly selfSignUpEnabled: boolean;
  readonly enableIpV6: boolean;
  readonly documentBucket: Bucket;
  readonly enableRagReplicas: boolean;
  readonly enableBedrockGlobalInference: boolean;
  readonly enableBedrockCrossRegionInference: boolean;
  readonly enableLambdaSnapStart: boolean;
  readonly enableBotStore: boolean;
  readonly enableBotStoreReplicas: boolean;
  readonly botStoreLanguage: Language;
  readonly globalAvailableModels?: string[];
  readonly defaultModel?: string;
  readonly titleModel?: string;
  /** The internet search engine of chats without a bot; empty for none. */
  readonly defaultChatSearchEngine?: string;
  readonly tokenValidMinutes: number;
  readonly alternateDomainName?: string;
  readonly hostedZoneId?: string;
  readonly devAccessIamRoleArn?: string;
  readonly allowedCountries?: string[];
  readonly logoPath?: string;
  readonly alarmEmail: string;
  readonly dailyChatCostAlarmUsd: number;
  readonly usageAnalysisRetentionDays: number;
  readonly maxDedicatedKnowledgeBasesPerUser: number;
  readonly apiThrottle: ThrottleSettings;
}

export class BedrockChatStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: BedrockChatStackProps) {
    super(scope, id, {
      description: "Bedrock Chat Stack (uksb-1tupboc46)",
      ...props,
    });

    const idp = identityProvider(props.identityProviders);

    const accessLogBucket = new Bucket(this, "AccessLogBucket", {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      objectOwnership: ObjectOwnership.OBJECT_WRITER,
      autoDeleteObjects: true,
      lifecycleRules: [{ expiration: Duration.days(90) }],
    });

    // Bucket for source code
    const sourceBucket = new Bucket(this, "SourceBucketForCodeBuild", {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      objectOwnership: ObjectOwnership.OBJECT_WRITER,
      autoDeleteObjects: true,
      serverAccessLogsBucket: accessLogBucket,
      serverAccessLogsPrefix: "SourceBucketForCodeBuild",
    });
    new s3deploy.BucketDeployment(this, "SourceDeploy", {
      sources: [
        s3deploy.Source.asset(path.join(__dirname, "../../"), {
          ignoreMode: IgnoreMode.GIT,
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/dev-dist/**",
            "**/.venv/**",
            "**/__pycache__/**",
            "**/cdk.out/**",
            "**/.vscode/**",
            "**/.DS_Store/**",
            "**/.git/**",
            "**/.github/**",
            "**/.mypy_cache/**",
            "**/examples/**",
            "**/docs/**",
            "**/.env",
            "**/.env.local",
            "**/.gitignore",
            "**/test/**",
            "**/tests/**",
            // Local, git-ignored files: settings such as the alarm email and caches.
            "**/cdk.context.json",
            "**/.claude/**",
            "**/.build/**",
            "**/.pytest_cache/**",
            "**/.ruff_cache/**",
          ],
        }),
      ],
      destinationBucket: sourceBucket,
      logGroup: lambdaLogGroup(this, "SourceDeployLogGroup"),
    });
    // CodeBuild used for api publication
    const apiPublishCodebuild = new ApiPublishCodebuild(
      this,
      "ApiPublishCodebuild",
      {
        sourceBucket,
        envName: props.envName,
        envPrefix: props.envPrefix,
        bedrockRegion: props.bedrockRegion,
        webSearchRegion: props.webSearchRegion,
        enableBedrockGlobalInference: props.enableBedrockGlobalInference,
        enableBedrockCrossRegionInference:
          props.enableBedrockCrossRegionInference,
      }
    );
    // CodeBuild used for KnowledgeBase
    const bedrockCustomBotCodebuild = new BedrockCustomBotCodebuild(
      this,
      "BedrockKnowledgeBaseCodebuild",
      {
        sourceBucket,
        envName: props.envName,
        envPrefix: props.envPrefix,
        bedrockRegion: props.bedrockRegion,
      }
    );
    // CodeBuild used for KnowledgeBase
    const bedrockSharedKnowledgeBasesCodebuild = new BedrockSharedKnowledgeBasesCodebuild(
      this,
      "BedrockSharedKnowledgeBasesCodebuild",
      {
        sourceBucket,
        envName: props.envName,
        envPrefix: props.envPrefix,
        bedrockRegion: props.bedrockRegion,
      }
    );

    const frontend = new Frontend(this, "Frontend", {
      accessLogBucket,
      webAclId: props.webAclId,
      enableIpV6: props.enableIpV6,
      alternateDomainName: props.alternateDomainName,
      hostedZoneId: props.hostedZoneId,
      allowedCountries: props.allowedCountries,
      logoPath: props.logoPath,
    });

    let cognitoWebAcl: WebAclForCognito | undefined;
    // Lists that allow every address need no web ACL.
    if (
      restrictsAddresses(
        props.allowedIpV4AddressRanges,
        props.allowedIpV6AddressRanges
      )
    ) {
      cognitoWebAcl = new WebAclForCognito(
        this,
        "WebAclForCognito",
        {
          envPrefix: props.envPrefix,
          allowedIpV4AddressRanges: props.allowedIpV4AddressRanges,
          allowedIpV6AddressRanges: props.allowedIpV6AddressRanges,
        }
      );
    }

    const auth = new Auth(this, "Auth", {
      origin: frontend.getOrigin(),
      userPoolDomainPrefixKey: props.userPoolDomainPrefix,
      idp,
      allowedSignUpEmailDomains: props.allowedSignUpEmailDomains,
      autoJoinUserGroups: props.autoJoinUserGroups,
      selfSignUpEnabled: props.selfSignUpEnabled,
      tokenValidity: Duration.minutes(props.tokenValidMinutes),
      webAclArn: cognitoWebAcl?.webAclArn,
    });
    const largeMessageBucket = new Bucket(this, "LargeMessageBucket", {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      // Stores large conversations, so keep it when the stack is deleted.
      removalPolicy: RemovalPolicy.RETAIN,
      objectOwnership: ObjectOwnership.OBJECT_WRITER,
      serverAccessLogsBucket: accessLogBucket,
      serverAccessLogsPrefix: "LargeMessageBucket",
      // An overwritten or deleted conversation can be restored for 30 days
      // (docs/ADMINISTRATOR.md, Restoring conversations), like the tables'
      // point-in-time recovery; after that, deleted user data is gone.
      versioned: true,
      lifecycleRules: [
        {
          noncurrentVersionExpiration: cdk.Duration.days(30),
          expiredObjectDeleteMarker: true,
        },
      ],
    });

    const database = new Database(this, "Database", {
      envPrefix: props.envPrefix,
    });

    // Custom Bot Store
    let botStore = undefined;
    if (props.enableBotStore) {
      botStore = new BotStore(this, "BotStore", {
        envPrefix: props.envPrefix,
        botTable: database.botTable,
        conversationTable: database.conversationTable,
        language: props.botStoreLanguage,
        enableBotStoreReplicas: props.enableBotStoreReplicas,
      });
    }

    const usageAnalysis = new UsageAnalysis(this, "UsageAnalysis", {
      envPrefix: props.envPrefix,
      accessLogBucket,
      sourceDatabase: database,
      retentionDays: props.usageAnalysisRetentionDays,
    });

    const embedding = new Embedding(this, "Embedding", {
      envPrefix: props.envPrefix,
      bedrockRegion: props.bedrockRegion,
      database,
      documentBucket: props.documentBucket,
      largeMessageBucket,
      bedrockCustomBotProject: bedrockCustomBotCodebuild.project,
      bedrockSharedKnowledgeBasesProject: bedrockSharedKnowledgeBasesCodebuild.project,
      enableRagReplicas: props.enableRagReplicas,
    });

    // The distribution domain also serves the app when an alternate domain is set.
    // Local development runs the frontend against the deployed API.
    const appOrigins = [
      `https://${frontend.cloudFrontWebDistribution.distributionDomainName}`,
      ...(props.alternateDomainName
        ? [`https://${props.alternateDomainName}`]
        : []),
      "http://localhost:5173",
    ];

    // The search API key of chats without a bot. The stack creates it empty, and
    // the admin puts the key in; deploys keep it as long as this initial value does
    // not change. One secret per engine, so that a changed engine does not send the
    // key of another one.
    const defaultChatSearchEngine = props.defaultChatSearchEngine ?? "";
    const defaultChatSearchApiKey = (
      SEARCH_API_ENGINES as readonly string[]
    ).includes(defaultChatSearchEngine)
      ? new secretsmanager.Secret(
          this,
          `DefaultChatSearchApiKey-${defaultChatSearchEngine}`,
          {
            description: `API key of ${defaultChatSearchEngine} for the internet search of chats without a bot`,
            secretObjectValue: { api_key: cdk.SecretValue.unsafePlainText("") },
          }
        )
      : undefined;
    const defaultChatSearch = {
      engine: defaultChatSearchEngine,
      apiKey: defaultChatSearchApiKey,
      webSearchRegion: props.webSearchRegion,
    };

    const backendApi = new Api(this, "BackendApi", {
      envName: props.envName,
      envPrefix: props.envPrefix,
      corsAllowOrigins: appOrigins,
      database,
      auth,
      bedrockRegion: props.bedrockRegion,
      documentBucket: props.documentBucket,
      apiPublishProject: apiPublishCodebuild.project,
      embeddingStateMachine: embedding.stateMachine,
      usageAnalysis,
      largeMessageBucket,
      enableBedrockGlobalInference:
        props.enableBedrockGlobalInference,
      enableBedrockCrossRegionInference:
        props.enableBedrockCrossRegionInference,
      enableLambdaSnapStart: props.enableLambdaSnapStart,
      openSearchEndpoint: botStore?.openSearchEndpoint,
      openSearchCollectionArn: botStore?.collectionArn,
      globalAvailableModels: props.globalAvailableModels,
      defaultModel: props.defaultModel,
      titleModel: props.titleModel,
      defaultChatSearch,
      maxDedicatedKnowledgeBasesPerUser: props.maxDedicatedKnowledgeBasesPerUser,
      metricsNamespace: metricsNamespace(props.envPrefix),
      logoPath: props.logoPath,
      throttle: props.apiThrottle,
    });
    props.documentBucket.grantReadWrite(backendApi.handler);
    // Add permissions to API handler for BotStore
    botStore?.addDataAccessPolicy(
      props.envPrefix,
      "DAPolicyApiHandler",
      backendApi.handler.role!,
      ["aoss:DescribeCollectionItems"],
      ["aoss:DescribeIndex", "aoss:ReadDocument"]
    );

    // Add data access policy for developers
    // Get IAM user/role ARN from environment variables
    if (props.devAccessIamRoleArn) {
      // Access to BotStore
      botStore?.addDataAccessPolicy(
        props.envPrefix,
        "DAPolicyDevAccess",
        iam.Role.fromRoleArn(this, "DevAccessIamRoleArn", props.devAccessIamRoleArn),
        [
          "aoss:DescribeCollectionItems",
          "aoss:CreateCollectionItems",
          "aoss:DeleteCollectionItems",
          "aoss:UpdateCollectionItems"
        ],
        [
          "aoss:DescribeIndex",
          "aoss:ReadDocument",
          "aoss:WriteDocument",
          "aoss:CreateIndex",
          "aoss:DeleteIndex",
          "aoss:UpdateIndex"
        ]
      );
    }

    // For streaming response
    const websocket = new WebSocket(this, "WebSocket", {
      database,
      auth,
      bedrockRegion: props.bedrockRegion,
      largeMessageBucket,
      documentBucket: props.documentBucket,
      enableBedrockGlobalInference:
        props.enableBedrockGlobalInference,
      enableBedrockCrossRegionInference:
        props.enableBedrockCrossRegionInference,
      enableLambdaSnapStart: props.enableLambdaSnapStart,
      globalAvailableModels: props.globalAvailableModels,
      defaultModel: props.defaultModel,
      titleModel: props.titleModel,
      defaultChatSearch,
      throttle: props.apiThrottle,
      metricsNamespace: metricsNamespace(props.envPrefix),
    });

    const monitoring = new Monitoring(this, "Monitoring", {
      alarmEmail: props.alarmEmail,
      dailyChatCostAlarmUsd: props.dailyChatCostAlarmUsd,
      metricsNamespace: metricsNamespace(props.envPrefix),
      envName: props.envName,
      api: backendApi.api,
      webSocketHandler: websocket.handler,
      webSocketLogGroup: websocket.handlerLogGroup,
      webSocketAuthorizer: websocket.authorizer,
      webSocketAuthorizerLogGroup: websocket.authorizerLogGroup,
      embeddingStateMachine: embedding.stateMachine,
      syncStatusLogGroup: embedding.syncStatusLogGroup,
      syncStatusHandler: embedding.syncStatusHandler,
      botRemovalDeadLetterQueue: embedding.removalDeadLetterQueue,
      usageExportHandler: usageAnalysis.exportHandler,
    });

    frontend.buildViteApp({
      backendApiEndpoint: backendApi.api.apiEndpoint,
      webSocketApiEndpoint: websocket.apiEndpoint,
      userPoolDomainPrefix: props.userPoolDomainPrefix,
      auth,
      idp,
      // generate_presigned_url signs with the Bedrock Region's S3 endpoint.
      uploadRegion: props.bedrockRegion,
    });

    props.documentBucket.addCorsRule({
      allowedMethods: [HttpMethods.PUT],
      // Browsers upload documents with presigned URLs from the app origins only,
      // including the local development server. The bucket is in another stack
      // that the distribution depends on, so its domain name cannot be referenced here.
      allowedOrigins: [
        "https://*.cloudfront.net",
        ...(props.alternateDomainName
          ? [`https://${props.alternateDomainName}`]
          : []),
        "http://localhost:5173",
      ],
      allowedHeaders: ["*"],
      maxAge: 3000,
    });

    // WebAcl for published API
    const webAclForPublishedApi = new WebAclForPublishedApi(
      this,
      "WebAclForPublishedApi",
      {
        envPrefix: props.envPrefix,
        allowedIpV4AddressRanges: props.publishedApiAllowedIpV4AddressRanges,
        allowedIpV6AddressRanges: props.publishedApiAllowedIpV6AddressRanges,
      }
    );

    if (defaultChatSearchApiKey) {
      new CfnOutput(this, "DefaultChatSearchApiKeySecretName", {
        value: defaultChatSearchApiKey.secretName,
      });
    }
    // docs/ADMINISTRATOR.md: retrying a bot removal that went to the dead-letter queue.
    new CfnOutput(this, "BotRemovalHandlerName", {
      value: embedding.removalHandlerName,
    });
    new CfnOutput(this, "BotRemovalDeadLetterQueueUrl", {
      value: embedding.removalDeadLetterQueue.queueUrl,
    });
    new CfnOutput(this, "FrontendURL", {
      value: frontend.getOrigin(),
    });
    new CfnOutput(this, "CloudFrontURL", {
      value: `https://${frontend.cloudFrontWebDistribution.distributionDomainName}`,
    });

    // Outputs for API publication
    new CfnOutput(this, "PublishedApiWebAclArn", {
      value: webAclForPublishedApi.webAclArn,
      exportName: chatStackExportName(props.envPrefix, "publishedApiWebAclArn"),
    });
    new CfnOutput(this, "ConversationTableNameV3", {
      value: database.conversationTable.tableName,
      exportName: chatStackExportName(props.envPrefix, "conversationTableName"),
    });
    new CfnOutput(this, "BotTableNameV3", {
      value: database.botTable.tableName,
      exportName: chatStackExportName(props.envPrefix, "botTableName"),
    });
    new CfnOutput(this, "TableAccessRoleArn", {
      value: database.tableAccessRole.roleArn,
      exportName: chatStackExportName(props.envPrefix, "tableAccessRoleArn"),
    });
    new CfnOutput(this, "LargeMessageBucketName", {
      value: largeMessageBucket.bucketName,
      exportName: chatStackExportName(props.envPrefix, "largeMessageBucketName"),
    });
    // Published API stacks alarm on their dead-letter queues through this topic.
    new CfnOutput(this, "AlarmTopicArnExport", {
      value: monitoring.alarmTopic.topicArn,
      exportName: chatStackExportName(props.envPrefix, "alarmTopicArn"),
    });
    new CfnOutput(this, 'EmbeddingStateMachineArn', {
      value: embedding.stateMachine.stateMachineArn,
    });
  }
}
