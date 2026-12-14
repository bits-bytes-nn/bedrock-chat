# API publication

## Overview

A bot can be published as a standalone REST API, so that other applications use it without the chat UI. Each published bot gets its own CloudFormation stack, `ApiPublishmentStack<bot id>`, in the Region of the chat stack, with an API Gateway REST API, API keys, a usage plan for throttling and quotas, an SQS queue and two Lambda functions.

## Security

API keys identify clients but are not meant for authorization ([API Gateway usage plans](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html)). Published APIs are therefore also behind an AWS WAF web ACL that allows only the IP ranges in `publishedApiAllowedIpV4AddressRanges` and `publishedApiAllowedIpV6AddressRanges` (`cdk/cdk.json` or `parameter.ts`). The defaults allow every address, and at least one range is required. The chat stack creates one web ACL that all published APIs of the deployment share, so changing the ranges and deploying the chat stack applies to every published API. **Follow your organization's security policy.**

## Publish a bot

### Prerequisites

- The user is in the Cognito group `PublishAllowed` or `Admin`. Add users to groups in the Amazon Cognito console or with the AWS CLI; the user pool ID is the stack output `AuthUserPoolId...`.
- The user owns the bot or is an administrator.
- The bot is shared with all users. A published bot cannot change its visibility until its API is deleted.

![](./imgs/group_membership_publish_allowed.png)

### Steps

1. In the bot's menu, choose **API Publish Settings**.

   ![](./imgs/bot_api_publish_screenshot.png)

