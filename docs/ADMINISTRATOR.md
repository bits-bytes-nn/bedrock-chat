# Administrative features

## Prerequisites

The admin user must be a member of group called `Admin`, which can be set up via the management console > Amazon Cognito User pools or aws cli. Note that the user pool id can be referred by accessing CloudFormation > BedrockChatStack > Outputs > `AuthUserPoolIdxxxx`.

![](./imgs/group_membership_admin.png)

## Mark public bots as Essential

Public bots can be marked as "Essential" by administrators. Bots marked as Essential will be featured in the "Essential" section of the bot store, making them easily accessible to users. This allows administrators to pin important bots that they want all users to use. Only bots shared with all users can be marked: choose **Mark as Essential** in the bot's ⋯ menu.

### Examples

- HR Assistant Bot: Helps employees with HR-related questions and tasks.
- IT Support Bot: Provides assistance for internal technical issues and account management.
- Internal Policy Guide Bot: Answers frequently asked questions about attendance rules, security policies, and other internal regulations.
- New Employee Onboarding Bot: Guides new hires through procedures and system usage on their first day.
- Benefits Information Bot: Explains company benefit programs and welfare services.

![](./imgs/admin_bot_menue.png)
![](./imgs/bot_store.png)

## Feedback loop

The output from LLM may not always meet the user's expectations. Sometimes it fails to satisfy the user's needs. To effectively "integrate" LLMs into business operations and daily life, implementing a feedback loop is essential. Bedrock Chat is equipped with a feedback feature designed to enable users to analyze why dissatisfaction arose. Based on the analysis results, users can adjust the prompts, RAG data sources, and parameters accordingly.

![](./imgs/feedback_loop.png)

![](./imgs/feedback-using-claude-chat.png)

