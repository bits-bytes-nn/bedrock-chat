# 관리 기능

## 전제 조건

관리자 사용자는 관리 콘솔 > Amazon Cognito 사용자 풀 또는 aws cli를 통해 설정할 수 있는 `Admin`이라는 그룹의 멤버여야 합니다. 사용자 풀 ID는 CloudFormation > BedrockChatStack > Outputs > `AuthUserPoolIdxxxx`를 통해 확인할 수 있습니다.

![](./imgs/group_membership_admin.png)

## 공개 봇을 필수 봇으로 표시하기

관리자는 공개 봇을 "필수"로 표시할 수 있습니다. 필수로 표시된 봇은 봇 스토어의 "필수" 섹션에 표시되어 사용자가 쉽게 접근할 수 있습니다. 이를 통해 관리자는 모든 사용자가 사용하기를 원하는 중요한 봇을 고정할 수 있습니다. 모든 사용자에게 공유된 봇만 지정할 수 있으며, 봇의 ⋯ 메뉴에서 **필수 봇으로 지정**을 선택합니다.

### 예시

- HR 도우미 봇: 직원들의 인사 관련 질문과 업무를 지원합니다.
- IT 지원 봇: 내부 기술 문제와 계정 관리에 대한 지원을 제공합니다.
- 내부 정책 안내 봇: 출근 규정, 보안 정책 및 기타 내부 규정에 대한 자주 묻는 질문에 답변합니다.
- 신입 직원 온보딩 봇: 신입 사원의 첫 출근일에 절차와 시스템 사용법을 안내합니다.
- 복리후생 정보 봇: 회사의 복리후생 프로그램과 welfare 서비스에 대해 설명합니다.

![](./imgs/admin_bot_menue.png)
![](./imgs/bot_store.png)

## 피드백 루프

LLM의 출력이 항상 사용자의 기대에 부합하지는 않습니다. 때로는 사용자의 요구사항을 충족시키지 못할 수 있습니다. LLM을 비즈니스 운영과 일상생활에 효과적으로 "통합"하기 위해서는 피드백 루프를 구현하는 것이 필수적입니다. Bedrock Chat은 사용자가 불만족이 발생한 이유를 분석할 수 있도록 설계된 피드백 기능을 갖추고 있습니다. 분석 결과를 바탕으로 프롬프트, RAG 데이터 소스, 매개변수 등을 적절히 조정할 수 있습니다.

![](./imgs/feedback_loop.png)

![](./imgs/feedback-using-claude-chat.png)

