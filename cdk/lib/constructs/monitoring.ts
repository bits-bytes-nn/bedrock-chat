import { CfnOutput, Duration, Stack } from "aws-cdk-lib";
import { IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import { OPS_PROJECT, opsAlarmName, opsStage } from "../utils/ops-tags";
import { IFunction } from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as sns from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import { Construct } from "constructs";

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
  readonly dashboard: cloudwatch.Dashboard;

  constructor(scope: Construct, id: string, props: MonitoringProps) {
    super(scope, id);

    this.alarmTopic = new sns.Topic(this, "AlarmTopic", { enforceSSL: true });
    if (props.alarmEmail) {
      this.alarmTopic.addSubscription(new EmailSubscription(props.alarmEmail));
    }
    const action = new SnsAction(this.alarmTopic);

    const period = Duration.minutes(5);
    const minutes = period.toMinutes();
    // One failure is worth a message at this deployment's traffic: in the 30
    // days to 2026-12-13 no alarm fired and the APIs answered no 5xx, and a
    // failure is an answer that a user did not get.
    const errorThreshold = 1;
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
        `The HTTP API answered with a server error at least ${errorThreshold} time(s) in ${minutes} minutes.`,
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
        `Generating chat answers failed at least ${errorThreshold} time(s) in ${minutes} minutes.`,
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
      `Updating the usage of bots failed at least ${errorThreshold} time(s) in an hour.`,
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
      `Internet searches failed at least ${errorThreshold} time(s) in an hour.`,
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
    const created: cloudwatch.Alarm[] = [];
    for (const [alarmId, metric, threshold, description] of alarms) {
      const alarm = new cloudwatch.Alarm(this, alarmId, {
        alarmName: opsAlarmName(props.envName, alarmId),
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
      created.push(alarm);
    }

    this.dashboard = this.createDashboard(props, created);

    new CfnOutput(this, "AlarmTopicArn", { value: this.alarmTopic.topicArn });
    new CfnOutput(this, "DashboardName", { value: this.dashboard.dashboardName });
  }

  /**
   * One page for the operator: alarms, cost, chat handler health, answer
   * latency and tokens. The cost is the OPS-1 Ops/CostUSD metric, by component.
   */
  private createDashboard(
    props: MonitoringProps,
    alarms: cloudwatch.Alarm[]
  ): cloudwatch.Dashboard {
    const stage = opsStage(props.envName);
    const day = Duration.days(1);
    const dashboard = new cloudwatch.Dashboard(this, "Dashboard", {
      // Dashboard names are global in an account; alarms are per Region.
      dashboardName: `${OPS_PROJECT}-${stage}-${Stack.of(this).region}`,
      defaultInterval: Duration.days(14),
    });
    dashboard.addWidgets(
      new cloudwatch.AlarmStatusWidget({
        title: "Alarms",
        alarms,
        width: 24,
        height: 3,
      })
    );
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "Cost per day by component (USD, model prices in the backend)",
        width: 12,
        stacked: true,
        left: [
          new cloudwatch.MathExpression({
            expression: `SEARCH('{Ops,Component,Project,Stage} MetricName="CostUSD" Project="${OPS_PROJECT}" Stage="${stage}"', 'Sum', 86400)`,
            label: "",
            period: day,
          }),
        ],
        leftAnnotations:
          props.dailyChatCostAlarmUsd > 0
            ? [{ value: props.dailyChatCostAlarmUsd, label: "Daily cost alarm" }]
            : [],
      }),
      new cloudwatch.GraphWidget({
        title: "Chat handler",
        width: 12,
        left: [
          props.webSocketHandler.metricInvocations({ period: Duration.hours(1) }),
          props.webSocketHandler.metricErrors({ period: Duration.hours(1) }),
          props.webSocketHandler.metricThrottles({ period: Duration.hours(1) }),
        ],
        right: [
          props.webSocketHandler.metricDuration({
            period: Duration.hours(1),
            statistic: "p95",
          }),
        ],
      })
    );
    dashboard.addWidgets(
      new cloudwatch.LogQueryWidget({
        title: "Answers by model (answer_metrics)",
        width: 24,
        height: 6,
        logGroupNames: [props.webSocketLogGroup.logGroupName],
        // The chat page's answers (REST answers log to the API handler), a
        // shorter form of the query in docs/ADMINISTRATOR.md, Answer metrics.
        // `output` is a reserved word of Logs Insights, so it is quoted.
        queryLines: [
          'filter event = "answer_metrics"',
          "stats count(*) as answers, pct(ttft_ms, 50) as ttft_p50, pct(ttft_ms, 95) as ttft_p95, pct(duration_ms, 95) as p95, sum(`output`) as output_tokens, sum(usd_micros) / 1000000 as usd by model",
          "sort answers desc",
        ],
      })
    );
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "HTTP API",
        width: 12,
        left: [
          props.api.metricCount({ period: Duration.hours(1), statistic: "Sum" }),
          props.api.metricClientError({ period: Duration.hours(1), statistic: "Sum" }),
          props.api.metricServerError({ period: Duration.hours(1), statistic: "Sum" }),
        ],
      }),
      new cloudwatch.GraphWidget({
        title: "Knowledge syncs",
        width: 12,
        left: [
          props.embeddingStateMachine.metricSucceeded({ period: day }),
          props.embeddingStateMachine.metricFailed({ period: day }),
        ],
      })
    );
    return dashboard;
  }
}