Data analysts can access to conversation logs using [Amazon Athena](https://aws.amazon.com/jp/athena/). If they want to analyze the data by [Jupyter Notebook](https://jupyter.org/), [this notebook example](../examples/notebooks/feedback_analysis_example.ipynb) can be a reference.

## Dashboard

The CloudWatch dashboard `bedrock-chat-<stage>-<region>` (stack output `DashboardName`) shows the alarms, the cost per day by component (`Ops/CostUSD`, with the daily cost alarm's line), the chat handler's invocations, errors, throttles and p95 duration, the answers by model from `answer_metrics` (count, time to first text, p95 duration, output tokens, USD), the HTTP API's requests and errors, and knowledge syncs. The error alarms fire on one failure in their period.

The admin page of the app also provides a basic overview of public bot usage, aggregating data for each bot over specified time periods and sorting the results by usage fees.

![](./imgs/admin_bot_analytics.png)

## Notes

- As stated in the [architecture](../README.md#architecture), the admin features will refer to the S3 bucket exported from DynamoDB. Please note that since the export is performed once every hour, the latest conversations may not be reflected immediately.

- The exports contain the full text of conversations, including conversations that users deleted. They expire after `usageAnalysisRetentionDays` (default 90), so usage analysis covers that period. Restrict access to the bucket and Athena accordingly.

- The `TableAccessRole` of `BedrockChatStack` reads and writes the conversation and bot tables. It trusts only roles under the IAM path `/bedrock-chat/<env>/` (`default` for the default environment) and roles named after this stack or `ApiPublishmentStack*`. Creating roles is therefore as sensitive as access to the tables.

- In public bot usages, bots that have not been used at all during the specified period will not be listed.

> [!Important]
> If you're using multiple environments (dev, prod, etc.), the Athena database name will include the environment prefix. Instead of `bedrockchatstack_usage_analysis`, the database name will be:
>
> - For default environment: `bedrockchatstack_usage_analysis`
> - For named environments: `<env-prefix>_bedrockchatstack_usage_analysis` (e.g., `dev_bedrockchatstack_usage_analysis`)
>
> Additionally, the table name will include the environment prefix:
>
> - For default environment: `ddb_export`
> - For named environments: `<env-prefix>_ddb_export` (e.g., `dev_ddb_export`)
>
> Make sure to adjust your queries accordingly when working with multiple environments.

## Download conversation data

You can query the conversation logs by Athena, using SQL. To download logs, open Athena Query Editor from management console and run SQL. Followings are some example queries which are useful to analyze use-cases. Feedback can be referred in `MessageMap` attribute.

### Query per Bot ID

Edit `bot-id` and `datehour`. `bot-id` is shown in the URL of the bot's page, which opens from **Admin Panel** > **Bot Analytics** or **API Management**: `https://xxxx.cloudfront.net/admin/bot/<bot-id>`.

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

> [!Note]
> If using a named environment (e.g., "dev"), replace `bedrockchatstack_usage_analysis.ddb_export` with `dev_bedrockchatstack_usage_analysis.dev_ddb_export` in the query above.

### Query per User ID

Edit `user-id` and `datehour`. `user-id` is the user's `sub` attribute in the Cognito user pool (Amazon Cognito console > User pools > Users); the bot pages show only the owner's email.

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

> [!Note]
> If using a named environment (e.g., "dev"), replace `bedrockchatstack_usage_analysis.ddb_export` with `dev_bedrockchatstack_usage_analysis.dev_ddb_export` in the query above.

## Deploying

`scripts/deploy.py` deploys a commit that is on the remote branch and passed CI:

```sh
scripts/deploy.py --profile <profile> --region <region>   # --branch v3 by default
```

It refuses to deploy when the working tree has changes, HEAD is not `origin/<branch>`, a CI check of HEAD or of the pull request merged as HEAD has not passed (ci-ok must be among them; a merge commit runs only the push workflows of the packages it changes) or the alarm topic has no confirmed subscriber. `--env-name <name>` deploys and records another CDK environment (stage `<name>`; the default environment's stage is `prod`). It then shows `cdk diff`, asks before deploying (`--yes` skips the question) and writes a release record (commit, CI run, deployer, stacks) to the SSM parameter `/ops/bedrock-chat/<stage>/release`, whose version history is the release log. To roll back, deploy the previous commit from its tag or branch the same way.

The deployment's own values (`bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd`, `alarmEmail` and so on) stay in the git-ignored `cdk/cdk.context.json`; never run `cdk context --clear` on it. After a deploy, run the end-to-end checks in [tools/e2e](../tools/e2e/README.md).

## Upgrading

See also [Upgrading an Existing Deployment](../README.md#upgrading-an-existing-deployment) in the README.

`npx cdk deploy --all` updates a deployment in place. DynamoDB adds only one secondary index per table update. If the conversation table has no global secondary index (DynamoDB console > Indexes), deploy commit `d095ec1` first, then v3. Deployments of upstream v3 have `SKIndex` and upgrade in one step.

When you upgrade from upstream:

- The usage analysis export and Athena query result buckets get an expiration of `usageAnalysisRetentionDays` (default 90), so older exports are deleted. Copy them first or raise the value.
- `CreatingBotAllowed` keeps its members, who all joined automatically before (`autoJoinUserGroups` now defaults to `[]`). Review the group in Cognito.

Published APIs keep the code and stack settings they were published with, including the default throttle, alarms, cost metric and metric namespace. Publish them again after upgrading. An API published before a search engine was added cannot load its bot once the bot uses that engine, for example AgentCore Web Search, so publish it again before switching the engine; publish again also after changing `webSearchRegion`.

## Knowledge sync recovery

While a bot's knowledge sync is queued or running, its owner cannot save the bot (409 with the error code `knowledge_base_syncing`). If the sync timed out or was aborted, the bot stays `RUNNING`: an administrator can save the bot, which queues a new sync, and the owner can delete it. Before saving, check that the earlier ingestion job and knowledge base stack build have ended (Bedrock console and CloudFormation); a new sync that overlaps them can fail again. Saving a bot whose sync failed retries the sync, even if nothing changed. The retry ingests the bot's files that are missing or failed and removes the files deleted before the failure, for dedicated and shared knowledge bases alike.

A bot can be deleted during a sync. When the sync ends, it deletes the knowledge base stack it built for the deleted bot. If the delete request fails, the alarm for failed sync status updates goes off; a stack whose deletion fails later (`DELETE_FAILED`) raises no alarm ([Alarms and API Throttling](../README.md#alarms-and-api-throttling)); look for `BrChatKbStack*` stacks in the Bedrock region whose bot no longer exists and delete them.

## Answer metrics

Every chat answer, also a failed or stopped one (`stop_reason` `error` or `cancelled`), writes one JSON line `{"event":"answer_metrics",...}` with its `run_id`, the model, the stop reason, the time from the start of the agent run to the first streamed text or reasoning (`ttft_ms`, after any tool runs before it), the time of the whole run with its tools (`duration_ms`), the model calls and the input, output and cache tokens. Chats in the app log it in the `WebSocketHandlerV2LogGroup*` log group of `BedrockChatStack`, the REST API in `BackendApiHandlerV2LogGroup*`, and published APIs in their `ApiPublishmentStack*` stacks. CloudWatch Logs Insights reads the fields of these lines directly; to see latency, tokens and cost per model, run this on those log groups:

```
filter event = "answer_metrics"
| stats count(*) as answers, pct(ttft_ms, 50) as ttft_p50, pct(ttft_ms, 95) as ttft_p95,
    pct(duration_ms, 50) as p50, pct(duration_ms, 95) as p95, sum(`output`) as output_tokens,
    sum(cache_read_input) as cache_read_tokens, sum(cache_write_input) as cache_write_tokens,
    sum(usd_micros) as usd_micros
  by model
```

Every paid call (the answer, the title, a page summary, an internet search) also writes a usage event (`{"event":"usage",...}` with `component`, `model`, tokens, `usd_micros` and `price_version`, the operator's OPS-1 format) and the `Ops/CostUSD` metric by `Project`, `Stage` and `Component`. The calls of one answer share its `run_id` (a title is its own request, with an empty `run_id`). Bedrock Agent and knowledge base retrieval calls are not counted. Searches whose price is unknown (Tavily bills credits on the account's plan) have `usd_micros` null rather than 0. Cost by component:

```
filter event = "usage"
| stats count(*) as calls, sum(usd_micros) as usd_micros by component, model
```

`usd_micros` is the price in millionths of a USD.

The price uses the list prices in `backend/app/model_registry.py`; a stopped model call reports no usage, so stopped answers miss its tokens. Claude caches for an hour (`CLAUDE_CACHE_TTL`): its writes cost 2x the input price instead of 1.25x for 5 minutes, which pays off when follow-up messages often come 5-60 minutes later. To check that for a deployment, compare the gaps between the messages of conversations with the cache token counts.

## Bot removal recovery

Deleting a bot removes its resources asynchronously: its knowledge base stack, published API, documents in shared knowledge bases, files, search API keys and the conversations of its API's clients. The removal handler retries a failed record up to five times, within 12 hours, then sends it to the bot removal dead-letter queue, and the `BotRemovalFailures` alarm goes off ([Alarms and API Throttling](../README.md#alarms-and-api-throttling)).

The queue message records only the position in the DynamoDB stream, not the bot. To recover:

1. Find the bot in the logs of the `BotRemovalHandler` function: `Failed to clean up bot <bot id> of user <user id>`, with the error of the step that failed. A removal that timed out logs no failure; its last `Removing bot <bot id> of user <user id>` is followed by `Task timed out`.
2. Fix the cause, for example a stack in `DELETE_FAILED` (delete it in CloudFormation in the Bedrock region) or a missing permission.
3. Check that the bot item is really gone: the handler removes the resources of whatever bot the keys name, also of a bot that still exists. `aws dynamodb get-item --region <stack region> --table-name <BotTableNameV3 output> --key '{"PK": {"S": "<user id>"}, "SK": {"S": "BOT#<bot id>"}}'` must print nothing.
4. Run the handler again for the bot. Every step is idempotent, so the steps that already succeeded do nothing:

   The function name is the `BotRemovalHandlerName` output of `BedrockChatStack`. Run the commands in the Region of that stack (not the Bedrock region). A removal can take up to the function's 15-minute timeout, so the read timeout of the CLI is raised and its retries are turned off:

   ```sh
   cat > removal.json <<JSON
   {"Records": [{"dynamodb": {"Keys": {"PK": {"S": "<user id>"}, "SK": {"S": "BOT#<bot id>"}}}}]}
   JSON
   AWS_MAX_ATTEMPTS=1 aws lambda invoke --region <stack region> \
     --function-name <BotRemovalHandlerName> --cli-read-timeout 900 \
     --cli-binary-format raw-in-base64-out --payload file://removal.json result.json
   ```

   The retry succeeded when the output has no `FunctionError`, `result.json` holds `null`, and the function's log for this run has neither `Failed to clean up bot` nor `Skipping event` (which means that the keys did not name a bot).
5. Delete the message from the dead-letter queue, whose URL is the `BotRemovalDeadLetterQueueUrl` output, so that the alarm clears:

   ```sh
   QUEUE_URL=<BotRemovalDeadLetterQueueUrl>
   aws sqs receive-message --region <stack region> --queue-url "$QUEUE_URL" \
     --attribute-names SentTimestamp --query 'Messages[].[ReceiptHandle,Body]'
   aws sqs delete-message --region <stack region> --queue-url "$QUEUE_URL" \
     --receipt-handle <ReceiptHandle>
   ```

## Deleting a user's data

Deleting a user in Cognito does not delete their conversations, settings (custom instructions) or bots. To delete them, run [delete_user_data.py](../backend/scripts/delete_user_data.py) from `backend` with the table names and the large message bucket from the `BedrockChatStack` outputs:

```sh
PYTHONPATH=. CONVERSATION_TABLE_NAME=... BOT_TABLE_NAME=... LARGE_MESSAGE_BUCKET=... REGION=... \
  poetry run python scripts/delete_user_data.py <user-id> [--yes]
```

The user id is the user's `sub` attribute in Cognito, which differs from the Username for users who sign in with an external identity provider. The script lists what it would delete unless you pass `--yes`. Deleting the bots also removes their knowledge base stacks, documents, published APIs and the conversations of those APIs' clients, and other users lose access to the bots this user shared.

The script deletes the bot items directly, without the API's check for publications in progress. Run it when none of the user's bots is being published, and afterwards check that no `ApiPublishmentStack*` stack of the user's bots is left in CloudFormation.

Deleted items stay in the tables' point-in-time recovery backups for up to 35 days, the large messages' earlier versions for 30 days, and the usage analysis exports expire after `usageAnalysisRetentionDays`. Unpublishing an API keeps its clients' conversations; they are deleted when the bot is deleted.

## Restoring conversations

A conversation is an item of the conversation table (`<user-id>` and `<user-id>#CONV#<conversation-id>`); a large one keeps its messages in the large message bucket under `<user-id>/<conversation-id>/` (the item's `LargeMessagePath`). Both can be restored for a while after they were deleted or overwritten:

- The tables have point-in-time recovery (35 days). Restore the table to a new table at a time before the change (`aws dynamodb restore-table-to-point-in-time --source-table-name <table> --target-table-name <table>-restore --restore-date-time <time>`), read the item from it, put it back into the live table, and delete the restored table.
- The large message bucket keeps deleted objects for 30 days. Every save of a large conversation writes a new key (`<user-id>/<conversation-id>/message_map-<id>.json`) and deletes the previous one, so a key is never overwritten: take the `LargeMessagePath` of the restored item, find that key's delete marker with `aws s3api list-object-versions --bucket <bucket> --prefix <LargeMessagePath>`, and delete the marker (`aws s3api delete-object --bucket <bucket> --key <LargeMessagePath> --version-id <delete-marker-version-id>`). Each save of a large conversation keeps such a copy for 30 days, so the bucket holds about the size of the last month's saves.

Restore the item and its large messages from the same point in time, so that the item's `LargeMessagePath` names messages that belong to it.
