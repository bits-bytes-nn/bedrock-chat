# API 게시

## 개요

봇을 독립된 REST API로 게시하면 다른 애플리케이션이 채팅 UI 없이 봇을 사용할 수 있습니다. 게시한 봇마다 채팅 스택과 같은 리전에 CloudFormation 스택 `ApiPublishmentStack<봇 ID>`가 만들어지며, 여기에는 API Gateway REST API, API 키, 요청 제한과 할당량을 담은 사용량 계획, SQS 큐, Lambda 함수 두 개가 들어 있습니다.

## 보안

API 키는 클라이언트를 식별할 뿐 권한 부여 수단이 아닙니다([API Gateway 사용량 계획](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html)). 그래서 게시된 API 앞에는 AWS WAF 웹 ACL을 두어 `publishedApiAllowedIpV4AddressRanges`와 `publishedApiAllowedIpV6AddressRanges`(`cdk/cdk.json` 또는 `parameter.ts`)에 지정한 IP 범위만 허용합니다. 기본값은 모든 주소를 허용하며, 범위를 하나 이상 지정해야 합니다. 웹 ACL은 채팅 스택이 하나만 만들어 배포의 모든 게시된 API가 함께 쓰므로, 범위를 바꾸고 채팅 스택을 배포하면 모든 게시된 API에 적용됩니다. **실제 운영에서는 조직의 보안 정책을 따르세요.**

## 봇 게시하기

### 사전 조건

- 사용자가 Cognito 그룹 `PublishAllowed` 또는 `Admin`에 속해 있어야 합니다. 그룹은 Amazon Cognito 콘솔이나 AWS CLI로 지정하며, 사용자 풀 ID는 스택 출력 `AuthUserPoolId...`에서 확인합니다.
- 사용자가 봇의 소유자이거나 관리자여야 합니다.
- 봇이 모든 사용자에게 공유되어 있어야 합니다. 게시된 봇은 API를 삭제하기 전까지 공개 범위를 바꿀 수 없습니다.

![](./imgs/group_membership_publish_allowed.png)

### 절차

1. 봇 메뉴에서 **API 게시 설정**을 선택합니다.

   ![](./imgs/bot_api_publish_screenshot.png)

