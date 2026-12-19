# Administrator guide

This guide is for the operators of a Bedrock Chat deployment built from this repository: the admin features of the app, deploying, monitoring, costs, recovery runbooks and upgrading. Settings that a deployment chooses are described in the [README](../README.md); the reasons behind this fork's operating rules are in [decisions.md](./decisions.md).

## Names used in this guide

| Placeholder | Meaning |
|---|---|
| `<env-name>` | The CDK environment, `-c envName=<name>`. Without it the environment is `default`. Environments other than `default` must be defined in `cdk/parameter.ts`. |
| `<env-prefix>` | Empty for `default`, otherwise `<env-name>`. |
| `<stage>` | `prod` for `default`, otherwise `<env-name>` ([ops-tags.ts](../cdk/lib/utils/ops-tags.ts)). Alarm names, the dashboard, log records and cost metrics carry it. |
| Chat stack | `BedrockChatStack`, or `<env-prefix>-BedrockChatStack`, in the stack region (the region you deploy to). |
| Bedrock region | `bedrockRegion` (default `us-east-1`). Knowledge base stacks (`BrChatKbStack<bot id>`, `BrChatSharedKbStack` or `<env-prefix>-BrChatSharedKbStack`) and the document bucket live there. |
| Published API stack | `ApiPublishmentStack<bot id>`, in the stack region, created when a bot's API is published. |

Most commands below need values from the chat stack's outputs. List them with:

```sh
aws cloudformation describe-stacks --region <stack region> --stack-name BedrockChatStack \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
```

Outputs defined inside a construct have a prefix and a hash in their key, for example `AuthUserPoolIdXXXXXXXX`, `MonitoringDashboardNameXXXXXXXX` or `UsageAnalysisUsageAnalysisWorkgroupXXXXXXXX`. The outputs used most are `FrontendURL`, `ConversationTableNameV3`, `BotTableNameV3`, `LargeMessageBucketName`, `BotRemovalHandlerName`, `BotRemovalDeadLetterQueueUrl`, `EmbeddingStateMachineArn` and `AlarmTopicArnExport`.

## Admin features

### Administrator access

Administrators are the members of the Cognito group `Admin`. Add a user in the Amazon Cognito console (User pools > the pool in output `AuthUserPoolId…` > Groups) or with the CLI:

```sh
aws cognito-idp admin-add-user-to-group --region <stack region> \
  --user-pool-id <AuthUserPoolId output> --username <username> --group-name Admin
```

The groups are read from the user's token, so a change applies once the token is renewed, at the latest when the user signs in again. The other groups are `CreatingBotAllowed` (create bots) and `PublishAllowed` (publish bot APIs); administrators can do both. New users join no group unless `autoJoinUserGroups` says so. Only administrators can attach existing knowledge bases, S3 sources and Bedrock agents to bots, and the `maxDedicatedKnowledgeBasesPerUser` limit does not apply to them.

![](./imgs/group_membership_admin.png)

### Bot Analytics