2. Set the optional throttling and quota, and the allowed origins for CORS (`*` or origins that start with `http://` or `https://`). See [Throttling and quotas](#throttling-and-quotas).

   ![](./imgs/bot_api_publish_screenshot2.png)

3. Publish. AWS CodeBuild deploys the API stack with `cdk deploy`, using the source that was uploaded when the chat stack was deployed. The page shows the CodeBuild and CloudFormation status until the deployment finishes.
4. When the API is deployed, the page shows the endpoint, `https://<api id>.execute-api.<region>.amazonaws.com/api`, and the API keys. The stack creates one key; add and delete keys on the same page.

   ![](./imgs/bot_api_publish_screenshot3.png)

While the publication build runs, publishing, deleting the API and deleting the bot return 409 with the error code `api_publishing`. Publishing while the previous API stack is still being deleted returns 409 with `api_unpublishing`. Try again after the build or the deletion finishes. While a bot has no API, `GET /bot/{bot_id}/publication` returns 404 with the error code `bot_not_published`.

### Throttling and quotas

The usage plan of the API limits each API key; API Gateway answers requests over the limits with 429.

| Setting | Values | Default |
|---|---|---|
| Throttling | Rate limit (requests per second) and burst limit | Rate 10, burst 20 (`DEFAULT_PUBLISHED_API_THROTTLE` in `cdk/bin/api-publish.ts`), so that a leaked key cannot run up model costs unchecked |
| Quota | Request limit per `DAY`, `WEEK` or `MONTH` | None |

Throttling (rate and burst) and quota (limit and period) are each set completely or not at all, with positive values; otherwise the publish request is rejected with 422. The limits are fixed when the API is published; to change them, delete the API and publish it again.

Answers are generated with at most 10 concurrent Lambda invocations per published API (`CONSUMER_MAX_CONCURRENCY` in `cdk/lib/api-publishment-stack.ts`), so a burst of requests waits in the queue.

## API reference

Every request needs the header `x-api-key: <API key>`; API Gateway rejects requests without a valid key with 403. Request and response bodies are JSON with camelCase keys.

| Method and path | Description |
|---|---|
| `POST /conversation` | Queue a message. Returns `conversationId` and `messageId`. |
| `GET /conversation/{conversationId}/{messageId}` | The answer to the message `messageId`. |
| `GET /conversation/{conversationId}` | The whole conversation, with `messageMap` and `lastMessageId`. |
| `GET /health` | `{"status": "ok"}` |

The routes and schemas are in [backend/app/routes/published_api.py](../backend/app/routes/published_api.py) and [backend/app/routes/schemas/published_api.py](../backend/app/routes/schemas/published_api.py). To browse the OpenAPI specification, run the backend locally with `PUBLISHED_API_ID` set and open `/docs` ([Local development](./LOCAL_DEVELOPMENT.md#backend)). The [published specification](https://aws-samples.github.io/bedrock-chat) is the upstream project's and may differ.

### Send a message

```sh
curl -X POST "$ENDPOINT/conversation" \
  -H "x-api-key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "message": {
      "content": [{"contentType": "text", "body": "Hello"}],
      "model": "claude-v5.5-sonnet"
    }
  }'
```

```json
{ "conversationId": "01J...", "messageId": "01J..." }
```

| Field | Description |
|---|---|
| `conversationId` | Optional. Omit it to start a conversation; pass the returned ID to continue one (an ID of your own must be letters, digits, `_` and `-`, at most 64 characters; others are rejected with 422). The new message follows the latest message of the conversation. |
| `message.content` | A list of items: `{"contentType": "text", "body": "..."}`, `{"contentType": "image", "mediaType": "image/png", "body": "<base64>"}` or `{"contentType": "attachment", "fileName": "report.pdf", "body": "<base64>"}`. |
| `message.model` | A model name of this application, such as `claude-v5.5-sonnet` (see `backend/app/model_registry.py`), not a Bedrock model ID. It must be available in the deployment and to the bot: a retired model is rejected with 400, a model the deployment or the bot does not offer with 403, and a name the application does not know with 422. |
| `enableReasoning` | Optional, default `false`. Turns on reasoning for models that support it. |
| `continueGenerate` | Not supported; `true` is rejected with 400. |

A request larger than the queue's message limit of 1 MiB is rejected with 413; send smaller attachments.

### Get the answer

The API answers asynchronously: `POST /conversation` only queues the message, because generating an answer can take longer than API Gateway's 29-second limit. Poll `GET /conversation/{conversationId}/{messageId}`:

- **200**: the answer, as `{"conversationId", "message", "createTime"}`. `message` has `role` (`assistant`), `content`, `model`, `children`, `parent`, `feedback`, `usedChunks` and `thinkingLog`, which holds the tool calls and their results. When the answer uses AgentCore Web Search, show the sources from `thinkingLog` to your users ([Citations](./AGENT.md#citations)).
- **404**: no answer yet. Keep polling.
- **500**: the answer could not be generated; `detail` holds the reason. No answer will come for this message.

A failed answer is retried once, about 30 seconds later. Invalid requests, unavailable models, missing bots or conversations, messages or conversations that are too large and conversations too long for the model fail at once.

### Conversations and API keys

All API keys of one published API share its conversations: the API runs as one user, `PUBLISHED_API#<bot id>`. A client that knows a conversation ID can read and continue it with any key of the API. Give clients that must not see each other's conversations their own published bot, and let the API create conversation IDs instead of choosing guessable ones.

## Architecture

![](./imgs/published_arch.png)

Defined in [cdk/lib/api-publishment-stack.ts](../cdk/lib/api-publishment-stack.ts) and [cdk/bin/api-publish.ts](../cdk/bin/api-publish.ts):

- **API Gateway REST API**: proxies every route to the API handler and requires an API key. The usage plan holds the throttling and quota; the shared web ACL restricts IP addresses.
- **API handler** (Lambda, FastAPI, 30-second timeout): queues messages and reads conversations. It does not call models.
- **Chat queue** (SQS, 1 MiB messages) and its dead-letter queue (14 days). A message is received at most twice before it moves to the dead-letter queue.
- **Queue consumer** (Lambda, 15-minute timeout, one message per invocation, at most 10 at a time): generates the answer with the bot's settings, as the chat does, and records a failure for the client when it gives up.

The stack imports the chat stack's conversation and bot tables, table access role, large message bucket, web ACL and alarm topic. It also applies the model settings of the main API at publish time (`GLOBAL_AVAILABLE_MODELS`, `DEFAULT_MODEL`, `TITLE_MODEL`). The cost of its answers counts toward the chat stack's daily cost alarm ([alarms](../README.md#alarms-and-api-throttling)).

### Updating a published API

A published API keeps the backend code and stack settings it was published with. After upgrading Bedrock Chat, or to change the throttling, quota or origins, delete the API and publish it again. The new API has a new endpoint and new API keys; the conversations of the API are kept.

## Alarms

Each published API stack has five CloudWatch alarms. They notify the chat stack's alarm topic (stack output `AlarmTopicArnExport`) when they go off and when they recover. Their names are `bedrock-chat-<stage>-api-<bot id in lowercase>-<condition>`, where `<stage>` is `prod` for the `default` environment and the environment name otherwise (`opsAlarmName` in `cdk/lib/utils/ops-tags.ts`).

| Condition | Goes off when, within 5 minutes |
|---|---|
| `failed-answers` | The consumer gave up on at least one answer (metric `FailedAnswers` with the dimension `PublishedApiId`, in the namespace `BedrockChat` or `BedrockChat/<envPrefix>`). Clients get 500 for these messages. |
| `chat-queue-dlq-messages` | At least one message is in the dead-letter queue. |
| `api-handler-errors` | The API handler failed, for example with a timeout or an init error. |
| `sqs-consume-handler-errors` | The queue consumer failed outside its own error handling, for example with a timeout, out of memory or an unparsable message. |
| `api-server-errors` | The API answered a request with a 5XX (the handler's exceptions are 500 responses, not Lambda errors). |

## Deleting a published API

- **Delete the API**: choose **Delete** on the bot's API Publish Settings page. Administrators can also open the bot from the **API Management** page and choose **Delete API**. This deletes the API keys and then the `ApiPublishmentStack<bot id>` stack. The conversations of the API's clients are kept.
- **Delete the bot**: deleting a published bot also deletes its API stack, its API keys and the conversations of the API's clients.
