# 로컬 개발

백엔드와 프론트엔드는 로컬에서 실행하되 배포된 스택의 Cognito 사용자 풀, DynamoDB 테이블, S3 버킷, OpenSearch Serverless 컬렉션과 Amazon Bedrock을 사용합니다. 먼저 스택을 배포하세요([Deploy using CDK](../README.md#deploy-using-cdk)).

CI(`.github/workflows`)와 같은 도구를 사용합니다.

- 백엔드: Python 3.13과 [Poetry](https://python-poetry.org/). CI는 `backend/poetry.lock`을 생성한 버전인 2.2.1을 사용합니다.
- 프론트엔드와 CDK: Node.js 22(`.nvmrc`)와 npm. CI는 프론트엔드에 npm 11을 사용합니다.

## 백엔드

```sh
cd backend
poetry install
poetry run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

먼저 [backend/README](../backend/README.md)에 나온 환경 변수를 설정합니다. 이 값은 배포된 백엔드 API Lambda 함수의 환경 변수와 같으며, 대부분 스택 출력(`DatabaseConversationTableName...`, `AuthUserPoolId...`, `AuthUserPoolClientId...`, `BotStoreOpenSearchEndpoint...` 등)에서 확인할 수 있습니다. 봇 스토어를 끈 배포에서는 `OPENSEARCH_DOMAIN_ENDPOINT`를 비워 둡니다.

- 로컬 백엔드는 사용자의 AWS 자격 증명을 그대로 사용합니다. Lambda에서는 테이블 접근 역할을 거쳐 각 사용자가 자기 항목에만 접근하도록 제한하지만, 로컬에서는 이 제한이 적용되지 않습니다. 봇 스토어 컬렉션을 읽고 쓰려면 `cdk/cdk.json` 또는 `cdk/parameter.ts`의 `devAccessIamRoleArn`으로 IAM 역할에 데이터 접근 권한을 부여해야 합니다([backend/README](../backend/README.md) 참고).
- `Authorization: Bearer <Cognito ID 토큰>` 헤더가 있는 요청은 해당 사용자로 실행되며, 토큰은 `USER_POOL_ID`, `CLIENT_ID`, `REGION`으로 검증합니다. 헤더가 없으면 그룹이 없는 로컬 사용자 `test_user`로 실행됩니다.
- API 명세는 `http://localhost:8000/docs`(Swagger UI)와 `/redoc`에서 볼 수 있습니다. `PUBLISHED_API_ID`에 아무 값이나 설정하면 [게시된 API](./PUBLISH_API_ko-KR.md)의 경로만 제공합니다.
- 스트리밍 답변은 WebSocket API Lambda(`app/websocket.py`)가 생성하며 이 함수는 로컬에서 실행되지 않습니다. 로컬 서버는 스트리밍 없이 REST API로만 대화에 답합니다.

## 프론트엔드

1. `frontend/.env.template`을 `frontend/.env.local`로 복사합니다.
2. 채팅 스택(`BedrockChatStack` 또는 `<envPrefix>-BedrockChatStack`)의 출력으로 `.env.local`을 채웁니다.

   | 변수 | 스택 출력 |
   |---|---|
   | `VITE_APP_API_ENDPOINT` | `BackendApiBackendApiUrl...`. 로컬 백엔드를 쓰려면 `http://localhost:8000` |
   | `VITE_APP_WS_ENDPOINT` | `WebSocketWebSocketEndpoint...` |
   | `VITE_APP_USER_POOL_ID` | `AuthUserPoolId...` |
   | `VITE_APP_USER_POOL_CLIENT_ID` | `AuthUserPoolClientId...` |
   | `VITE_APP_COGNITO_DOMAIN`, `VITE_APP_SOCIAL_PROVIDERS` | `FrontendCognitoDomain...`, `FrontendSocialProviders...`(외부 ID 공급자를 쓸 때만) |

   `VITE_APP_USE_STREAMING`을 `false`로 설정하면 WebSocket API 대신 REST API로 대화를 보냅니다. 로컬 백엔드의 대화 코드를 시험할 때 사용합니다.
3. 다음 명령을 실행합니다.

   ```sh
   cd frontend
   npm ci
   npm run dev
   ```

개발 서버는 Vite 기본값인 5173 포트에서 실행해야 합니다. 배포된 HTTP API와 문서 버킷은 CORS로 앱 자체의 출처와 `http://localhost:5173`만 허용합니다(`cdk/lib/bedrock-chat-stack.ts`). 사용자 풀 클라이언트의 콜백 URL에는 배포된 출처만 있으므로 Cognito 사용자로 로그인하세요. 외부 ID 공급자로 로그인하면 localhost로 돌아오지 않습니다.

`npm run ladle`은 컴포넌트 스토리를 띄웁니다([Ladle](https://ladle.dev/)).

## 검사

풀 리퀘스트 워크플로(`.github/workflows/ci.yml`)가 실행하는 검사는 다음과 같습니다. 풀 리퀘스트를 열기 전에 로컬에서 실행하세요([CONTRIBUTING](../CONTRIBUTING.md#contributing-via-pull-requests)).

| 패키지 | 명령 |
|---|---|
| `backend` | `poetry run black --check .`, `poetry run mypy --config-file mypy.ini .`, `poetry run pytest` |
| `frontend` | `npm run lint`, `npx vitest run`, `npm run build` |
| `cdk` | `npx tsc --noEmit -p .`, `npm test` |

의존성을 설치한 뒤(`backend`에서 `poetry install`, `frontend`와 `cdk`에서 `npm ci`) 저장소 루트에서 `lefthook run check`를 실행하면 위 검사를 모두 실행합니다. [Lefthook](https://github.com/evilmartians/lefthook#install)을 전역으로 설치하지 않았다면 `npx lefthook run check`를 사용합니다. CI는 이 밖에 `npx cdk synth --quiet`를 실행하고, 백엔드를 띄워 `/health`를 확인하고, `backend/Dockerfile`과 `backend/lambda.Dockerfile`을 빌드합니다.

`lefthook install`을 실행하면 커밋할 때 스테이징한 파일에 `black`, `mypy`, `eslint --fix`를 실행하는 pre-commit 훅이 추가됩니다(`lefthook.yml`).

백엔드 단위 테스트는 AWS를 호출하지 않습니다. 실제 AWS 리소스를 호출하는 테스트에는 `aws` 마커가 붙어 있고 기본 실행에서 제외되며 비용이 발생할 수 있습니다. 개발용 스택을 대상으로만 `poetry run pytest -m aws`로 실행하세요([backend/README](../backend/README.md#tests)).

## E2E 검사

[tools/e2e](../tools/e2e/README.md)는 임시 Cognito 사용자로 배포된 스택의 웹 앱과 API를 검사하고, 끝나면 그 사용자와 데이터를 삭제합니다. Amazon Bedrock을 호출하고 배포에 데이터를 쓰므로 시험해도 되는 배포에서만 실행하세요. 각 검사(`smoke`, `ux`, `instructions`, `history`, `recovery`, `eval`, `search-off`)와 준비 사항은 해당 README에 있습니다.