**Admin Panel** > **Bot Analytics** lists the shared bots by their cost in the **Calculation Period** (today if no period is set), most expensive first, and marks bots whose API is published. Bots that were not used in the period are not listed. The figures come from the hourly usage analysis export ([Usage analysis data](#usage-analysis-data)), so the last hour or so is missing.

![](./imgs/admin_bot_analytics.png)

Choosing a bot opens its management page, `/admin/bot/<bot-id>`, with its knowledge, sync status and API publish settings. From there an administrator can delete the bot's published API or the bot itself, for example a bot stuck in a sync.

### API Management

**Admin Panel** > **API Management** lists the published APIs and opens the same management page. Publishing is described in [PUBLISH_API.md](./PUBLISH_API.md).

![](./imgs/admn_api_management.png)

### Essential bots

Administrators can mark bots shared with all users as Essential: **Mark as Essential** in the bot's ⋯ menu. Essential bots appear in the Essential section of the bot store, for bots that everyone should use, such as an HR assistant, an IT help desk or an onboarding guide. Bots shared with selected users or groups cannot be marked. An Essential bot cannot be deleted, also not by its owner, until an administrator chooses **Remove Essential Status**.

![](./imgs/admin_bot_menue.png)
![](./imgs/bot_store.png)

### Feedback

Users can rate answers and say why an answer was not good. Use the feedback to adjust a bot's instructions, knowledge and parameters. The feedback is stored with the message in the conversation's `MessageMap`, which the queries below return; [this notebook](../examples/notebooks/feedback_analysis_example.ipynb) shows an analysis in Jupyter.

![](./imgs/feedback_loop.png)

![](./imgs/feedback-using-claude-chat.png)

<a id="notes"></a>

### Usage analysis data

Every hour (at minute 5) the stack exports the changes of the conversation table in the previous hour to S3, as a DynamoDB incremental export with new and old images. [Amazon Athena](https://aws.amazon.com/athena/) queries these exports, and Bot Analytics reads them.

- The exports hold the full text of conversations, also of conversations that users later deleted (in the old images). They expire after `usageAnalysisRetentionDays` (default 90), like the Athena query results, so analysis covers that period. Limit access to the bucket and to Athena accordingly.
- For a large conversation (message map over 300 KB), `MessageMap` holds only the `system` entry; the messages are in the large message bucket at the item's `LargeMessagePath`.
- Database and table: `bedrockchatstack_usage_analysis.ddb_export` for `default`, `<env-prefix>_bedrockchatstack_usage_analysis.<env-prefix>_ddb_export` otherwise (for example `dev_bedrockchatstack_usage_analysis.dev_ddb_export`).
- Run the queries in the Athena query editor with the workgroup of output `UsageAnalysisWorkgroup…`.
- `datehour` is the hour of the export in UTC, `yyyy/mm/dd/hh`.

Conversations of one bot (`bot-id` is the end of the URL of the bot's management page, `/admin/bot/<bot-id>`):

```sql
SELECT
    d.newimage.PK.S AS UserId,
    d.newimage.SK.S AS ConversationId,
    d.newimage.MessageMap.S AS MessageMap,
    d.newimage.TotalPrice.N AS TotalPrice,
    d.newimage.CreateTime.N AS CreateTime,
    d.newimage.LastMessageId.S AS LastMessageId,
    d.newimage.BotId.S AS BotId,
    d.datehour AS DateHour
FROM
    bedrockchatstack_usage_analysis.ddb_export d
WHERE
    d.newimage.BotId.S = '<bot-id>'
    AND d.datehour BETWEEN '<yyyy/mm/dd/hh>' AND '<yyyy/mm/dd/hh>'
    AND d.Keys.SK.S LIKE CONCAT(d.Keys.PK.S, '#CONV#%')
ORDER BY
    d.datehour DESC;
```

Conversations of one user (`user-id` is the user's `sub` attribute in Cognito; the bot pages show only the owner's email):

```sql
SELECT
    d.newimage.PK.S AS UserId,
    d.newimage.SK.S AS ConversationId,
    d.newimage.MessageMap.S AS MessageMap,
    d.newimage.TotalPrice.N AS TotalPrice,
    d.newimage.CreateTime.N AS CreateTime,
    d.newimage.LastMessageId.S AS LastMessageId,
    d.newimage.BotId.S AS BotId,
    d.datehour AS DateHour
FROM
    bedrockchatstack_usage_analysis.ddb_export d
WHERE
    d.newimage.PK.S = '<user-id>'
    AND d.datehour BETWEEN '<yyyy/mm/dd/hh>' AND '<yyyy/mm/dd/hh>'
    AND d.Keys.SK.S LIKE CONCAT(d.Keys.PK.S, '#CONV#%')
ORDER BY
    d.datehour DESC;
```

In a named environment, replace `bedrockchatstack_usage_analysis.ddb_export` with the names above. Each export holds the conversation as it was after the last change in that hour, so a conversation appears once per hour in which it changed.

The `TableAccessRole` of the chat stack reads and writes the conversation and bot tables. It trusts only roles under the IAM path `/bedrock-chat/<env-prefix or default>/` and roles whose names start with the chat stack's name or with `ApiPublishmentStack`. The right to create IAM roles in the account is therefore as sensitive as access to the tables.

## Deploying

### First deployment

Deploy with the CDK as in the [README](../README.md#deploy-using-cdk) (`npm ci` and `npx cdk bootstrap` in `cdk`, then `npx cdk deploy --all`, with `-c envName=<env-name>` for a named environment). `scripts/deploy.py` can also make the first deployment: it skips the alarm topic check while the chat stack does not exist. Set `alarmEmail` before and confirm the subscription email from AWS afterwards; later deploys refuse to run while the alarm topic has no confirmed subscriber, unless `--allow-unwatched` is passed.

Where the deployment's values go depends on where the parameters come from ([README](../README.md#alarms-and-api-throttling)). With `cdk.json`, keep the deployment's own values (for example `bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd`, `alarmEmail`) in `cdk/cdk.context.json`, which Git ignores; `cdk.json` wins for the keys that it defines. Do not run `cdk context --clear`, which empties that file. A deploy without a value that you passed with `-c` before reverts it, and an empty `alarmEmail` removes the email subscription.

### Deploying a change

[scripts/deploy.py](../scripts/deploy.py) deploys the commit at the tip of a remote branch after checking that it passed CI, and records the release:

```sh
scripts/deploy.py --profile <profile> --region <stack region> [--branch v3] [--env-name <env-name>] \
  [--ci github|none] [--allow-unwatched] [--yes]
```

It needs Python 3, the AWS CLI, with `--ci github` the [GitHub CLI](https://cli.github.com/) signed in with read access to the repository's checks, Node.js with `npm ci` done in `cdk`, and Docker for the Lambda images. It runs these steps and stops at the first failure:

1. The working tree has no changes, untracked files included (`git status --porcelain` is empty).
2. After `git fetch origin <branch>`, HEAD is `origin/<branch>` (default `v3`).
3. CI passed (`--ci github`, the default; `--ci none` skips this step for other CI systems, and the release record then has no `ci_run`): the check runs of HEAD and, if HEAD is the merge commit of a pull request, those of the pull request's head commit. A check named `ci-ok` must be among them and have succeeded, and every other check must be completed with success, skipped or neutral. A merge commit runs only the push workflows of the packages it changes, which is why the pull request's checks count.
4. `npx cdk ls --long --json` lists the stacks of the environment and their regions; one must end in `BedrockChatStack`.
5. That stack has exactly one SNS topic, and the topic has at least one confirmed subscription. A first deployment (the stack does not exist yet) skips this step, and `--allow-unwatched` skips it for a deployment without an alarm email.
6. It shows `npx cdk diff --all` and asks `Deploy these changes? [y/N]` (`--yes` skips the question), then runs `npx cdk deploy --all --require-approval never`.
7. It writes the release record to the SSM parameter `/ops/bedrock-chat/<stage>/release` in `--region`: `ts`, `project`, `stage`, `git_sha`, `dirty` (false), `image_digests` (empty), `ci_run` (the URL of the `ci-ok` run), `deployer_arn` and `stacks` (the app's stacks in `CREATE_COMPLETE` or `UPDATE_COMPLETE`). A failed deploy writes no record.

`--env-name` passes `-c envName=<env-name>` to the CDK and records the stage `<env-name>`; without it (the environment `default`) the stage is `prod`. The CDK commands run with `AWS_PROFILE` and `AWS_REGION` set to `--profile` and `--region`. Published API stacks and knowledge base stacks are not part of the app; they are built by CodeBuild when users publish APIs or sync knowledge.

The parameter's version history is the release log:

```sh
aws ssm get-parameter-history --profile <profile> --region <stack region> \
  --name /ops/bedrock-chat/<stage>/release --query 'Parameters[].Value'
```

### Rolling back

`scripts/deploy.py` deploys only the tip of a remote branch. To go back to an earlier release, take its `git_sha` from the release log, push a branch that points at it, check that branch out and deploy it:

```sh
git push origin <git_sha>:refs/heads/rollback-<date>
git fetch origin rollback-<date> && git checkout --detach origin/rollback-<date>
scripts/deploy.py --profile <profile> --region <stack region> --branch rollback-<date> [--env-name <env-name>]
```

The `scripts/deploy.py` that runs is the one of that commit: commits before #118 do not know `--ci` and `--allow-unwatched`, and commits before #95 have no `scripts/deploy.py`. For those, run `npx cdk deploy --all` in `cdk/` (with `-c envName=<env-name>` for a named environment) and write the release record by hand, or leave it. The CI checks of that commit are the ones it got when it was merged. A rollback across a change of the tables' indexes or a data migration needs the same care as an [upgrade](#upgrading).

### After deploying

Run the end-to-end checks in [tools/e2e](../tools/e2e/README.md). They call Bedrock and create and delete a temporary user in the deployment, so run them where you may test.

## Monitoring

### Alarms

The chat stack's alarms notify its SNS topic (outputs `MonitoringAlarmTopicArn…` and `AlarmTopicArnExport`, the latter exported as `BedrockClaudeChatAlarmTopicArn`, with `<env-name>-` in front for a named environment) when they go into ALARM and again when they return to OK. `alarmEmail` subscribes one email address; other subscribers can be added to the topic. Every alarm email has an unsubscribe link, and one click stops all alarms until `scripts/deploy.py` notices it. To prevent that, do not open the link in the confirmation email: copy its `Token` parameter and confirm with `aws sns confirm-subscription --topic-arn <arn> --token <token> --authenticate-on-unsubscribe true`; unsubscribing then needs AWS credentials. Opening the link confirms the subscription without this protection. The subscription belongs to the stack, so to protect one confirmed that way, deploy once without `alarmEmail` (which removes it) and once with it again (with `--allow-unwatched`, since the topic has no subscriber then), then confirm the new email as above; do not unsubscribe or subscribe it by hand. Every alarm evaluates one period, treats missing data as not breaching, and is named `bedrock-chat-<stage>-<condition>` ([monitoring.ts](../cdk/lib/constructs/monitoring.ts)). Alarm names are unique per region, so an environment named `prod`, which shares the stage of `default`, must be in another account or region.

| Alarm | Fires when | First check |
|---|---|---|
| `bedrock-chat-<stage>-api-server-errors` | The HTTP API answers 5xx at least once in 5 minutes. | Errors in the REST API handler's log. |
| `bedrock-chat-<stage>-chat-errors` | The chat handler logs `Failed to run stream handler`, `Bedrock request failed` or `Bedrock throttled the request` at least once in 5 minutes. | Errors in the chat handler's log; for throttling, the Bedrock quotas of the model. |
| `bedrock-chat-<stage>-web-socket-handler-errors` | The chat handler Lambda fails (timeout, out of memory, init error) at least once in 5 minutes. | `Task timed out` and `Runtime.` errors in the chat handler's log. |
| `bedrock-chat-<stage>-chat-connection-authorizer-errors` | The WebSocket authorizer fails or logs `Failed to fetch the signing keys`, at least once in 5 minutes. New chats cannot connect. | The authorizer's log. |
| `bedrock-chat-<stage>-web-socket-handler-throttles` | Lambda concurrency limits throttle the chat handler at least once in 5 minutes. These are not the API Gateway 429s of `apiThrottleRateLimit`. | The account's Lambda concurrency. |
| `bedrock-chat-<stage>-knowledge-sync-failures` | An execution of the knowledge sync state machine fails, times out or is aborted. | The execution in Step Functions (output `EmbeddingStateMachineArn`); [Knowledge sync recovery](#knowledge-sync-recovery). |
| `bedrock-chat-<stage>-bot-knowledge-sync-failures` | A bot's sync fails (`Knowledge sync failed` in the sync status handler's log). The execution itself succeeds. | The reason on the bot's edit page; [Knowledge sync recovery](#knowledge-sync-recovery). |
| `bedrock-chat-<stage>-sync-status-handler-errors` | Recording a sync result fails. A bot may stay `QUEUED` or `RUNNING`, or the knowledge base stack of a bot deleted during its sync may be left running. | The sync status handler's log; `BrChatKbStack*` stacks without a bot. |
| `bedrock-chat-<stage>-bot-removal-failures` | A message is in the bot removal dead-letter queue. | [Bot removal recovery](#bot-removal-recovery). |
| `bedrock-chat-<stage>-usage-export-errors` | The hourly usage analysis export fails. That hour is missing from usage analysis. | The export handler's log; [Re-running a usage export](#re-running-a-usage-export). |
| `bedrock-chat-<stage>-bot-usage-update-failures` | Updating a bot's usage fails at least once in an hour. The answers are saved. | Errors in the chat handler's log. |
| `bedrock-chat-<stage>-internet-search-failures` | An internet search fails at least once in an hour, for example an exhausted search plan (Tavily answers HTTP 433 when the account's limit is reached), a rejected key or a `webSearchRegion` without AgentCore Web Search. The model answers without the search. | `Internet search failed` in the chat handler's log. |
| `bedrock-chat-<stage>-daily-chat-cost` | The chat cost of a day reaches `dailyChatCostAlarmUsd` (default 100; 0 removes the alarm). | [Costs](#costs). |

Each published API stack adds five alarms on the same topic, named `bedrock-chat-<stage>-api-<bot id in lower case>-<condition>`, each at least once in 5 minutes ([api-publishment-stack.ts](../cdk/lib/api-publishment-stack.ts)):

| Condition | Fires when |
|---|---|
| `failed-answers` | The queue consumer could not answer a message and recorded the failure for the client. |
| `chat-queue-dlq-messages` | A message reached the API's dead-letter queue. |
| `api-handler-errors` | The API handler Lambda failed. |
| `sqs-consume-handler-errors` | The queue consumer Lambda failed outside the answers it records, for example a timeout or an init error. |
| `api-server-errors` | The API answered with a 5XX: FastAPI turns the handler's exceptions into 500 responses, which the Lambda error metric does not count. |

A published API keeps the alarms of the version it was published with; see [Upgrading](#upgrading).

### Dashboard

The CloudWatch dashboard `bedrock-chat-<stage>-<stack region>` (output `MonitoringDashboardName…`) shows two weeks by default:

- the state of every chat stack alarm;
- the cost per day by component, from `Ops/CostUSD`, with the daily cost alarm's threshold;
- the chat handler's invocations, errors, throttles and p95 duration;
- answers by model from the chat handler's `answer_metrics` lines: count, time to first text (p50, p95), p95 duration, output tokens and USD;
- the HTTP API's requests, 4xx and 5xx;
- succeeded and failed knowledge syncs per day.

### Logs

The Lambda functions of the app keep their logs for three months. The backend writes one JSON object per log record with `ts`, `level`, `logger`, `msg`, `project`, `stage`, `component` (the function name), `run_id` while an answer is written, and `exception` for errors; values that look like secrets are replaced with `[redacted]`. Lambda's own lines (`START`, `REPORT`, `Task timed out`) are plain text.

The log groups are named after the stack and the construct, followed by a hash, for example `BedrockChatStack-WebSocketHandlerV2LogGroup…`:

| Function | Log group name contains |
|---|---|
| Chat (WebSocket) handler | `WebSocketHandlerV2LogGroup` |
| WebSocket authorizer | `WebSocketConnectAuthorizerLogGroup` |
| REST API handler | `BackendApiHandlerV2LogGroup` |
| Knowledge sync status handler | `EmbeddingUpdateSyncStatusHandlerLogGroup` |
| Bot removal handler | `EmbeddingBotRemovalHandlerLogGroup` |
| Usage analysis export | `UsageAnalysisExportHandlerLogGroup` |
| Published API handler and queue consumer | `ApiHandlerLogGroup`, `SqsConsumeHandlerLogGroup` in `ApiPublishmentStack<bot id>` |

Chats in the app write their answers in the chat handler's log, REST API calls in the REST API handler's log, and published APIs in their queue consumer's log.

### Answer metrics

Every chat answer, also a failed one (`stop_reason` `error`) or one the user stopped (`cancelled`), writes one JSON line ([chat_strands.py](../backend/app/strands_integration/chat_strands.py)):

| Field | Meaning |
|---|---|
| `event` | `answer_metrics` |
| `project`, `stage`, `run_id` | The project and stage (tags of the deployment), and the answer's run id. |
| `model` | The app's model ID, as in `MODELS` of [model_registry.py](../backend/app/model_registry.py). |
| `stop_reason` | The model's stop reason, or `error` or `cancelled`. |
| `ttft_ms` | Time from the start of the agent run to the first streamed text or reasoning, after any tools that ran before it; null if nothing was streamed. |
| `duration_ms` | Time of the whole run, tools included. |
| `model_calls` | The number of model calls of the run. |
| `input`, `output`, `cache_read_input`, `cache_write_input` | Tokens of the run. |
| `usd_micros` | The price of the run's model calls in millionths of a USD. |

### Usage events and cost metrics

Every paid call that the app prices writes a usage event, one JSON line ([metrics.py](../backend/app/metrics.py), [ops_helper.py](../backend/app/ops_helper.py)):

- `event` `usage`, `ts`, `project`, `stage`, `run_id`;
- `component`: `answer`, `title`, `page_summary` (summarising a page found by internet search) or `internet_search`;
- `provider` (`bedrock`, `aws` or `tavily`), `model` (the Bedrock model ID, or the search product), `kind` (`llm` or `search`);
- the counts: `input`, `output`, `cache_read`, and `cache_write_5m` or `cache_write_1h` with `cache_ttl` for cache writes, or `units` for searches;
- `usd_micros`, null when the price is unknown (never 0 for unknown), and `price_version`, the date of the price table.

The calls of one answer share its `run_id`; a title is generated in a request of its own. With each event the app publishes:

- `CostUSD` (and `Units` for searches) in the namespace `Ops`, with the dimensions `Project`, `Stage` and `Project`, `Stage`, `Component`, when the price is known;
- `ChatCost` in the namespace `BedrockChat` (`BedrockChat/<env-prefix>` in a named environment), which the daily cost alarm sums. Published APIs publish to the same namespace.

The same namespace also has `BotUsageUpdateFailures`, `InternetSearchFailures`, `ModelCallLimitReached`, `FailedAnswers` (by `PublishedApiId`) and the log filter counts `ChatErrorCount`, `SigningKeyFetchFailureCount` and `BotKnowledgeSyncFailureCount`.

### Logs Insights queries

Run these in CloudWatch Logs Insights on the log groups above. `output` is a reserved word in Logs Insights, so the token field is written `` `output` ``.

Latency, tokens and cost by model:

```
filter event = "answer_metrics"
| stats count(*) as answers, pct(ttft_ms, 50) as ttft_p50, pct(ttft_ms, 95) as ttft_p95, pct(duration_ms, 50) as p50, pct(duration_ms, 95) as p95, sum(`output`) as output_tokens, sum(cache_read_input) as cache_read_tokens, sum(cache_write_input) as cache_write_tokens, sum(usd_micros) / 1000000 as usd by model
| sort answers desc
```

Failed and stopped answers:

```
filter event = "answer_metrics" and stop_reason in ["error", "cancelled"]
| stats count(*) as answers by model, stop_reason
```

Cost by component:

```
filter event = "usage"
| stats count(*) as calls, sum(usd_micros) / 1000000 as usd by component, model
| sort usd desc
```

Everything about one answer (its run id is in the answer's log records and events):

```
filter run_id = "<run id>"
| fields @timestamp, event, level, msg, component, model, usd_micros
| sort @timestamp asc
```

Errors:

```
filter level = "ERROR"
| fields @timestamp, logger, msg, run_id, exception
| sort @timestamp desc
| limit 50
```

Lambda failures that end an invocation before the handler logs:

```
filter @message like /Task timed out|Runtime\./
| fields @timestamp, @message
| sort @timestamp desc
```

## Costs

The app prices what it calls with the list prices in [model_registry.py](../backend/app/model_registry.py) (`PRICE_VERSION` is their date):

- model calls for answers, titles and page summaries;
- AgentCore Web Search at 0.007 USD per query (`WEB_SEARCH_PRICE_PER_QUERY`, the price after the free monthly queries).

Not counted: Tavily searches (billed in credits on the account's plan; their events have `usd_micros` null), Brave, Firecrawl and DuckDuckGo searches (no event), Bedrock Agent calls, knowledge base retrieval and ingestion (including the parsing model), the tokens of a model call that the user stopped (it reports no usage), and the infrastructure. Use AWS Cost Explorer for the bill: every stack, including knowledge base and published API stacks, is tagged `Project` = `bedrock-chat`, `Stage` = `<stage>` and `ManagedBy` = `cdk`; activate them as cost allocation tags to group the costs by them.

Where to look:

- The dashboard's cost widget and the `daily-chat-cost` alarm; set `dailyChatCostAlarmUsd` near the deployment's real daily cost.
- The cost by component query above, and Bot Analytics for the bots that cost the most. Bot Analytics uses the conversations' `TotalPrice`, the same model prices.
- Infrastructure that bills while idle: the OpenSearch Serverless collection of the bot store (`enableBotStore`) and the collection of every bot with a dedicated knowledge base (limited by `maxDedicatedKnowledgeBasesPerUser`). A `BrChatKbStack*` stack whose bot is gone keeps billing; see [Bot removal recovery](#bot-removal-recovery).
- The large message bucket keeps the earlier version of every save of a large conversation for 30 days, so it holds about a month of saves.

Claude's prompt cache lives for an hour (`CLAUDE_CACHE_TTL` in `model_registry.py`). Cache writes cost 2 times the input price instead of 1.25 times for five minutes, and reads 0.1 times either way, so an hour pays off when follow-up messages often come 5 to 60 minutes later. To check that for a deployment, compare the gaps between the messages of conversations with `cache_read_input` and `cache_write_input` in the answer metrics.

## Runbooks

### Knowledge sync recovery

While a bot's knowledge sync is queued or running, its owner cannot save the bot (409 with the error code `knowledge_base_syncing`). A sync that timed out or was aborted leaves the bot `RUNNING`. Then:

1. Check in the Bedrock console (Bedrock region) and in CloudFormation that the earlier ingestion job and the knowledge base stack build have ended. A new sync that overlaps them can fail again.
2. An administrator saves the bot, which queues a new sync. Saving a bot whose sync failed retries the sync even if nothing changed; the retry ingests the bot's files that are missing or failed, and removes the files deleted before the failure, for dedicated and shared knowledge bases alike.
3. Alternatively the owner or an administrator deletes the bot.

To queue many bots at once, set `SyncStatus='QUEUED'` on them in the bot table and start the state machine (output `EmbeddingStateMachineArn`), as in [Multi-Tenant Usage of Knowledge Base](../README.md#multi-tenant-usage-of-knowledge-base).

A bot can be deleted during a sync. When the sync ends, it deletes the knowledge base stack it built for the deleted bot. If that delete request fails, `sync-status-handler-errors` fires. A stack whose deletion fails later (`DELETE_FAILED`) raises no alarm: look in CloudFormation in the Bedrock region for `BrChatKbStack*` stacks whose bot no longer exists and delete them.

### Bot removal recovery

Deleting a bot removes its resources asynchronously ([bot_remove.py](../backend/app/bot_remove.py)): its knowledge base stack, its published API, its documents in the shared knowledge bases, its files, its search API key secrets and the conversations of its API's clients. The removal handler, triggered by the bot table's stream, retries a failed record up to five times within 12 hours, then sends it to the bot removal dead-letter queue, and `bot-removal-failures` fires.

The queue message records only the position in the DynamoDB stream, not the bot. To recover:

1. Find the bot in the bot removal handler's log:

   ```
   filter @message like /Removing bot|Failed to clean up bot|Skipping event|Task timed out/
   | fields @timestamp, @message
   | sort @timestamp desc
   ```

   A failure logs `Failed to clean up bot <bot id> of user <user id>` with the error of the step that failed. A removal that timed out logs no failure; its last `Removing bot <bot id> of user <user id>` is followed by `Task timed out`.
2. Fix the cause, for example a stack in `DELETE_FAILED` (delete it in CloudFormation in the Bedrock region) or a missing permission.
3. Check that the bot item is really gone, because the handler removes the resources of whatever bot the keys name, also of a bot that still exists. This must print nothing:

   ```sh
   aws dynamodb get-item --region <stack region> --table-name <BotTableNameV3 output> \
     --key '{"PK": {"S": "<user id>"}, "SK": {"S": "BOT#<bot id>"}}'
   ```

4. Run the handler again for the bot. Every step is idempotent, so the steps that already succeeded do nothing. The function name is output `BotRemovalHandlerName`; run the commands in the stack region, not the Bedrock region. A removal can take up to the function's 15-minute timeout, so the CLI's read timeout is raised and its retries are turned off:

   ```sh
   cat > removal.json <<JSON
   {"Records": [{"dynamodb": {"Keys": {"PK": {"S": "<user id>"}, "SK": {"S": "BOT#<bot id>"}}}}]}
   JSON
   AWS_MAX_ATTEMPTS=1 aws lambda invoke --region <stack region> \
     --function-name <BotRemovalHandlerName> --cli-read-timeout 900 \
     --cli-binary-format raw-in-base64-out --payload file://removal.json result.json
   ```

   The retry succeeded when the output has no `FunctionError`, `result.json` holds `null`, and the function's log for this run has neither `Failed to clean up bot` nor `Skipping event` (which means that the keys did not name a bot).
5. Delete the message from the dead-letter queue (output `BotRemovalDeadLetterQueueUrl`) so that the alarm clears:

   ```sh
   QUEUE_URL=<BotRemovalDeadLetterQueueUrl>
   aws sqs receive-message --region <stack region> --queue-url "$QUEUE_URL" \
     --attribute-names SentTimestamp --query 'Messages[].[ReceiptHandle,Body]'
   aws sqs delete-message --region <stack region> --queue-url "$QUEUE_URL" \
     --receipt-handle <ReceiptHandle>
   ```

### Restoring conversations

A conversation is an item of the conversation table with the keys `<user id>` and `<user id>#CONV#<conversation id>`. Its related documents (the sources of its answers) are items with the sort key `<user id>#RELATED_DOCUMENT#<conversation id>#<source id>`. A large conversation keeps its messages in the large message bucket under `<user id>/<conversation id>/`, at the key in the item's `LargeMessagePath`. Deleting a conversation deletes all of these. They can be restored for a while:

- The conversation and bot tables have point-in-time recovery (35 days).
- The large message bucket is versioned and keeps deleted and overwritten objects for 30 days. Every save of a large conversation writes a new key, `<user id>/<conversation id>/message_map-<id>.json`, and deletes the previous one, so a key is never overwritten.

Restore the item and its large messages from the same point in time, so that the item's `LargeMessagePath` names messages that belong to it. In the stack region:

1. Restore the table to a new table at a time before the change, and wait for it:

   ```sh
   aws dynamodb restore-table-to-point-in-time --region <stack region> \
     --source-table-name <ConversationTableNameV3> --target-table-name <ConversationTableNameV3>-restore \
     --restore-date-time <time, for example 2026-01-31T09:00:00Z>
   aws dynamodb wait table-exists --region <stack region> --table-name <ConversationTableNameV3>-restore
   ```

2. Copy the item back into the live table:

   ```sh
   aws dynamodb get-item --region <stack region> --table-name <ConversationTableNameV3>-restore \
     --key '{"PK": {"S": "<user id>"}, "SK": {"S": "<user id>#CONV#<conversation id>"}}' \
     --query Item > item.json
   aws dynamodb put-item --region <stack region> --table-name <ConversationTableNameV3> --item file://item.json
   ```

   For a deleted conversation, also copy its related documents: query the restored table with `--key-condition-expression 'PK = :pk AND begins_with(SK, :sk)'` and `:sk` = `<user id>#RELATED_DOCUMENT#<conversation id>#`, and put each item back the same way.
3. If the item has `LargeMessagePath`, delete the delete marker of that key so that the object is current again:

   ```sh
   aws s3api list-object-versions --region <stack region> --bucket <LargeMessageBucketName> \
     --prefix <LargeMessagePath> --query 'DeleteMarkers[?IsLatest].VersionId' --output text
   aws s3api delete-object --region <stack region> --bucket <LargeMessageBucketName> \
     --key <LargeMessagePath> --version-id <delete marker version id>
   ```

4. Delete the restored table (`aws dynamodb delete-table`; if it has deletion protection, first `aws dynamodb update-table --no-deletion-protection-enabled`) and the local `item.json`, which holds the user's conversation.

A deleted bot cannot be restored this way: its knowledge base, files and published API are deleted by the removal handler.

### Deleting a user's data

Deleting a user in Cognito does not delete their conversations, settings (custom instructions) or bots. [delete_user_data.py](../backend/scripts/delete_user_data.py) deletes the user's conversations with their large messages and related documents, their settings, and every bot-table item under the user (their bots, and their links to other users' shared bots).

1. Find the user id, the user's `sub` attribute. It differs from the Username for users who sign in with an external identity provider:

   ```sh
   aws cognito-idp admin-get-user --region <stack region> --user-pool-id <AuthUserPoolId output> \
     --username <username> --query "UserAttributes[?Name=='sub'].Value" --output text
   ```

2. Check that none of the user's bots is being published. The script deletes the bot items directly, without the API's check for publications in progress.
3. From `backend` (after `poetry install`), with credentials for the deployment account and the outputs of the chat stack, run the script without `--yes` to see what it would delete, then with `--yes`:

   ```sh
   AWS_PROFILE=<profile> PYTHONPATH=. CONVERSATION_TABLE_NAME=<ConversationTableNameV3> BOT_TABLE_NAME=<BotTableNameV3> \
     LARGE_MESSAGE_BUCKET=<LargeMessageBucketName> REGION=<stack region> \
     poetry run python scripts/delete_user_data.py <user id> [--yes]
   ```

4. Deleting the bot items triggers the bot removal, which deletes the bots' knowledge base stacks, documents, published APIs and the conversations of those APIs' clients. Other users lose access to the bots this user shared. Watch `bot-removal-failures`, and check afterwards that no `ApiPublishmentStack<bot id>` or `BrChatKbStack<bot id>` stack of the user's bots is left.
5. Delete the user in Cognito if that has not been done.

Deleted items stay in the tables' point-in-time recovery for up to 35 days and the large messages' earlier versions for 30 days, and the usage analysis exports expire after `usageAnalysisRetentionDays`. Unpublishing an API keeps its clients' conversations; they are deleted when the bot is deleted.

### Re-running a usage export

The export handler exports the hour before the hour of the event's `time`, and uses the event's `id` so that a retried event starts the export once. To export a missed hour, for example 09:00 to 10:00 UTC, find the function and invoke it with a new id:

```sh
aws cloudformation list-stack-resources --region <stack region> --stack-name BedrockChatStack \
  --query "StackResourceSummaries[?ResourceType=='AWS::Lambda::Function' && starts_with(LogicalResourceId, 'UsageAnalysisExportHandler')].PhysicalResourceId" \
  --output text
aws lambda invoke --region <stack region> --function-name <export function> \
  --cli-binary-format raw-in-base64-out \
  --payload '{"id": "manual-<yyyymmddhh>", "time": "<yyyy-mm-dd>T10:05:00Z"}' result.json
```

## Upgrading

Read [Upgrading an Existing Deployment](../README.md#upgrading-an-existing-deployment) in the README first, then deploy as in [Deploying a change](#deploying-a-change) and run the end-to-end checks.

- DynamoDB adds only one global secondary index per table update. The conversation table has `SKIndex` and `ConversationListIndex`. If it has neither (DynamoDB console > the table > Indexes), deploy commit `d095ec1` first with `npx cdk deploy --all` (adds `ConversationListIndex`; `scripts/deploy.py` deploys only branch tips), then the current version. Deployments of upstream v3 have `SKIndex` and upgrade in one step.
- From upstream: the usage analysis export bucket and the Athena query result bucket get an expiration of `usageAnalysisRetentionDays` (default 90), which deletes older exports; copy them first or raise the value. `CreatingBotAllowed` keeps its members, who joined automatically under upstream's default; review the group in Cognito (`autoJoinUserGroups` now defaults to `[]`).
- Published APIs keep the code and stack settings they were published with: the default throttle, alarms, cost metric and metric namespace. Publish each API again after upgrading: remove the publication and publish the bot again (an API cannot be published over an existing one). The new stack has a new endpoint URL and new API keys; hand them to the clients. The clients' conversations are kept. An API published before a search engine was added cannot load its bot once the bot uses that engine, for example AgentCore Web Search, so publish it again before switching the engine, and again after changing `webSearchRegion`.
