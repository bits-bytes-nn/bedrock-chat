import { CfnOutput, Duration } from "aws-cdk-lib";
import { IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import { OPS_PROJECT, opsStage } from "../utils/ops-tags";
import { IFunction } from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as sns from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import { Construct } from "constructs";

/** ChatErrors to chat-errors. */
const kebabCase = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

export interface MonitoringProps {
  /** Email address subscribed to the alarm topic. Empty to skip the subscription. */
  readonly alarmEmail: string;
  /** Alarm when a day of chat answers costs more than this, in USD. 0 turns it off. */
  readonly dailyChatCostAlarmUsd: number;
  /** Namespace of the metrics that the handlers publish and that log filters count. */
  readonly metricsNamespace: string;
  /** The CDK environment, for the OPS-1 alarm names. */
  readonly envName: string;
  readonly api: IHttpApi;
  readonly webSocketHandler: IFunction;
  readonly webSocketLogGroup: logs.ILogGroup;
  /** The authorizer of new chat connections. */
  readonly webSocketAuthorizer: IFunction;
  readonly webSocketAuthorizerLogGroup: logs.ILogGroup;
  readonly embeddingStateMachine: sfn.IStateMachine;
  /** Log group of the function that records sync results. */
  readonly syncStatusLogGroup: logs.ILogGroup;
  /** The function that records sync results. */
  readonly syncStatusHandler: IFunction;
  readonly botRemovalDeadLetterQueue: sqs.IQueue;
  /** Exports conversations for usage analysis. */
  readonly usageExportHandler: IFunction;
}

/** Alarms for failures that users notice: API errors, chat errors and failed knowledge syncs. */
export class Monitoring extends Construct {
  readonly alarmTopic: sns.Topic;

  constructor(scope: Construct, id: string, props: MonitoringProps) {
    super(scope, id);

    this.alarmTopic = new sns.Topic(this, "AlarmTopic", { enforceSSL: true });
    if (props.alarmEmail) {
      this.alarmTopic.addSubscription(new EmailSubscription(props.alarmEmail));
    }
    const action = new SnsAction(this.alarmTopic);

    const period = Duration.minutes(5);
    const minutes = period.toMinutes();
    const errorThreshold = 5;
    // The handlers catch errors and answer with an error, so the Lambda error metric
    // misses them. Count the errors they log instead.
    const loggedErrors = (
      id: string,
      logGroup: logs.ILogGroup,
      terms: string[]
    ): cloudwatch.IMetric =>
      new logs.MetricFilter(this, id, {
        logGroup,
        filterPattern: logs.FilterPattern.anyTerm(...terms),
        metricNamespace: props.metricsNamespace,
        metricName: id,
        metricValue: "1",
      }).metric({ period, statistic: "Sum" });
    const alarms: [string, cloudwatch.IMetric, number, string][] = [
      [
        "ApiServerErrors",
        props.api.metricServerError({ period, statistic: "Sum" }),
        errorThreshold,
        `The HTTP API answered with a server error at least ${errorThreshold} times in ${minutes} minutes.`,
      ],
      [
        "ChatErrors",
        loggedErrors("ChatErrorCount", props.webSocketLogGroup, [
          // Logged by backend/app/websocket.py.
          "Failed to run stream handler",
          "Bedrock request failed",
          "Bedrock throttled the request",
        ]),
        errorThreshold,
        `Generating chat answers failed at least ${errorThreshold} times in ${minutes} minutes.`,
      ],
      [
        "WebSocketHandlerErrors",
        // Timeouts, out-of-memory and init failures end the invocation before the
        // handler can log, so the log-based count above misses them.
        props.webSocketHandler.metricErrors({ period, statistic: "Sum" }),
        1,
        "The chat handler Lambda failed (for example a timeout, out of memory or an init error).",
      ],
      [
        "ChatConnectionAuthorizerErrors",
        // The authorizer denies every connection while it cannot fetch the signing
        // keys, and the chat handler is then never called.
        new cloudwatch.MathExpression({
          // A series without data in a period has no value, which would hide the other.
          expression: "FILL(logged, 0) + FILL(failed, 0)",
          usingMetrics: {
            logged: loggedErrors(
              "SigningKeyFetchFailureCount",
              props.webSocketAuthorizerLogGroup,
              ["Failed to fetch the signing keys"]
            ),
            failed: props.webSocketAuthorizer.metricErrors({
              period,
              statistic: "Sum",
            }),
          },
          period,
        }),
        1,
        "Checking the token of new chat connections failed, so chats cannot connect.",
      ],
      [
        "WebSocketHandlerThrottles",
        props.webSocketHandler.metricThrottles({ period }),
        1,
        "Chat requests were throttled by Lambda concurrency limits.",
      ],
      [
        "KnowledgeSyncFailures",
        // Timed-out and aborted executions leave their bots RUNNING as well.
        new cloudwatch.MathExpression({
          expression: "FILL(failed, 0) + FILL(timedOut, 0) + FILL(aborted, 0)",
          usingMetrics: {
            failed: props.embeddingStateMachine.metricFailed({ period }),
            timedOut: props.embeddingStateMachine.metricTimedOut({ period }),
            aborted: props.embeddingStateMachine.metricAborted({ period }),
          },
          period,
        }),
        1,
        "The knowledge sync (embedding state machine) failed, timed out or was aborted.",
      ],
      [
        "BotKnowledgeSyncFailures",
        // A failed bot sync ends the execution successfully, so that the other
        // queued bots are still processed.
        loggedErrors("BotKnowledgeSyncFailureCount", props.syncStatusLogGroup, [
          "Knowledge sync failed",
        ]),
        1,
        "A bot knowledge sync failed. The bot shows the reason on its edit page.",
      ],
      [
        "SyncStatusHandlerErrors",
        // The state machine catches its errors on the bot paths, where the execution
        // still succeeds; on the shared knowledge base paths it fails.
        props.syncStatusHandler.metricErrors({ period, statistic: "Sum" }),
        1,
        "Recording a knowledge sync result failed. A bot may stay QUEUED or RUNNING, or the knowledge base stack of a bot deleted during its sync may still be running and billing.",
      ],
      [
        "BotRemovalFailures",
        props.botRemovalDeadLetterQueue.metricApproximateNumberOfMessagesVisible({
          period,
        }),
        1,
        "Removing a deleted bot's resources failed. Its knowledge base or API stack may still be running and billing.",
      ],
      [
        "UsageExportErrors",
        props.usageExportHandler.metricErrors({ period, statistic: "Sum" }),
        1,
        "The hourly conversation export for usage analysis failed.",
      ],
    ];
    alarms.push([
      "BotUsageUpdateFailures",
      new cloudwatch.Metric({
        // Published by backend/app/usecases/chat.py when updating a bot's usage
        // fails; answers are kept, so only this alarm shows a lasting failure.
        namespace: props.metricsNamespace,
        metricName: "BotUsageUpdateFailures",
        statistic: "Sum",
        period: Duration.hours(1),
      }),
      errorThreshold,
      `Updating the usage of bots failed at least ${errorThreshold} times in an hour.`,
    ]);
    alarms.push([
      "InternetSearchFailures",
      new cloudwatch.Metric({
        // Published by the internet search tool when a search fails, for example
        // for an exhausted search plan, a rejected key or an unsupported Region.
        // The model answers without the search, so nothing else shows it.
        namespace: props.metricsNamespace,
        metricName: "InternetSearchFailures",
        statistic: "Sum",
        period: Duration.hours(1),
      }),
      errorThreshold,
      `Internet searches failed at least ${errorThreshold} times in an hour.`,
    ]);
    if (props.dailyChatCostAlarmUsd > 0) {
      alarms.push([
        "DailyChatCost",
        new cloudwatch.Metric({
          // Published by backend/app/metrics.py (record_usage) for every paid call.
          namespace: props.metricsNamespace,
          metricName: "ChatCost",
          statistic: "Sum",
          period: Duration.days(1),
        }),
        props.dailyChatCostAlarmUsd,
        `Chat answers cost at least ${props.dailyChatCostAlarmUsd} USD in a day, by the model prices in the backend.`,
      ]);
    }
    for (const [alarmId, metric, threshold, description] of alarms) {
      const alarm = new cloudwatch.Alarm(this, alarmId, {
        // OPS-1: <project>-<stage>-<condition>, such as bedrock-chat-prod-chat-errors.
        alarmName: `${OPS_PROJECT}-${opsStage(props.envName)}-${kebabCase(alarmId)}`,
        metric,
        threshold,
        evaluationPeriods: 1,
        comparisonOperator:
          cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: description,
      });
      // OK too, so that a recovery is reported as well as the failure.
      alarm.addAlarmAction(action);
      alarm.addOkAction(action);
    }

    new CfnOutput(this, "AlarmTopicArn", { value: this.alarmTopic.topicArn });
  }
}