2. 필요하면 요청 제한과 할당량을 설정하고, CORS로 허용할 출처(`*` 또는 `http://`, `https://`로 시작하는 출처)를 입력합니다. [요청 제한과 할당량](#요청-제한과-할당량)을 참고하세요.

   ![](./imgs/bot_api_publish_screenshot2.png)

3. 게시합니다. AWS CodeBuild가 채팅 스택을 배포할 때 업로드된 소스로 `cdk deploy`를 실행해 API 스택을 배포합니다. 배포가 끝날 때까지 화면에 CodeBuild와 CloudFormation 상태가 표시됩니다.
4. 배포가 끝나면 엔드포인트 `https://<API ID>.execute-api.<리전>.amazonaws.com/api`와 API 키가 표시됩니다. 스택이 키를 하나 만들며, 같은 화면에서 키를 추가하거나 삭제할 수 있습니다.

   ![](./imgs/bot_api_publish_screenshot3.png)

게시 빌드가 진행되는 동안 게시, API 삭제, 봇 삭제를 요청하면 오류 코드 `api_publishing`과 함께 409가 반환됩니다. 이전 API 스택을 삭제하는 중에 다시 게시하면 `api_unpublishing`과 함께 409가 반환됩니다. 빌드나 삭제가 끝난 뒤 다시 시도하세요. API가 없는 봇에 `GET /bot/{bot_id}/publication`을 요청하면 오류 코드 `bot_not_published`와 함께 404가 반환됩니다.

### 요청 제한과 할당량

API의 사용량 계획은 API 키마다 적용됩니다. 한도를 넘는 요청에는 API Gateway가 429로 응답합니다.

| 설정 | 값 | 기본값 |
|---|---|---|
| 요청 제한 | 속도 한도(초당 요청 수)와 버스트 한도 | 속도 10, 버스트 20(`cdk/bin/api-publish.ts`의 `DEFAULT_PUBLISHED_API_THROTTLE`). 키가 유출되어도 모델 비용이 제한 없이 늘지 않게 하기 위한 값입니다. |
| 할당량 | `DAY`, `WEEK`, `MONTH` 단위의 요청 한도 | 없음 |

요청 제한(속도와 버스트)과 할당량(한도와 기간)은 각각 두 값을 모두 양수로 지정하거나 모두 비워 두어야 하며, 그렇지 않으면 게시 요청이 422로 거부됩니다. 한도는 게시할 때 정해지므로, 바꾸려면 API를 삭제하고 다시 게시합니다.

답변 생성은 게시된 API마다 Lambda 동시 실행 10개까지로 제한되므로(`cdk/lib/api-publishment-stack.ts`의 `CONSUMER_MAX_CONCURRENCY`) 요청이 몰리면 큐에서 기다립니다.

## API 레퍼런스

모든 요청에는 `x-api-key: <API 키>` 헤더가 필요하며, 유효한 키가 없으면 API Gateway가 403으로 거부합니다. 요청과 응답 본문은 camelCase 키를 쓰는 JSON입니다.

| 메서드와 경로 | 설명 |
|---|---|
| `POST /conversation` | 메시지를 큐에 넣고 `conversationId`와 `messageId`를 반환합니다. |
| `GET /conversation/{conversationId}/{messageId}` | 메시지 `messageId`에 대한 답변을 반환합니다. |
| `GET /conversation/{conversationId}` | `messageMap`과 `lastMessageId`를 포함한 대화 전체를 반환합니다. |
| `GET /health` | `{"status": "ok"}` |

경로와 스키마는 [backend/app/routes/published_api.py](../backend/app/routes/published_api.py)와 [backend/app/routes/schemas/published_api.py](../backend/app/routes/schemas/published_api.py)에 있습니다. OpenAPI 명세는 `PUBLISHED_API_ID`를 설정해 백엔드를 로컬에서 실행한 뒤 `/docs`에서 볼 수 있습니다([로컬 개발](./LOCAL_DEVELOPMENT_ko-KR.md#백엔드)). [공개된 명세](https://aws-samples.github.io/bedrock-chat)는 upstream 프로젝트 기준이라 다를 수 있습니다.

### 메시지 보내기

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

| 필드 | 설명 |
|---|---|
| `conversationId` | 선택 사항입니다. 생략하면 새 대화를 시작하고, 반환된 ID를 넘기면 대화를 이어 갑니다(직접 정한 ID는 영문자, 숫자, `_`, `-`로 최대 64자여야 하며 그 밖에는 422로 거부됩니다). 새 메시지는 대화의 마지막 메시지 뒤에 붙습니다. |
| `message.content` | 항목 목록입니다. `{"contentType": "text", "body": "..."}`, `{"contentType": "image", "mediaType": "image/png", "body": "<base64>"}`, `{"contentType": "attachment", "fileName": "report.pdf", "body": "<base64>"}`를 쓸 수 있습니다. |
| `message.model` | Bedrock 모델 ID가 아니라 이 애플리케이션의 모델 이름입니다(예: `claude-v5.5-sonnet`, `backend/app/model_registry.py` 참고). 배포와 봇에서 사용할 수 있는 모델이어야 합니다. 지원이 종료된 모델은 400, 배포나 봇이 제공하지 않는 모델은 403, 애플리케이션이 모르는 이름은 422로 거부됩니다. |
| `enableReasoning` | 선택 사항이며 기본값은 `false`입니다. 추론을 지원하는 모델에서 추론을 켭니다. |
| `continueGenerate` | 지원하지 않습니다. `true`이면 400으로 거부됩니다. |

큐의 메시지 한도(1 MiB)보다 큰 요청은 413으로 거부됩니다. 첨부 파일 크기를 줄여 보내세요.

### 답변 받기

답변 생성은 API Gateway의 제한 시간 29초보다 오래 걸릴 수 있어 비동기로 처리됩니다. `POST /conversation`은 메시지를 큐에 넣기만 하므로 `GET /conversation/{conversationId}/{messageId}`를 반복해서 조회합니다.

- **200**: 답변입니다. 형식은 `{"conversationId", "message", "createTime"}`이며, `message`에는 `role`(`assistant`), `content`, `model`, `children`, `parent`, `feedback`, `usedChunks`, 그리고 도구 호출과 결과를 담은 `thinkingLog`가 있습니다. 답변이 AgentCore Web Search를 사용했다면 `thinkingLog`의 출처를 사용자에게 보여 주어야 합니다([인용](./AGENT_ko-KR.md#인용)).
- **404**: 아직 답변이 없습니다. 계속 조회합니다.
- **500**: 답변을 생성하지 못했습니다. `detail`에 이유가 있으며, 이 메시지에는 답변이 오지 않습니다.

답변 생성에 실패하면 약 30초 뒤 한 번 다시 시도합니다. 잘못된 요청, 사용할 수 없는 모델, 존재하지 않는 봇이나 대화, 너무 큰 메시지나 대화, 모델의 컨텍스트 길이를 넘는 대화는 재시도 없이 바로 실패합니다.

### 대화와 API 키

게시된 API 하나의 API 키는 모두 같은 대화를 공유합니다. API가 사용자 하나(`PUBLISHED_API#<봇 ID>`)로 실행되기 때문입니다. 대화 ID를 아는 클라이언트는 그 API의 어느 키로든 대화를 읽고 이어 갈 수 있습니다. 서로의 대화를 보면 안 되는 클라이언트에는 봇을 따로 게시해 주고, 추측하기 쉬운 대화 ID를 직접 정하지 말고 API가 만들게 하세요.

## 아키텍처

![](./imgs/published_arch.png)

[cdk/lib/api-publishment-stack.ts](../cdk/lib/api-publishment-stack.ts)와 [cdk/bin/api-publish.ts](../cdk/bin/api-publish.ts)에 정의되어 있습니다.

- **API Gateway REST API**: 모든 경로를 API 핸들러로 프록시하며 API 키를 요구합니다. 요청 제한과 할당량은 사용량 계획에, IP 제한은 공유 웹 ACL에 있습니다.
- **API 핸들러**(Lambda, FastAPI, 제한 시간 30초): 메시지를 큐에 넣고 대화를 읽습니다. 모델은 호출하지 않습니다.
- **채팅 큐**(SQS, 메시지 최대 1 MiB)와 배달 못한 편지 큐(14일 보관): 메시지는 최대 두 번까지 수신되고, 그다음에는 배달 못한 편지 큐로 옮겨집니다.
- **큐 소비자**(Lambda, 제한 시간 15분, 호출당 메시지 1개, 동시 실행 최대 10개): 채팅과 같은 방식으로 봇 설정에 따라 답변을 생성하고, 포기한 답변은 클라이언트가 알 수 있게 실패로 기록합니다.

스택은 채팅 스택의 대화 테이블과 봇 테이블, 테이블 접근 역할, 대용량 메시지 버킷, 웹 ACL, 알람 토픽을 가져와 씁니다. 모델 설정(`GLOBAL_AVAILABLE_MODELS`, `DEFAULT_MODEL`, `TITLE_MODEL`)도 게시 시점의 기본 API 값을 그대로 적용합니다. 답변 비용은 채팅 스택의 일일 비용 알람에 포함됩니다([알람](./README_ko-KR.md#알람과-api-요청-제한)).

### 게시된 API 업데이트

게시된 API는 게시할 때의 백엔드 코드와 스택 설정을 그대로 씁니다. Bedrock Chat을 업그레이드한 뒤나 요청 제한·할당량·출처를 바꿀 때는 API를 삭제하고 다시 게시합니다. 새 API는 엔드포인트와 API 키가 새로 만들어지며, API의 대화는 그대로 남습니다.

## 알람

게시된 API 스택마다 CloudWatch 알람이 다섯 개 있습니다. 알람이 울릴 때와 정상으로 돌아올 때 채팅 스택의 알람 토픽(스택 출력 `AlarmTopicArnExport`)으로 알립니다. 이름은 `bedrock-chat-<stage>-api-<소문자 봇 ID>-<조건>`이며, `<stage>`는 `default` 환경이면 `prod`, 그 밖에는 환경 이름입니다(`cdk/lib/utils/ops-tags.ts`의 `opsAlarmName`).

| 조건 | 5분 안에 다음이 일어나면 울립니다 |
|---|---|
| `failed-answers` | 큐 소비자가 답변을 하나 이상 포기했습니다(네임스페이스 `BedrockChat` 또는 `BedrockChat/<envPrefix>`, 차원 `PublishedApiId`의 `FailedAnswers` 지표). 클라이언트는 이 메시지에 대해 500을 받습니다. |
| `chat-queue-dlq-messages` | 배달 못한 편지 큐에 메시지가 하나 이상 있습니다. |
| `api-handler-errors` | API 핸들러가 시간 초과나 초기화 오류 등으로 실패했습니다. |
| `sqs-consume-handler-errors` | 큐 소비자가 자체 오류 처리 밖에서 실패했습니다. 시간 초과, 메모리 부족, 해석할 수 없는 메시지 등이 해당합니다. |
| `api-server-errors` | API가 요청에 5XX로 응답했습니다(핸들러의 예외는 Lambda 오류가 아니라 500 응답입니다). |

## 게시된 API 삭제

- **API 삭제**: 봇의 API 게시 설정 화면에서 **삭제**를 선택합니다. 관리자는 **API 관리** 화면에서 봇을 열고 **API 삭제**를 선택할 수도 있습니다. API 키를 먼저 삭제한 뒤 `ApiPublishmentStack<봇 ID>` 스택을 삭제합니다. API 클라이언트의 대화는 남아 있습니다.
- **봇 삭제**: 게시된 봇을 삭제하면 API 스택, API 키, API 클라이언트의 대화도 함께 삭제됩니다.
