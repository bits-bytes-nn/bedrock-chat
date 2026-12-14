# Backend

The Python backend of Bedrock Chat: a [FastAPI](https://fastapi.tiangolo.com/) app for the REST API, and the Lambda handlers for chat over WebSocket, published APIs, bot removal, knowledge sync and Cognito triggers. The CDK app in `../cdk` deploys all of them.

## Structure

`app/` holds the application, in layers:

| Path | Role |
|---|---|
| `app/main.py` | The FastAPI app: routers, error handlers, the user of each request. With `PUBLISHED_API_ID` set it serves only the published API. |
| `app/routes/` | HTTP endpoints, one router per area (conversation, bot, bot store, user, user settings, admin, API publication, attachment, global config, published API). Request and response models are in `app/routes/schemas/`. |
| `app/usecases/` | The logic behind the routes: chat, bots, the bot store, publication, file conversion, global config. |
| `app/repositories/` | Storage: DynamoDB tables, the large message bucket, OpenSearch Serverless (bot store and conversation search), Cognito users, usage analysis. Stored models are in `app/repositories/models/`. |
| `app/strands_integration/` | The answer itself, with [Strands Agents](https://strandsagents.com/): `chat_strands.py` runs the agent; `agent/` builds it, `converters/` turn stored messages into Strands messages, `handlers/` stream the output and stop an answer after its model call limit, `tools/` are the bot tools (knowledge search, internet search, Bedrock agent). |
| `app/model_registry.py` | The single source of the offered models: Bedrock IDs, labels, prices, parameters, output limits and retired models. `/config/global` serves it to the frontend; tests keep the frontend and CDK in line with it. |

Around them: `bedrock.py` (Converse requests and inference profiles), `prompt.py`, `auth.py` and `dependencies.py` (Cognito token checks), `metrics.py` (CloudWatch metrics, usage events and answer metrics), `ops_helper.py` (usage events, the CloudWatch metric line, JSON logs and release records; a vendored helper kept identical to its source), and the Lambda entry points `websocket.py` (chat streaming), `websocket_authorizer.py` (the WebSocket `$connect` authorizer), `sqs_consumer.py` (published API messages) and `bot_remove.py` (the bot removal stream).

Outside `app/`: `auth/` (Cognito triggers that check the email domain and add users to groups), `embedding_statemachine/` (the steps of the knowledge sync state machine), `s3_exporter/` (the conversation export for usage analysis), `scripts/` and `tests/`.

## Run the API locally

The API uses the resources of a deployed stack, so deploy first ([Deploy using CDK](../README.md#deploy-using-cdk)).

```sh
# Python 3.13; CI uses Poetry 2.2.1, the version in the poetry.lock header
cd backend
poetry install          # creates backend/.venv (poetry.toml sets in-project)
```

Set the environment from the stack outputs (`aws cloudformation describe-stacks --stack-name BedrockChatStack`; the document bucket is an output of `BedrockRegionResourcesStack`):

```sh
export REGION=<region of BedrockChatStack>
export BEDROCK_REGION=<bedrockRegion of the deployment>
export CONVERSATION_TABLE_NAME=<ConversationTableNameV3 output>
export BOT_TABLE_NAME=<BotTableNameV3 output>
export LARGE_MESSAGE_BUCKET=<LargeMessageBucketName output>
export DOCUMENT_BUCKET=<DocumentBucketName output>
export USER_POOL_ID=<AuthUserPoolId... output>
export CLIENT_ID=<AuthUserPoolClientId... output>
```

Optional:

- `OPENSEARCH_DOMAIN_ENDPOINT`: the `BotStoreOpenSearchEndpoint...` output. Empty or unset turns bot store search and conversation search off, as `enableBotStore: false` does.
- `ENABLE_BEDROCK_GLOBAL_INFERENCE`, `ENABLE_BEDROCK_CROSS_REGION_INFERENCE`: `true` to call models through inference profiles.
- `GLOBAL_AVAILABLE_MODELS`: a JSON array of the model names users may choose; empty means all. `DEFAULT_MODEL`, `TITLE_MODEL`: models for new chats and titles.
- `EMBEDDING_STATE_MACHINE_ARN`: needed to sync bot knowledge.
- `MAX_DEDICATED_KNOWLEDGE_BASES_PER_USER`: bots with a dedicated knowledge base per user (default `0`, unlimited).
- `METRICS_NAMESPACE`: the CloudWatch namespace of the backend metrics that the alarms use, such as `ChatCost`, `BotUsageUpdateFailures` and `InternetSearchFailures` (default `BedrockChat`).
- `LOG_LEVEL`: level of the `app` loggers (default `INFO`).
- `DDB_ENDPOINT_URL`: a local DynamoDB endpoint instead of the deployed tables.

Outside Lambda the backend uses your own AWS credentials for the tables instead of assuming the table access role, and a request without an `Authorization` header runs as the local user `test_user`. The deployed API Lambda gets the full environment in `cdk/lib/constructs/api.ts`.

With the bot store on, your IAM role also needs data access to the OpenSearch Serverless collection. Set `devAccessIamRoleArn` in `cdk/cdk.json`, in `cdk/parameter.ts` or with `-c devAccessIamRoleArn=<role ARN>` and deploy; this grants the role the `aoss:*CollectionItems` actions on the collection and the index read, write, create, update and delete actions. (`cdk.json` defines this key, so a value in `cdk/cdk.context.json` is ignored.)

Start the server:

```sh
poetry run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The API specification is at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs) (Swagger UI) and [http://127.0.0.1:8000/redoc](http://127.0.0.1:8000/redoc) (ReDoc). Streaming answers come from the WebSocket Lambda, which does not run locally; see [Local development](../docs/LOCAL_DEVELOPMENT.md) for the frontend.

## Tests

Unit tests need no AWS access and run in CI:

```sh
poetry run black --check .
poetry run mypy --config-file mypy.ini .
poetry run pytest
```

`pyproject.toml` deselects tests marked `aws` (`-m "not aws"`) and uses `--strict-markers`. In that mode `tests/conftest.py` replaces your AWS credentials with fake ones, so a local profile is never used.

Tests marked `aws` call real AWS resources (Bedrock, DynamoDB, Cognito, OpenSearch Serverless) and may cost money. Run them only against a deployed development stack, with its credentials and the environment above:

```sh
poetry run pytest -m aws
```

Some of them need more: for example, some create users in the user pool of `USER_POOL_ID`, and the published API tests read `TEST_PUBLISHED_API_USAGE_PLAN_ID` and `TEST_PUBLISHED_API_BOT_ID`.

Tests that only need DynamoDB use in-memory tables from [moto](https://github.com/getmoto/moto): add `@pytest.mark.usefixtures("dynamodb_tables")` (see `tests/conftest.py`). Mark a new test `@pytest.mark.aws` only if it needs other AWS services or internet access.

## Scripts

`scripts/delete_user_data.py` deletes a user's conversations (with large messages and related documents), settings and bot-table items, for example after the user is removed from Cognito. Deleting the bot items starts the removal stream, which removes the bots' resources. Without `--yes` it only lists what it would delete:

```sh
AWS_PROFILE=... PYTHONPATH=. CONVERSATION_TABLE_NAME=... BOT_TABLE_NAME=... LARGE_MESSAGE_BUCKET=... REGION=... \
  poetry run python scripts/delete_user_data.py <user-id> [--yes]
```

The user id is the user's `sub` in Cognito. See [Deleting a user's data](../docs/ADMINISTRATOR.md#deleting-a-users-data) for what it leaves behind. The e2e checks in `../tools/e2e` run it to remove their temporary users' data.
