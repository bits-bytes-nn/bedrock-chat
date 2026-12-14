# Local development

The backend and the frontend run on your machine against a deployed stack: they use its Cognito user pool, DynamoDB tables, S3 buckets, OpenSearch Serverless collection and Amazon Bedrock. Deploy the stack first ([Deploy using CDK](../README.md#deploy-using-cdk)).

Tools, as in CI (`.github/workflows`):

- Backend: Python 3.13 and [Poetry](https://python-poetry.org/) (CI uses 2.2.1, the version that generated `backend/poetry.lock`).
- Frontend and CDK: Node.js 22 (`.nvmrc`) and npm. CI uses npm 11 for the frontend.

## Backend

```sh
cd backend
poetry install
poetry run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Set the environment variables listed in [backend/README](../backend/README.md) first. They are the environment variables of the deployed backend API Lambda function, and the stack outputs show most of them (for example `DatabaseConversationTableName...`, `AuthUserPoolId...`, `AuthUserPoolClientId...`, `BotStoreOpenSearchEndpoint...`). Leave `OPENSEARCH_DOMAIN_ENDPOINT` empty when the bot store is off.

- The local backend uses your AWS credentials directly. On Lambda it accesses DynamoDB through the table access role, which limits each user to their own items; locally that limit does not apply. To read and write the bot store collection, your IAM role needs the data access that `devAccessIamRoleArn` in `cdk/cdk.json` or `cdk/parameter.ts` grants (see [backend/README](../backend/README.md)).
- Requests with `Authorization: Bearer <Cognito ID token>` run as that user; the token is verified with `USER_POOL_ID`, `CLIENT_ID` and `REGION`. Requests without the header run as a local `test_user` with no groups.
- The API specification is at `http://localhost:8000/docs` (Swagger UI) and `/redoc`. With `PUBLISHED_API_ID` set to any value, the backend serves only the [published API](./PUBLISH_API.md) routes instead.
- Streaming answers come from the WebSocket API Lambda (`app/websocket.py`), which does not run locally. The local server answers chats only through the REST API without streaming.

## Frontend

1. Copy `frontend/.env.template` to `frontend/.env.local`.
2. Fill in `.env.local` from the outputs of the chat stack (`BedrockChatStack`, or `<envPrefix>-BedrockChatStack`):

   | Variable | Stack output |
   |---|---|
   | `VITE_APP_API_ENDPOINT` | `BackendApiBackendApiUrl...`, or `http://localhost:8000` for the local backend |
   | `VITE_APP_WS_ENDPOINT` | `WebSocketWebSocketEndpoint...` |
   | `VITE_APP_USER_POOL_ID` | `AuthUserPoolId...` |
   | `VITE_APP_USER_POOL_CLIENT_ID` | `AuthUserPoolClientId...` |
   | `VITE_APP_COGNITO_DOMAIN`, `VITE_APP_SOCIAL_PROVIDERS` | `FrontendCognitoDomain...`, `FrontendSocialProviders...` (only with an external identity provider) |

   Set `VITE_APP_USE_STREAMING` to `false` to send chats through the REST API instead of the WebSocket API, for example to test the local backend's chat code.
3. Run:

   ```sh
   cd frontend
   npm ci
   npm run dev
   ```

The dev server must run on port 5173, the Vite default. The deployed HTTP API and the document bucket allow only the app's own origins and `http://localhost:5173` for CORS (`cdk/lib/bedrock-chat-stack.ts`). The user pool client's callback URLs hold only the deployed origin, so sign in with a Cognito user: sign-in through an external identity provider does not return to localhost.

`npm run ladle` serves the component stories ([Ladle](https://ladle.dev/)).

## Checks

The pull request workflow (`.github/workflows/ci.yml`) runs these checks. Run them locally before you open a pull request ([CONTRIBUTING](../CONTRIBUTING.md#contributing-via-pull-requests)):

| Package | Commands |
|---|---|
| `backend` | `poetry run black --check .`, `poetry run mypy --config-file mypy.ini .`, `poetry run pytest` |
| `frontend` | `npm run lint`, `npx vitest run`, `npm run build` |
| `cdk` | `npx tsc --noEmit -p .`, `npm test` |

After installing the dependencies (`poetry install` in `backend`, `npm ci` in `frontend` and `cdk`), `lefthook run check` in the repository root runs all of them (`npx lefthook run check` without a global [Lefthook](https://github.com/evilmartians/lefthook#install)). CI also runs `npx cdk synth --quiet`, starts the backend and checks `/health`, and builds `backend/Dockerfile` and `backend/lambda.Dockerfile`.

`lefthook install` adds a pre-commit hook that runs `black`, `mypy` and `eslint --fix` on the staged files (`lefthook.yml`).

Backend unit tests do not call AWS. Tests that call real AWS resources are marked `aws`, are excluded by default and may incur costs; run them with `poetry run pytest -m aws` against a development stack only ([backend/README](../backend/README.md#tests)).

## End-to-end checks

[tools/e2e](../tools/e2e/README.md) checks a deployed stack through its web app and APIs as a temporary Cognito user, which it deletes afterwards with its data. The checks call Amazon Bedrock and write to the deployment, so run them only against a deployment you may test. Each check (`smoke`, `ux`, `instructions`, `history`, `recovery`, `eval`, `search-off`) and its prerequisites are described in its README.