데이터 분석가들은 [Amazon Athena](https://aws.amazon.com/jp/athena/)를 사용하여 대화 로그에 접근할 수 있습니다. [Jupyter Notebook](https://jupyter.org/)으로 데이터를 분석하고자 하는 경우, [이 노트북 예제](../examples/notebooks/feedback_analysis_example.ipynb)를 참고할 수 있습니다.

## 대시보드

CloudWatch 대시보드 `bedrock-chat-<stage>-<region>`(스택 출력 `DashboardName`)는 알람, 구성 요소별 일일 비용(`Ops/CostUSD`, 일일 비용 알람 기준선 포함), 채팅 핸들러의 호출·오류·스로틀·p95 실행 시간, `answer_metrics` 기준 모델별 답변(건수, 첫 텍스트까지 시간, p95 실행 시간, 출력 토큰, USD), HTTP API 요청·오류, 지식 동기화를 보여 줍니다. 오류 알람은 해당 기간에 실패가 한 번만 있어도 울립니다.

앱의 관리자 페이지는 현재 공개 봇 사용량의 기본 개요를 제공합니다. 지정한 기간의 데이터를 봇별로 집계하고 사용 요금순으로 정렬합니다.

![](./imgs/admin_bot_analytics.png)

## 참고사항

- [아키텍처](../README.md#architecture)에 명시된 대로, 관리자 기능은 DynamoDB에서 내보낸 S3 버킷을 참조합니다. 내보내기는 1시간마다 수행되므로 최근 대화는 즉시 반영되지 않을 수 있습니다.

- 내보낸 데이터에는 사용자가 삭제한 대화를 포함해 대화 전문이 들어 있습니다. 내보낸 데이터는 `usageAnalysisRetentionDays`(기본값 90일)가 지나면 삭제되므로 사용량 분석도 이 기간만 다룹니다. 버킷과 Athena에 대한 접근 권한을 그에 맞게 제한하세요.

- `BedrockChatStack`의 `TableAccessRole`은 대화 테이블과 봇 테이블을 읽고 씁니다. 이 역할은 IAM 경로 `/bedrock-chat/<env>/`(기본 환경은 `default`) 아래의 역할과, 이 스택 또는 `ApiPublishmentStack*` 이름으로 시작하는 역할만 신뢰합니다. 따라서 역할을 만들 수 있는 권한은 테이블 접근 권한만큼 민감합니다.

- 공개 봇 사용량에서는 지정된 기간 동안 전혀 사용되지 않은 봇은 목록에 표시되지 않습니다.

> [!Important]
> 여러 환경(dev, prod 등)을 사용하는 경우, Athena 데이터베이스 이름에 환경 접두사가 포함됩니다. `bedrockchatstack_usage_analysis` 대신 다음과 같이 됩니다:
>
> - 기본 환경의 경우: `bedrockchatstack_usage_analysis`
> - 지정된 환경의 경우: `<env-prefix>_bedrockchatstack_usage_analysis` (예: `dev_bedrockchatstack_usage_analysis`)
>
> 또한 테이블 이름에도 환경 접두사가 포함됩니다:
>
> - 기본 환경의 경우: `ddb_export`
> - 지정된 환경의 경우: `<env-prefix>_ddb_export` (예: `dev_ddb_export`)
>
> 여러 환경에서 작업할 때는 쿼리를 적절히 조정해야 합니다.

## 대화 데이터 다운로드

Athena에서 SQL을 사용하여 대화 로그를 조회할 수 있습니다. 로그를 다운로드하려면 관리 콘솔에서 Athena 쿼리 편집기를 열고 SQL을 실행하세요. 다음은 사용 사례 분석에 유용한 예제 쿼리들입니다. 피드백은 `MessageMap` 속성에서 참조할 수 있습니다.

### Bot ID별 쿼리

`bot-id`와 `datehour`을 수정하세요. `bot-id`는 **관리자 패널** > **봇 분석** 또는 **API 관리**에서 여는 봇 화면의 URL 끝부분(`https://xxxx.cloudfront.net/admin/bot/<bot-id>`)에서 확인할 수 있습니다.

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
> 명명된 환경(예: "dev")을 사용하는 경우, 위 쿼리에서 `bedrockchatstack_usage_analysis.ddb_export`를 `dev_bedrockchatstack_usage_analysis.dev_ddb_export`로 대체하세요.

### 사용자 ID별 쿼리

`user-id`와 `datehour`을 수정하세요. `user-id`는 Cognito 사용자 풀에서 사용자의 `sub` 속성입니다(Amazon Cognito 콘솔 > 사용자 풀 > 사용자). 봇 화면에는 소유자 이메일만 표시됩니다.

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
> 명명된 환경(예: "dev")을 사용하는 경우, 위 쿼리에서 `bedrockchatstack_usage_analysis.ddb_export`를 `dev_bedrockchatstack_usage_analysis.dev_ddb_export`로 대체하세요.

## 배포

`scripts/deploy.py`는 원격 브랜치에 있고 CI를 통과한 커밋을 배포합니다.

```sh
scripts/deploy.py --profile <프로필> --region <리전>   # 기본 --branch v3
```

작업 트리에 변경이 있거나, HEAD가 `origin/<브랜치>`가 아니거나, HEAD 또는 HEAD로 병합된 풀 리퀘스트의 CI 검사가 하나라도 통과하지 않았거나(ci-ok가 반드시 있어야 합니다. 병합 커밋에서는 바뀐 패키지의 push 워크플로만 실행됩니다), 알람 주제에 확인된 구독자가 없으면 배포하지 않습니다. `--env-name <이름>`은 다른 CDK 환경을 배포하고 기록합니다(stage `<이름>`, 기본 환경의 stage는 `prod`). 이어서 `cdk diff`를 보여 주고 배포 전에 묻습니다(`--yes`는 묻지 않음). 배포가 끝나면 배포 기록(커밋, CI 실행, 배포자, 스택)을 SSM 파라미터 `/ops/bedrock-chat/<stage>/release`에 쓰며, 이 파라미터의 버전 이력이 곧 배포 이력입니다. 되돌릴 때는 이전 커밋을 같은 방법으로 배포합니다.

배포별 값(`bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd`, `alarmEmail` 등)은 Git이 무시하는 `cdk/cdk.context.json`에 둡니다. 이 파일에 `cdk context --clear`를 실행하지 마세요. 배포 뒤에는 [tools/e2e](../tools/e2e/README.md)의 종단 간 점검을 실행합니다.

## 업그레이드

README의 [Upgrading an Existing Deployment](../README.md#upgrading-an-existing-deployment)도 함께 참고하세요.

`npx cdk deploy --all`로 기존 배포를 그대로 업데이트합니다. DynamoDB는 테이블을 한 번 업데이트할 때 보조 인덱스를 하나만 추가합니다. 대화 테이블에 글로벌 보조 인덱스가 없다면(DynamoDB 콘솔 > 인덱스) 커밋 `d095ec1`을 먼저 배포한 다음 v3를 배포하세요. upstream v3 배포에는 `SKIndex`가 있으므로 한 번에 업그레이드됩니다.

upstream에서 업그레이드하는 경우:

- 사용량 분석 내보내기 버킷과 Athena 쿼리 결과 버킷에 `usageAnalysisRetentionDays`(기본값 90일) 만료 규칙이 생겨 오래된 내보내기가 삭제됩니다. 먼저 복사해 두거나 값을 늘리세요.
- `CreatingBotAllowed` 그룹의 기존 멤버는 그대로 남습니다. 이전에는 모든 사용자가 이 그룹에 자동으로 가입했으므로(`autoJoinUserGroups`의 기본값은 이제 `[]`) Cognito에서 그룹 멤버를 검토하세요.

게시된 API는 게시할 때의 코드와 스택 설정(기본 스로틀링, 알람, 비용 지표와 지표 네임스페이스)을 그대로 씁니다. 업그레이드한 뒤 다시 게시하세요. 검색 엔진이 추가되기 전에 게시한 API는 봇이 그 엔진(예: AgentCore Web Search)을 쓰면 봇을 불러오지 못하므로, 엔진을 바꾸기 전에 다시 게시하세요. `webSearchRegion`을 바꾼 뒤에도 다시 게시해야 합니다.

## 지식 동기화 복구

봇의 지식 동기화가 대기 중이거나 실행 중이면 소유자는 봇을 저장할 수 없습니다(오류 코드 `knowledge_base_syncing`과 함께 409). 동기화가 시간 초과되거나 중단되면 봇은 `RUNNING` 상태로 남습니다. 이때 관리자가 봇을 저장하면 새 동기화가 대기열에 들어가며, 소유자는 봇을 삭제할 수 있습니다. 저장하기 전에 이전 수집 작업과 지식 기반 스택 빌드가 끝났는지 Bedrock 콘솔과 CloudFormation에서 확인하세요. 겹쳐서 실행되면 새 동기화도 다시 실패할 수 있습니다. 동기화에 실패한 봇은 변경 사항이 없어도 저장하면 동기화를 다시 시도합니다. 전용 지식 기반과 공유 지식 기반 모두, 재시도는 빠졌거나 실패한 봇 파일을 다시 수집하고 실패 전에 삭제한 파일을 지식 기반에서 정리합니다.

동기화 중에도 봇을 삭제할 수 있습니다. 동기화가 끝나면 삭제된 봇을 위해 만든 지식 기반 스택을 삭제합니다. 삭제 요청이 실패하면 동기화 상태 업데이트 실패 알람이 울립니다. 요청 뒤 스택 삭제 자체가 실패(`DELETE_FAILED`)하면 알람이 울리지 않습니다([Alarms and API Throttling](../README.md#alarms-and-api-throttling)). Bedrock 리전에서 봇이 더 이상 없는 `BrChatKbStack*` 스택을 찾아 삭제하세요.

## 답변 지표

모든 채팅 답변은 실패하거나 중지된 답변(`stop_reason`이 `error`, `cancelled`)까지 JSON 한 줄 `{"event":"answer_metrics",...}`을 남깁니다. `run_id`, 모델, 종료 이유, 에이전트 실행 시작부터 첫 텍스트나 추론이 스트리밍되기까지의 시간(`ttft_ms`, 그 전에 실행된 도구 시간 포함), 도구를 포함한 전체 실행 시간(`duration_ms`), 모델 호출 수, 입력·출력·캐시 토큰이 들어 있습니다. 앱의 채팅은 `BedrockChatStack`의 `WebSocketHandlerV2LogGroup*`, REST API는 `BackendApiHandlerV2LogGroup*`, published API는 각 `ApiPublishmentStack*` 스택의 로그 그룹에 남습니다. CloudWatch Logs Insights가 이 줄의 필드를 바로 읽으므로, 모델별 지연·토큰·비용은 이 로그 그룹들에서 다음 쿼리로 봅니다.

```
filter event = "answer_metrics"
| stats count(*) as answers, pct(ttft_ms, 50) as ttft_p50, pct(ttft_ms, 95) as ttft_p95,
    pct(duration_ms, 50) as p50, pct(duration_ms, 95) as p95, sum(`output`) as output_tokens,
    sum(cache_read_input) as cache_read_tokens, sum(cache_write_input) as cache_write_tokens,
    sum(usd_micros) as usd_micros
  by model
```

유료 호출(답변, 제목, 페이지 요약, 인터넷 검색)마다 사용량 이벤트(`{"event":"usage",...}`, 운영자의 OPS-1 형식으로 `component`, `model`, 토큰, `usd_micros`, `price_version` 포함)와 `Project`, `Stage`, `Component`별 `Ops/CostUSD` 지표도 남습니다. 한 답변의 호출들은 같은 `run_id`를 씁니다(제목은 별도 요청이라 `run_id`가 비어 있습니다). Bedrock Agent 호출과 지식 베이스 검색은 집계하지 않습니다. 가격을 모르는 검색(Tavily는 계정 요금제의 크레딧으로 과금)은 `usd_micros`를 0이 아니라 null로 남깁니다. 구성 요소별 비용은 다음과 같이 봅니다.

```
filter event = "usage"
| stats count(*) as calls, sum(usd_micros) as usd_micros by component, model
```

`usd_micros`는 가격을 100만분의 1달러 단위로 나타냅니다.

가격은 `backend/app/model_registry.py`의 정가로 계산합니다. 중지된 모델 호출은 사용량을 보고하지 않으므로 중지된 답변에는 그 토큰이 빠집니다. Claude는 캐시를 1시간 유지합니다(`CLAUDE_CACHE_TTL`). 쓰기 단가가 5분 캐시의 입력 1.25배 대신 2배이므로, 후속 메시지가 5~60분 간격으로 자주 올 때 이득입니다. 배포에서 이 전제가 맞는지는 대화 메시지 간격과 캐시 토큰 수를 함께 보고 확인합니다.

## 봇 삭제 복구

봇을 삭제하면 관련 리소스는 비동기로 지워집니다. 지식 베이스 스택, 게시된 API, 공유 지식 베이스의 문서, 파일, 검색 API 키, API 클라이언트의 대화가 대상입니다. 삭제 핸들러는 실패한 레코드를 12시간 안에서 최대 5번 다시 시도하고, 그래도 실패하면 봇 삭제 DLQ로 보냅니다. 이때 `BotRemovalFailures` 알람이 울립니다([Alarms and API Throttling](../README.md#alarms-and-api-throttling)).

DLQ 메시지에는 DynamoDB 스트림의 위치만 있고 봇 정보는 없습니다. 복구 절차는 다음과 같습니다.

1. `BotRemovalHandler` 함수의 로그에서 `Failed to clean up bot <봇 ID> of user <사용자 ID>`와 실패한 단계의 오류를 찾습니다. 시간 초과로 끝난 삭제는 실패 로그가 없고, 마지막 `Removing bot <봇 ID> of user <사용자 ID>` 뒤에 `Task timed out`이 남습니다.
2. 원인을 해결합니다. 예를 들어 `DELETE_FAILED` 상태의 스택은 Bedrock 리전의 CloudFormation에서 삭제하고, 권한이 없으면 권한을 추가합니다.
3. 봇 항목이 실제로 지워졌는지 확인합니다. 핸들러는 키가 가리키는 봇의 리소스를 봇이 남아 있어도 지웁니다. `aws dynamodb get-item --region <스택 리전> --table-name <BotTableNameV3 출력값> --key '{"PK": {"S": "<사용자 ID>"}, "SK": {"S": "BOT#<봇 ID>"}}'`의 출력이 비어 있어야 합니다.
4. 해당 봇에 대해 핸들러를 다시 실행합니다. 모든 단계가 멱등이므로 이미 끝난 단계는 아무 일도 하지 않습니다.

   함수 이름은 `BedrockChatStack`의 `BotRemovalHandlerName` 출력값입니다. 명령은 그 스택의 리전(Bedrock 리전 아님)에서 실행합니다. 삭제는 함수 제한 시간인 15분까지 걸릴 수 있으므로, CLI 읽기 제한 시간을 늘리고 재시도는 끕니다.

   ```sh
   cat > removal.json <<JSON
   {"Records": [{"dynamodb": {"Keys": {"PK": {"S": "<사용자 ID>"}, "SK": {"S": "BOT#<봇 ID>"}}}}]}
   JSON
   AWS_MAX_ATTEMPTS=1 aws lambda invoke --region <스택 리전> \
     --function-name <BotRemovalHandlerName> --cli-read-timeout 900 \
     --cli-binary-format raw-in-base64-out --payload file://removal.json result.json
   ```

   출력에 `FunctionError`가 없고, `result.json`이 `null`이며, 이번 실행의 함수 로그에 `Failed to clean up bot`과 `Skipping event`(키가 봇을 가리키지 않음)가 모두 없으면 성공입니다.
5. 알람이 해제되도록 DLQ에서 메시지를 삭제합니다. DLQ URL은 `BotRemovalDeadLetterQueueUrl` 출력값입니다.

   ```sh
   QUEUE_URL=<BotRemovalDeadLetterQueueUrl>
   aws sqs receive-message --region <스택 리전> --queue-url "$QUEUE_URL" \
     --attribute-names SentTimestamp --query 'Messages[].[ReceiptHandle,Body]'
   aws sqs delete-message --region <스택 리전> --queue-url "$QUEUE_URL" \
     --receipt-handle <ReceiptHandle>
   ```

## 사용자 데이터 삭제

Cognito에서 사용자를 삭제해도 그 사용자의 대화, 설정(맞춤 지시문), 봇은 삭제되지 않습니다. 이를 삭제하려면 `backend`에서 [delete_user_data.py](../backend/scripts/delete_user_data.py)를 실행하세요. 테이블 이름과 대용량 메시지 버킷은 `BedrockChatStack` 출력에서 확인합니다.

```sh
PYTHONPATH=. CONVERSATION_TABLE_NAME=... BOT_TABLE_NAME=... LARGE_MESSAGE_BUCKET=... REGION=... \
  poetry run python scripts/delete_user_data.py <user-id> [--yes]
```

사용자 ID는 Cognito의 `sub` 속성이며, 외부 ID 공급자로 로그인하는 사용자는 Username과 값이 다릅니다. `--yes`를 지정하지 않으면 삭제할 항목만 보여 줍니다. 봇을 삭제하면 지식 기반 스택, 문서, 게시된 API와 그 API 클라이언트의 대화도 함께 삭제되며, 이 사용자가 공유한 봇은 다른 사용자도 더 이상 쓸 수 없습니다.

이 스크립트는 봇 항목을 직접 삭제하므로, API를 통해 삭제할 때처럼 게시 진행 여부를 확인하지 않습니다. 이 사용자의 봇이 게시 중이 아닐 때 실행하고, 실행한 뒤 CloudFormation에 이 사용자 봇의 `ApiPublishmentStack*` 스택이 남아 있지 않은지 확인하세요.

삭제한 항목은 테이블의 특정 시점 복구(PITR) 백업에 최대 35일, 큰 메시지의 이전 버전은 30일 동안 남고, 사용량 분석 내보내기는 `usageAnalysisRetentionDays`가 지나면 만료됩니다. API 게시를 취소해도 클라이언트의 대화는 남으며, 봇을 삭제할 때 함께 삭제됩니다.

## 대화 복구

대화는 대화 테이블의 항목(`<user-id>`, `<user-id>#CONV#<conversation-id>`)이며, 큰 대화는 메시지를 큰 메시지 버킷의 `<user-id>/<conversation-id>/` 아래에 둡니다(항목의 `LargeMessagePath`). 둘 다 삭제되거나 덮어써진 뒤 일정 기간 복구할 수 있습니다.

- 테이블은 특정 시점 복구(PITR, 35일)를 씁니다. 변경 전 시각으로 새 테이블에 복원하고(`aws dynamodb restore-table-to-point-in-time --source-table-name <table> --target-table-name <table>-restore --restore-date-time <time>`), 그 테이블에서 항목을 읽어 운영 테이블에 다시 쓴 뒤 복원한 테이블을 삭제합니다.
- 큰 메시지 버킷은 삭제된 객체를 30일 동안 보관합니다. 큰 대화는 저장할 때마다 새 키(`<user-id>/<conversation-id>/message_map-<id>.json`)에 쓰고 이전 키를 삭제하므로 키를 덮어쓰는 일은 없습니다. 복원한 항목의 `LargeMessagePath`를 확인하고, `aws s3api list-object-versions --bucket <bucket> --prefix <LargeMessagePath>`로 그 키의 삭제 마커를 찾아 지웁니다(`aws s3api delete-object --bucket <bucket> --key <LargeMessagePath> --version-id <삭제 마커 버전 ID>`). 큰 대화를 저장할 때마다 이런 사본이 30일 동안 남으므로, 버킷에는 대략 최근 한 달 동안 저장한 크기만큼이 쌓입니다.

항목과 큰 메시지는 같은 시점의 것으로 복구해야 항목의 `LargeMessagePath`가 그 항목의 메시지를 가리킵니다.
