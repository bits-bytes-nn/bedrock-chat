# 관리자 가이드

이 저장소로 만든 Bedrock Chat 배포를 운영하는 관리자를 위한 문서입니다. 앱의 관리 기능, 배포, 모니터링, 비용, 복구 절차와 업그레이드를 다룹니다. 배포별로 고르는 설정은 [README](../README.md)에, 이 포크의 운영 규칙을 정한 이유는 [decisions.md](./decisions.md)에 있습니다.

## 이 문서에서 쓰는 이름

| 자리 표시자 | 의미 |
|---|---|
| `<env-name>` | CDK 환경(`-c envName=<이름>`). 지정하지 않으면 `default`입니다. `default`가 아닌 환경은 `cdk/parameter.ts`에 정의해야 합니다. |
| `<env-prefix>` | `default`이면 빈 값, 그 밖에는 `<env-name>`입니다. |
| `<stage>` | `default`이면 `prod`, 그 밖에는 `<env-name>`입니다([ops-tags.ts](../cdk/lib/utils/ops-tags.ts)). 알람 이름, 대시보드, 로그 레코드와 비용 지표에 들어갑니다. |
| 채팅 스택 | 스택 리전(배포하는 리전)의 `BedrockChatStack` 또는 `<env-prefix>-BedrockChatStack`입니다. |
| Bedrock 리전 | `bedrockRegion`(기본값 `us-east-1`)입니다. 지식 기반 스택(`BrChatKbStack<봇 ID>`, `BrChatSharedKbStack` 또는 `<env-prefix>-BrChatSharedKbStack`)과 문서 버킷이 여기에 있습니다. |
| 게시된 API 스택 | 봇의 API를 게시하면 스택 리전에 만들어지는 `ApiPublishmentStack<봇 ID>`입니다. |

아래 명령 대부분은 채팅 스택의 출력값을 씁니다. 출력값은 다음 명령으로 봅니다.

```sh
aws cloudformation describe-stacks --region <스택 리전> --stack-name BedrockChatStack \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
```

구성(construct) 안에서 정의한 출력은 키에 접두사와 해시가 붙습니다. 예를 들어 `AuthUserPoolIdXXXXXXXX`, `MonitoringDashboardNameXXXXXXXX`, `UsageAnalysisUsageAnalysisWorkgroupXXXXXXXX`입니다. 자주 쓰는 출력은 `FrontendURL`, `ConversationTableNameV3`, `BotTableNameV3`, `LargeMessageBucketName`, `BotRemovalHandlerName`, `BotRemovalDeadLetterQueueUrl`, `EmbeddingStateMachineArn`, `AlarmTopicArnExport`입니다.

## 관리 기능

### 관리자 권한

관리자는 Cognito 그룹 `Admin`의 멤버입니다. Amazon Cognito 콘솔(사용자 풀 > 출력 `AuthUserPoolId…`의 풀 > 그룹)이나 CLI로 사용자를 추가합니다.

```sh
aws cognito-idp admin-add-user-to-group --region <스택 리전> \
  --user-pool-id <AuthUserPoolId 출력값> --username <사용자 이름> --group-name Admin
```

그룹은 사용자의 토큰에서 읽으므로, 변경은 토큰이 갱신된 뒤, 늦어도 사용자가 다시 로그인하면 적용됩니다. 다른 그룹으로는 `CreatingBotAllowed`(봇 생성)와 `PublishAllowed`(봇 API 게시)가 있으며, 관리자는 둘 다 할 수 있습니다. `autoJoinUserGroups`를 설정하지 않으면 새 사용자는 어느 그룹에도 들어가지 않습니다. 기존 지식 기반, S3 소스와 Bedrock 에이전트를 봇에 연결하는 일은 관리자만 할 수 있고, `maxDedicatedKnowledgeBasesPerUser` 제한은 관리자에게 적용되지 않습니다.

![](./imgs/group_membership_admin.png)

### 봇 분석

**관리자 패널** > **봇 분석**은 **집계 기간**(지정하지 않으면 오늘) 동안 공유된 봇을 비용이 큰 순서로 보여 주고, API를 게시한 봇을 표시합니다. 그 기간에 쓰이지 않은 봇은 목록에 나오지 않습니다. 수치는 1시간마다 실행되는 사용량 분석 내보내기([사용량 분석 데이터](#사용량-분석-데이터))에서 오므로 최근 1시간 남짓은 빠져 있습니다.

![](./imgs/admin_bot_analytics.png)

봇을 선택하면 지식, 동기화 상태와 API 게시 설정을 보여 주는 관리 화면 `/admin/bot/<bot-id>`가 열립니다. 관리자는 여기서 봇의 게시된 API나 봇 자체를 삭제할 수 있습니다. 동기화가 멈춘 봇을 정리할 때 씁니다.

### API 관리

**관리자 패널** > **API 관리**는 게시된 API 목록을 보여 주고 같은 관리 화면을 엽니다. 게시 방법은 [PUBLISH_API_ko-KR.md](./PUBLISH_API_ko-KR.md)를 참고하세요.

![](./imgs/admn_api_management.png)

### 필수 봇

관리자는 모든 사용자에게 공유된 봇을 필수 봇으로 지정할 수 있습니다. 봇의 ⋯ 메뉴에서 **필수 봇으로 지정**을 선택합니다. 필수 봇은 봇 스토어의 필수 섹션에 나오므로 HR 도우미, IT 헬프데스크, 온보딩 안내처럼 모든 직원이 써야 하는 봇에 적합합니다. 일부 사용자나 그룹에만 공유한 봇은 지정할 수 없습니다. 필수 봇은 관리자가 **필수 봇 지정 해제**를 하기 전까지 소유자도 삭제할 수 없습니다.

![](./imgs/admin_bot_menue.png)
![](./imgs/bot_store.png)

### 피드백

사용자는 답변을 평가하고 답변이 좋지 않았던 이유를 남길 수 있습니다. 이 피드백을 바탕으로 봇의 지시문, 지식과 매개변수를 조정합니다. 피드백은 대화의 `MessageMap` 안에 메시지와 함께 저장되며 아래 쿼리 결과에 포함됩니다. Jupyter에서 분석하는 예는 [이 노트북](../examples/notebooks/feedback_analysis_example.ipynb)을 참고하세요.

![](./imgs/feedback_loop.png)

![](./imgs/feedback-using-claude-chat.png)

<a id="notes"></a>

### 사용량 분석 데이터

스택은 매시 5분에 직전 1시간 동안 대화 테이블에서 바뀐 내용을 DynamoDB 증분 내보내기(새 이미지와 이전 이미지 포함)로 S3에 내보냅니다. [Amazon Athena](https://aws.amazon.com/athena/)로 이 데이터를 조회하며, 봇 분석도 이 데이터를 읽습니다.

- 내보낸 데이터에는 대화 전문이 들어 있고, 사용자가 나중에 삭제한 대화도 이전 이미지에 남습니다. 내보낸 데이터와 Athena 쿼리 결과는 `usageAnalysisRetentionDays`(기본값 90일)가 지나면 삭제되므로 분석 범위도 이 기간입니다. 버킷과 Athena 접근 권한을 그에 맞게 제한하세요.
- 큰 대화(메시지 맵이 300 KB 초과)는 `MessageMap`에 `system` 항목만 있고, 메시지는 항목의 `LargeMessagePath`가 가리키는 큰 메시지 버킷의 객체에 있습니다.
- 데이터베이스와 테이블은 `default` 환경에서 `bedrockchatstack_usage_analysis.ddb_export`, 그 밖의 환경에서 `<env-prefix>_bedrockchatstack_usage_analysis.<env-prefix>_ddb_export`입니다(예: `dev_bedrockchatstack_usage_analysis.dev_ddb_export`).
- Athena 쿼리 편집기에서 출력 `UsageAnalysisWorkgroup…`의 작업 그룹을 선택하고 실행합니다.
- `datehour`는 내보낸 시각(UTC)이며 형식은 `yyyy/mm/dd/hh`입니다.

봇별 대화(`bot-id`는 봇 관리 화면 URL `/admin/bot/<bot-id>`의 끝부분):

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

사용자별 대화(`user-id`는 Cognito에서 사용자의 `sub` 속성. 봇 화면에는 소유자 이메일만 나옵니다):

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

명명된 환경에서는 `bedrockchatstack_usage_analysis.ddb_export`를 위의 이름으로 바꾸세요. 각 내보내기에는 그 1시간 안의 마지막 변경 뒤 상태가 들어 있으므로, 대화는 바뀐 시간대마다 한 번씩 나옵니다.

채팅 스택의 `TableAccessRole`은 대화 테이블과 봇 테이블을 읽고 씁니다. 이 역할은 IAM 경로 `/bedrock-chat/<env-prefix 또는 default>/` 아래의 역할과, 이름이 채팅 스택 이름이나 `ApiPublishmentStack`으로 시작하는 역할만 신뢰합니다. 따라서 계정에서 IAM 역할을 만들 수 있는 권한은 테이블 접근 권한만큼 민감합니다.

## 배포

### 첫 배포

[README](../README.md#deploy-using-cdk)대로 CDK로 배포합니다(`cdk`에서 `npm ci`와 `npx cdk bootstrap`을 실행한 뒤 `npx cdk deploy --all`, 명명된 환경은 `-c envName=<env-name>` 추가). `scripts/deploy.py`로도 첫 배포를 할 수 있습니다. 채팅 스택이 아직 없으면 알람 주제 확인을 건너뜁니다. 그 전에 `alarmEmail`을 설정하고 배포 뒤 AWS가 보내는 구독 확인 메일을 승인하세요. 이후 배포는 알람 주제에 확인된 구독자가 없으면 실행되지 않으며, `--allow-unwatched`를 주면 그대로 진행합니다.

배포 값을 어디에 둘지는 매개변수를 어디서 읽는지에 따라 다릅니다([README](../README.md#alarms-and-api-throttling)). `cdk.json`을 쓰는 경우 배포별 값(예: `bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd`, `alarmEmail`)은 Git이 무시하는 `cdk/cdk.context.json`에 둡니다. `cdk.json`에 정의된 키는 `cdk.json` 값이 우선합니다. 이 파일을 비우는 `cdk context --clear`는 실행하지 마세요. 전에 `-c`로 넘긴 값 없이 배포하면 그 값이 기본값으로 돌아가고, `alarmEmail`이 비면 이메일 구독이 삭제됩니다.

### 변경 배포

[scripts/deploy.py](../scripts/deploy.py)는 원격 브랜치의 최신 커밋이 CI를 통과했는지 확인한 뒤 배포하고 배포 기록을 남깁니다.

```sh
scripts/deploy.py --profile <프로필> --region <스택 리전> [--branch v3] [--env-name <env-name>] \
  [--ci github|none] [--allow-unwatched] [--yes]
```

Python 3, AWS CLI, `--ci github`이면 저장소의 검사 결과를 읽을 수 있게 로그인한 [GitHub CLI](https://cli.github.com/), `cdk`에서 `npm ci`를 마친 Node.js, Lambda 이미지를 만드는 Docker가 필요합니다. 다음 단계를 차례로 실행하고, 실패하면 그 자리에서 멈춥니다.

1. 작업 트리에 추적하지 않는 파일을 포함해 변경이 없어야 합니다(`git status --porcelain` 출력이 비어 있음).
2. `git fetch origin <브랜치>` 뒤 HEAD가 `origin/<브랜치>`(기본값 `v3`)여야 합니다.
3. CI를 통과해야 합니다(`--ci github`가 기본값입니다. 다른 CI를 쓰면 `--ci none`으로 이 단계를 건너뛰며, 이때 배포 기록에 `ci_run`이 없습니다). HEAD의 검사와, HEAD가 풀 리퀘스트의 병합 커밋이면 그 풀 리퀘스트 head 커밋의 검사를 봅니다. 그중 `ci-ok` 검사가 있고 성공해야 하며, 나머지 검사도 모두 끝나 success, skipped, neutral 중 하나여야 합니다. 병합 커밋에서는 바뀐 패키지의 push 워크플로만 실행되므로 풀 리퀘스트의 검사도 함께 봅니다.
4. `npx cdk ls --long --json`으로 환경의 스택과 리전을 읽습니다. 이름이 `BedrockChatStack`으로 끝나는 스택이 있어야 합니다.
5. 그 스택에 SNS 주제가 정확히 하나 있고, 확인된 구독이 하나 이상 있어야 합니다. 스택이 아직 없는 첫 배포는 이 단계를 건너뛰며, 알람 이메일 없이 운영하는 배포는 `--allow-unwatched`로 건너뜁니다.
6. `npx cdk diff --all`을 보여 주고 `Deploy these changes? [y/N]`를 묻습니다(`--yes`는 묻지 않음). 이어서 `npx cdk deploy --all --require-approval never`를 실행합니다.
7. `--region`의 SSM 파라미터 `/ops/bedrock-chat/<stage>/release`에 배포 기록을 씁니다. 필드는 `ts`, `project`, `stage`, `git_sha`, `dirty`(false), `image_digests`(빈 값), `ci_run`(`ci-ok` 실행 URL), `deployer_arn`, `stacks`(`CREATE_COMPLETE` 또는 `UPDATE_COMPLETE` 상태인 앱의 스택)입니다. 배포가 실패하면 기록하지 않습니다.

`--env-name`은 CDK에 `-c envName=<env-name>`을 넘기고 stage `<env-name>`으로 기록합니다. 지정하지 않으면(`default` 환경) stage는 `prod`입니다. CDK 명령은 `AWS_PROFILE`과 `AWS_REGION`을 `--profile`, `--region` 값으로 설정해 실행합니다. 게시된 API 스택과 지식 기반 스택은 앱에 속하지 않으며, 사용자가 API를 게시하거나 지식을 동기화할 때 CodeBuild가 만듭니다.

이 파라미터의 버전 이력이 곧 배포 이력입니다.

```sh
aws ssm get-parameter-history --profile <프로필> --region <스택 리전> \
  --name /ops/bedrock-chat/<stage>/release --query 'Parameters[].Value'
```

### 되돌리기

`scripts/deploy.py`는 원격 브랜치의 최신 커밋만 배포합니다. 이전 릴리스로 돌아가려면 배포 이력에서 그 `git_sha`를 찾아 그 커밋을 가리키는 브랜치를 푸시하고, 그 브랜치를 체크아웃해 배포합니다.

```sh
git push origin <git_sha>:refs/heads/rollback-<날짜>
git fetch origin rollback-<날짜> && git checkout --detach origin/rollback-<날짜>
scripts/deploy.py --profile <프로필> --region <스택 리전> --branch rollback-<날짜> [--env-name <환경 이름>]
```

실행되는 `scripts/deploy.py`는 그 커밋의 것입니다. #118 이전 커밋은 `--ci`와 `--allow-unwatched`를 모르고, #95 이전 커밋에는 `scripts/deploy.py`가 없습니다. 이때는 `cdk/`에서 `npx cdk deploy --all`(이름 있는 환경이면 `-c envName=<환경 이름>`)을 실행하고, 릴리스 기록은 직접 쓰거나 생략합니다. CI 검사는 그 커밋이 병합될 때 받은 결과를 씁니다. 테이블 인덱스 변경이나 데이터 마이그레이션을 거슬러 되돌릴 때는 [업그레이드](#업그레이드)와 같이 주의하세요.

### 배포 뒤 확인

[tools/e2e](../tools/e2e/README.md)의 종단 간 점검을 실행합니다. Bedrock을 호출하고 배포에 임시 사용자를 만들었다가 지우므로, 시험해도 되는 배포에서만 실행하세요.

## 모니터링

### 알람

채팅 스택의 알람은 ALARM 상태가 될 때와 OK로 돌아올 때 모두 SNS 주제(출력 `MonitoringAlarmTopicArn…`과 `AlarmTopicArnExport`, 뒤의 것은 `BedrockClaudeChatAlarmTopicArn`으로 내보내며 이름 있는 환경은 앞에 `<환경 이름>-`이 붙음)로 알립니다. `alarmEmail`은 이메일 주소 하나를 구독시키며, 다른 구독자는 주제에 직접 추가할 수 있습니다. 알람 이메일마다 구독 취소 링크가 있어 한 번 누르면 `scripts/deploy.py`가 알아챌 때까지 모든 알람이 끊깁니다. 이를 막으려면 확인 이메일의 링크를 열지 말고, 링크의 `Token` 파라미터를 복사해 `aws sns confirm-subscription --topic-arn <arn> --token <토큰> --authenticate-on-unsubscribe true`로 구독을 확인하세요. 그러면 구독 취소에 AWS 자격 증명이 필요합니다. 링크를 열면 이 보호 없이 구독이 확인됩니다. 구독은 스택이 소유하므로, 이렇게 확인된 구독을 보호하려면 `alarmEmail` 없이 한 번 배포해 구독을 지우고 다시 넣어 배포(구독자가 없으므로 `--allow-unwatched` 사용)한 뒤 새 이메일을 위와 같이 확인하세요. 구독을 직접 취소하거나 추가하지 마세요. 모든 알람은 기간 하나를 평가하고, 데이터가 없으면 정상으로 보며, 이름은 `bedrock-chat-<stage>-<조건>`입니다([monitoring.ts](../cdk/lib/constructs/monitoring.ts)). 알람 이름은 리전 안에서 고유하므로 `default`와 stage가 같은 `prod` 환경은 다른 계정이나 리전에 배포해야 합니다.

| 알람 | 울리는 조건 | 먼저 볼 곳 |
|---|---|---|
| `bedrock-chat-<stage>-api-server-errors` | HTTP API가 5분 동안 5xx를 한 번 이상 응답 | REST API 핸들러 로그의 오류 |
| `bedrock-chat-<stage>-chat-errors` | 채팅 핸들러가 5분 동안 `Failed to run stream handler`, `Bedrock request failed`, `Bedrock throttled the request`를 한 번 이상 기록 | 채팅 핸들러 로그의 오류. 스로틀링이면 해당 모델의 Bedrock 할당량 |
| `bedrock-chat-<stage>-web-socket-handler-errors` | 채팅 핸들러 Lambda가 5분 동안 한 번 이상 실패(시간 초과, 메모리 부족, 초기화 오류) | 채팅 핸들러 로그의 `Task timed out`, `Runtime.` 오류 |
| `bedrock-chat-<stage>-chat-connection-authorizer-errors` | WebSocket 권한 부여자가 5분 동안 한 번 이상 실패하거나 `Failed to fetch the signing keys`를 기록. 새 채팅이 연결되지 않음 | 권한 부여자 로그 |
| `bedrock-chat-<stage>-web-socket-handler-throttles` | 5분 동안 Lambda 동시성 한도로 채팅 핸들러가 한 번 이상 스로틀링됨. `apiThrottleRateLimit`에 따른 API Gateway 429와는 다름 | 계정의 Lambda 동시성 |
| `bedrock-chat-<stage>-knowledge-sync-failures` | 지식 동기화 상태 머신 실행이 실패, 시간 초과 또는 중단됨 | Step Functions 실행(출력 `EmbeddingStateMachineArn`), [지식 동기화 복구](#지식-동기화-복구) |
| `bedrock-chat-<stage>-bot-knowledge-sync-failures` | 봇의 동기화가 실패(동기화 상태 핸들러 로그의 `Knowledge sync failed`). 실행 자체는 성공으로 끝남 | 봇 편집 화면의 실패 이유, [지식 동기화 복구](#지식-동기화-복구) |
| `bedrock-chat-<stage>-sync-status-handler-errors` | 동기화 결과 기록이 실패. 봇이 `QUEUED`나 `RUNNING`에 머물거나, 동기화 중 삭제된 봇의 지식 기반 스택이 남아 있을 수 있음 | 동기화 상태 핸들러 로그, 봇이 없는 `BrChatKbStack*` 스택 |
| `bedrock-chat-<stage>-bot-removal-failures` | 봇 삭제 DLQ에 메시지가 있음 | [봇 삭제 복구](#봇-삭제-복구) |
| `bedrock-chat-<stage>-usage-export-errors` | 1시간마다 실행되는 사용량 분석 내보내기가 실패. 그 시간대가 사용량 분석에서 빠짐 | 내보내기 핸들러 로그, [사용량 내보내기 다시 실행](#사용량-내보내기-다시-실행) |
| `bedrock-chat-<stage>-bot-usage-update-failures` | 1시간 동안 봇 사용량 업데이트가 한 번 이상 실패. 답변은 저장됨 | 채팅 핸들러 로그의 오류 |
| `bedrock-chat-<stage>-internet-search-failures` | 1시간 동안 인터넷 검색이 한 번 이상 실패. 예를 들어 검색 요금제 소진(Tavily는 계정 한도에 이르면 HTTP 433 응답), 키 거부, AgentCore Web Search가 없는 `webSearchRegion`. 모델은 검색 없이 답변함 | 채팅 핸들러 로그의 `Internet search failed` |
| `bedrock-chat-<stage>-daily-chat-cost` | 하루 채팅 비용이 `dailyChatCostAlarmUsd`(기본값 100, 0이면 알람 없음)에 이름 | [비용](#비용) |

게시된 API 스택마다 같은 주제로 알리는 알람 5개가 추가되며, 이름은 `bedrock-chat-<stage>-api-<소문자 봇 ID>-<조건>`이고 모두 5분 동안 한 번 이상이면 울립니다([api-publishment-stack.ts](../cdk/lib/api-publishment-stack.ts)).

| 조건 | 울리는 조건 |
|---|---|
| `failed-answers` | 큐 소비자가 메시지에 답하지 못하고 클라이언트에게 실패를 기록함 |
| `chat-queue-dlq-messages` | 메시지가 API의 DLQ로 이동함 |
| `api-handler-errors` | API 핸들러 Lambda가 실패함 |
| `sqs-consume-handler-errors` | 큐 소비자 Lambda가 기록한 답변 실패 밖에서 실패함(예: 시간 초과, 초기화 오류) |
| `api-server-errors` | API가 5XX로 응답함. FastAPI는 핸들러의 예외를 500 응답으로 바꾸므로 Lambda 오류 지표에는 잡히지 않음 |

게시된 API는 게시할 때의 알람을 그대로 유지합니다. [업그레이드](#업그레이드)를 참고하세요.

### 대시보드

CloudWatch 대시보드 `bedrock-chat-<stage>-<스택 리전>`(출력 `MonitoringDashboardName…`)은 기본으로 2주를 보여 줍니다.

- 채팅 스택의 모든 알람 상태
- `Ops/CostUSD` 기준 구성 요소별 일일 비용과 일일 비용 알람 기준선
- 채팅 핸들러의 호출, 오류, 스로틀과 p95 실행 시간
- 채팅 핸들러의 `answer_metrics` 기준 모델별 답변: 건수, 첫 텍스트까지 시간(p50, p95), p95 실행 시간, 출력 토큰, USD
- HTTP API의 요청, 4xx, 5xx
- 일별 지식 동기화 성공과 실패

### 로그

앱의 Lambda 함수는 로그를 3개월 동안 보관합니다. 백엔드는 로그 레코드마다 JSON 객체 하나를 씁니다. 필드는 `ts`, `level`, `logger`, `msg`, `project`, `stage`, `component`(함수 이름), 답변을 생성하는 동안의 `run_id`, 오류일 때의 `exception`이며, 비밀값처럼 보이는 값은 `[redacted]`로 바뀝니다. Lambda 자체가 남기는 줄(`START`, `REPORT`, `Task timed out`)은 일반 텍스트입니다.

로그 그룹 이름은 스택과 구성 이름 뒤에 해시가 붙은 형태입니다(예: `BedrockChatStack-WebSocketHandlerV2LogGroup…`).

| 함수 | 로그 그룹 이름에 들어가는 문자열 |
|---|---|
| 채팅(WebSocket) 핸들러 | `WebSocketHandlerV2LogGroup` |
| WebSocket 권한 부여자 | `WebSocketConnectAuthorizerLogGroup` |
| REST API 핸들러 | `BackendApiHandlerV2LogGroup` |
| 지식 동기화 상태 핸들러 | `EmbeddingUpdateSyncStatusHandlerLogGroup` |
| 봇 삭제 핸들러 | `EmbeddingBotRemovalHandlerLogGroup` |
| 사용량 분석 내보내기 | `UsageAnalysisExportHandlerLogGroup` |
| 게시된 API 핸들러와 큐 소비자 | `ApiPublishmentStack<봇 ID>`의 `ApiHandlerLogGroup`, `SqsConsumeHandlerLogGroup` |

앱의 채팅 답변은 채팅 핸들러 로그에, REST API 호출은 REST API 핸들러 로그에, 게시된 API는 각 큐 소비자 로그에 남습니다.

### 답변 지표

모든 채팅 답변은 실패한 답변(`stop_reason`이 `error`)과 사용자가 중지한 답변(`cancelled`)까지 JSON 한 줄을 남깁니다([chat_strands.py](../backend/app/strands_integration/chat_strands.py)).

| 필드 | 의미 |
|---|---|
| `event` | `answer_metrics` |
| `project`, `stage`, `run_id` | 프로젝트와 stage(배포의 태그), 답변의 실행 ID |
| `model` | 앱의 모델 ID([model_registry.py](../backend/app/model_registry.py)의 `MODELS` 키) |
| `stop_reason` | 모델의 종료 이유, 또는 `error`, `cancelled` |
| `ttft_ms` | 에이전트 실행 시작부터 첫 텍스트나 추론이 스트리밍되기까지의 시간. 그 전에 실행된 도구 시간을 포함하며, 스트리밍된 것이 없으면 null |
| `duration_ms` | 도구를 포함한 전체 실행 시간 |
| `model_calls` | 실행 중 모델 호출 수 |
| `input`, `output`, `cache_read_input`, `cache_write_input` | 실행의 토큰 수 |
| `usd_micros` | 실행 중 모델 호출 가격(100만분의 1달러 단위) |

### 사용량 이벤트와 비용 지표

앱이 가격을 매기는 유료 호출마다 사용량 이벤트가 JSON 한 줄로 남습니다([metrics.py](../backend/app/metrics.py), [ops_helper.py](../backend/app/ops_helper.py)).

- `event`(`usage`), `ts`, `project`, `stage`, `run_id`
- `component`: `answer`, `title`, `page_summary`(인터넷 검색으로 찾은 페이지 요약), `internet_search`
- `provider`(`bedrock`, `aws`, `tavily`), `model`(Bedrock 모델 ID 또는 검색 상품), `kind`(`llm` 또는 `search`)
- 수량: `input`, `output`, `cache_read`, 캐시 쓰기에는 `cache_write_5m` 또는 `cache_write_1h`와 `cache_ttl`, 검색에는 `units`
- `usd_micros`(가격을 모르면 0이 아니라 null), `price_version`(가격표 날짜)

한 답변의 호출은 같은 `run_id`를 씁니다. 제목은 별도 요청에서 생성됩니다. 이벤트마다 다음 지표도 게시합니다.

- 가격을 알면 네임스페이스 `Ops`의 `CostUSD`(검색은 `Units`도). 차원은 `Project`, `Stage`와 `Project`, `Stage`, `Component`입니다.
- 일일 비용 알람이 합산하는 네임스페이스 `BedrockChat`(명명된 환경은 `BedrockChat/<env-prefix>`)의 `ChatCost`. 게시된 API도 같은 네임스페이스에 게시합니다.

같은 네임스페이스에는 `BotUsageUpdateFailures`, `InternetSearchFailures`, `ModelCallLimitReached`, `FailedAnswers`(차원 `PublishedApiId`)와 로그 필터 집계 `ChatErrorCount`, `SigningKeyFetchFailureCount`, `BotKnowledgeSyncFailureCount`도 있습니다.

### Logs Insights 쿼리

위 로그 그룹을 선택하고 CloudWatch Logs Insights에서 실행합니다. `output`은 Logs Insights의 예약어이므로 토큰 필드는 `` `output` ``처럼 백틱으로 감쌉니다.

모델별 지연, 토큰, 비용:

```
filter event = "answer_metrics"
| stats count(*) as answers, pct(ttft_ms, 50) as ttft_p50, pct(ttft_ms, 95) as ttft_p95, pct(duration_ms, 50) as p50, pct(duration_ms, 95) as p95, sum(`output`) as output_tokens, sum(cache_read_input) as cache_read_tokens, sum(cache_write_input) as cache_write_tokens, sum(usd_micros) / 1000000 as usd by model
| sort answers desc
```

실패하거나 중지된 답변:

```
filter event = "answer_metrics" and stop_reason in ["error", "cancelled"]
| stats count(*) as answers by model, stop_reason
```

구성 요소별 비용:

```
filter event = "usage"
| stats count(*) as calls, sum(usd_micros) / 1000000 as usd by component, model
| sort usd desc
```

답변 하나의 전체 기록(실행 ID는 그 답변의 로그 레코드와 이벤트에 있음):

```
filter run_id = "<실행 ID>"
| fields @timestamp, event, level, msg, component, model, usd_micros
| sort @timestamp asc
```

오류:

```
filter level = "ERROR"
| fields @timestamp, logger, msg, run_id, exception
| sort @timestamp desc
| limit 50
```

핸들러가 로그를 남기기 전에 호출이 끝난 Lambda 실패:

```
filter @message like /Task timed out|Runtime\./
| fields @timestamp, @message
| sort @timestamp desc
```

## 비용

앱은 [model_registry.py](../backend/app/model_registry.py)의 정가(`PRICE_VERSION`이 가격표 날짜)로 다음 호출의 가격을 계산합니다.

- 답변, 제목, 페이지 요약의 모델 호출
- 쿼리당 0.007 USD인 AgentCore Web Search(`WEB_SEARCH_PRICE_PER_QUERY`, 월 무료 쿼리 이후 가격)

집계하지 않는 항목: Tavily 검색(계정 요금제의 크레딧으로 과금되며 이벤트의 `usd_micros`가 null), Brave, Firecrawl, DuckDuckGo 검색(이벤트 없음), Bedrock Agent 호출, 지식 기반 검색과 수집(파싱 모델 포함), 사용자가 중지한 모델 호출의 토큰(사용량을 보고하지 않음), 인프라 비용. 실제 청구액은 AWS Cost Explorer에서 봅니다. 지식 기반 스택과 게시된 API 스택을 포함한 모든 스택에 `Project` = `bedrock-chat`, `Stage` = `<stage>`, `ManagedBy` = `cdk` 태그가 붙으므로, 이 태그를 비용 할당 태그로 활성화하면 비용을 태그별로 묶어 볼 수 있습니다.

확인할 곳:

- 대시보드의 비용 위젯과 `daily-chat-cost` 알람. `dailyChatCostAlarmUsd`는 배포의 실제 일일 비용에 가깝게 설정하세요.
- 위의 구성 요소별 비용 쿼리와, 비용이 큰 봇을 보여 주는 봇 분석. 봇 분석은 같은 모델 가격으로 계산한 대화의 `TotalPrice`를 씁니다.
- 쓰지 않아도 과금되는 인프라: 봇 스토어(`enableBotStore`)의 OpenSearch Serverless 컬렉션과, 전용 지식 기반을 쓰는 봇마다 생기는 컬렉션(`maxDedicatedKnowledgeBasesPerUser`로 제한). 봇이 없어진 `BrChatKbStack*` 스택도 계속 과금되므로 [봇 삭제 복구](#봇-삭제-복구)를 참고하세요.
- 큰 메시지 버킷은 큰 대화를 저장할 때마다 이전 버전을 30일 동안 보관하므로, 대략 최근 한 달 동안 저장한 크기만큼 쌓입니다.

Claude 프롬프트 캐시는 1시간 유지됩니다(`model_registry.py`의 `CLAUDE_CACHE_TTL`). 캐시 쓰기 단가는 5분 캐시의 입력 단가 1.25배 대신 2배이고, 읽기는 어느 쪽이든 0.1배이므로, 후속 메시지가 5~60분 뒤에 자주 올 때 이득입니다. 배포에서 이 전제가 맞는지는 대화의 메시지 간격과 답변 지표의 `cache_read_input`, `cache_write_input`을 함께 보고 확인합니다.

## 운영 절차

### 지식 동기화 복구

봇의 지식 동기화가 대기 중이거나 실행 중이면 소유자는 봇을 저장할 수 없습니다(오류 코드 `knowledge_base_syncing`과 함께 409). 동기화가 시간 초과되거나 중단되면 봇은 `RUNNING` 상태로 남습니다. 이때는 다음과 같이 합니다.

1. Bedrock 리전의 Bedrock 콘솔과 CloudFormation에서 이전 수집 작업과 지식 기반 스택 빌드가 끝났는지 확인합니다. 겹쳐서 실행되면 새 동기화도 다시 실패할 수 있습니다.
2. 관리자가 봇을 저장하면 새 동기화가 대기열에 들어갑니다. 동기화에 실패한 봇은 변경 사항이 없어도 저장하면 동기화를 다시 시도합니다. 전용 지식 기반과 공유 지식 기반 모두, 재시도는 빠졌거나 실패한 봇 파일을 다시 수집하고 실패 전에 삭제한 파일을 지식 기반에서 정리합니다.
3. 또는 소유자나 관리자가 봇을 삭제합니다.

여러 봇을 한꺼번에 대기열에 넣으려면 봇 테이블에서 해당 봇의 `SyncStatus`를 `'QUEUED'`로 바꾸고 상태 머신(출력 `EmbeddingStateMachineArn`)을 시작합니다. [Multi-Tenant Usage of Knowledge Base](../README.md#multi-tenant-usage-of-knowledge-base)의 명령을 참고하세요.

동기화 중에도 봇을 삭제할 수 있습니다. 동기화가 끝나면 삭제된 봇을 위해 만든 지식 기반 스택을 삭제합니다. 이 삭제 요청이 실패하면 `sync-status-handler-errors`가 울립니다. 요청 뒤 스택 삭제 자체가 실패(`DELETE_FAILED`)하면 알람이 울리지 않으므로, Bedrock 리전의 CloudFormation에서 봇이 더 이상 없는 `BrChatKbStack*` 스택을 찾아 삭제하세요.

### 봇 삭제 복구

봇을 삭제하면 관련 리소스는 비동기로 지워집니다([bot_remove.py](../backend/app/bot_remove.py)). 지식 기반 스택, 게시된 API, 공유 지식 기반에 넣은 문서, 파일, 검색 API 키 시크릿, API 클라이언트의 대화가 대상입니다. 봇 테이블 스트림이 호출하는 삭제 핸들러는 실패한 레코드를 12시간 안에서 최대 5번 다시 시도하고, 그래도 실패하면 봇 삭제 DLQ로 보내며 `bot-removal-failures`가 울립니다.

DLQ 메시지에는 DynamoDB 스트림의 위치만 있고 봇 정보는 없습니다. 복구 절차는 다음과 같습니다.

1. 봇 삭제 핸들러 로그에서 봇을 찾습니다.

   ```
   filter @message like /Removing bot|Failed to clean up bot|Skipping event|Task timed out/
   | fields @timestamp, @message
   | sort @timestamp desc
   ```

   실패하면 `Failed to clean up bot <봇 ID> of user <사용자 ID>`와 실패한 단계의 오류가 남습니다. 시간 초과로 끝난 삭제는 실패 로그가 없고, 마지막 `Removing bot <봇 ID> of user <사용자 ID>` 뒤에 `Task timed out`이 남습니다.
2. 원인을 해결합니다. 예를 들어 `DELETE_FAILED` 상태의 스택은 Bedrock 리전의 CloudFormation에서 삭제하고, 권한이 없으면 권한을 추가합니다.
3. 봇 항목이 실제로 지워졌는지 확인합니다. 핸들러는 키가 가리키는 봇의 리소스를 봇이 남아 있어도 지웁니다. 다음 명령의 출력이 비어 있어야 합니다.

   ```sh
   aws dynamodb get-item --region <스택 리전> --table-name <BotTableNameV3 출력값> \
     --key '{"PK": {"S": "<사용자 ID>"}, "SK": {"S": "BOT#<봇 ID>"}}'
   ```

4. 해당 봇에 대해 핸들러를 다시 실행합니다. 모든 단계가 멱등이므로 이미 끝난 단계는 아무 일도 하지 않습니다. 함수 이름은 출력 `BotRemovalHandlerName`이며, 명령은 Bedrock 리전이 아니라 스택 리전에서 실행합니다. 삭제는 함수 제한 시간인 15분까지 걸릴 수 있으므로 CLI 읽기 제한 시간을 늘리고 재시도는 끕니다.

   ```sh
   cat > removal.json <<JSON
   {"Records": [{"dynamodb": {"Keys": {"PK": {"S": "<사용자 ID>"}, "SK": {"S": "BOT#<봇 ID>"}}}}]}
   JSON
   AWS_MAX_ATTEMPTS=1 aws lambda invoke --region <스택 리전> \
     --function-name <BotRemovalHandlerName> --cli-read-timeout 900 \
     --cli-binary-format raw-in-base64-out --payload file://removal.json result.json
   ```

   출력에 `FunctionError`가 없고, `result.json`이 `null`이며, 이번 실행의 함수 로그에 `Failed to clean up bot`과 `Skipping event`(키가 봇을 가리키지 않음)가 모두 없으면 성공입니다.
5. 알람이 해제되도록 DLQ(출력 `BotRemovalDeadLetterQueueUrl`)에서 메시지를 삭제합니다.

   ```sh
   QUEUE_URL=<BotRemovalDeadLetterQueueUrl>
   aws sqs receive-message --region <스택 리전> --queue-url "$QUEUE_URL" \
     --attribute-names SentTimestamp --query 'Messages[].[ReceiptHandle,Body]'
   aws sqs delete-message --region <스택 리전> --queue-url "$QUEUE_URL" \
     --receipt-handle <ReceiptHandle>
   ```

### 대화 복구

대화는 키가 `<사용자 ID>`, `<사용자 ID>#CONV#<대화 ID>`인 대화 테이블 항목입니다. 관련 문서(답변의 출처)는 정렬 키가 `<사용자 ID>#RELATED_DOCUMENT#<대화 ID>#<출처 ID>`인 항목입니다. 큰 대화는 메시지를 큰 메시지 버킷의 `<사용자 ID>/<대화 ID>/` 아래, 항목의 `LargeMessagePath`가 가리키는 키에 둡니다. 대화를 삭제하면 이들이 모두 삭제되지만, 일정 기간은 복구할 수 있습니다.

- 대화 테이블과 봇 테이블은 특정 시점 복구(PITR, 35일)를 씁니다.
- 큰 메시지 버킷은 버전 관리를 켜 두었고, 삭제되거나 덮어써진 객체를 30일 동안 보관합니다. 큰 대화는 저장할 때마다 새 키(`<사용자 ID>/<대화 ID>/message_map-<id>.json`)에 쓰고 이전 키를 삭제하므로 키를 덮어쓰는 일은 없습니다.

항목과 큰 메시지는 같은 시점의 것으로 복구해야 항목의 `LargeMessagePath`가 그 항목의 메시지를 가리킵니다. 스택 리전에서 다음과 같이 합니다.

1. 변경 전 시각으로 테이블을 새 테이블에 복원하고, 복원이 끝날 때까지 기다립니다.

   ```sh
   aws dynamodb restore-table-to-point-in-time --region <스택 리전> \
     --source-table-name <ConversationTableNameV3> --target-table-name <ConversationTableNameV3>-restore \
     --restore-date-time <시각, 예: 2026-01-31T09:00:00Z>
   aws dynamodb wait table-exists --region <스택 리전> --table-name <ConversationTableNameV3>-restore
   ```

2. 항목을 운영 테이블에 다시 씁니다.

   ```sh
   aws dynamodb get-item --region <스택 리전> --table-name <ConversationTableNameV3>-restore \
     --key '{"PK": {"S": "<사용자 ID>"}, "SK": {"S": "<사용자 ID>#CONV#<대화 ID>"}}' \
     --query Item > item.json
   aws dynamodb put-item --region <스택 리전> --table-name <ConversationTableNameV3> --item file://item.json
   ```

   삭제된 대화라면 관련 문서도 복사합니다. 복원한 테이블을 `--key-condition-expression 'PK = :pk AND begins_with(SK, :sk)'`, `:sk` = `<사용자 ID>#RELATED_DOCUMENT#<대화 ID>#`로 조회하고, 각 항목을 같은 방법으로 다시 씁니다.
3. 항목에 `LargeMessagePath`가 있으면 그 키의 삭제 마커를 지워 객체를 다시 현재 버전으로 만듭니다.

   ```sh
   aws s3api list-object-versions --region <스택 리전> --bucket <LargeMessageBucketName> \
     --prefix <LargeMessagePath> --query 'DeleteMarkers[?IsLatest].VersionId' --output text
   aws s3api delete-object --region <스택 리전> --bucket <LargeMessageBucketName> \
     --key <LargeMessagePath> --version-id <삭제 마커 버전 ID>
   ```

4. 복원한 테이블을 삭제하고(`aws dynamodb delete-table`. 삭제 방지가 켜져 있으면 먼저 `aws dynamodb update-table --no-deletion-protection-enabled`), 사용자 대화가 들어 있는 로컬 `item.json`도 지웁니다.

삭제된 봇은 이 방법으로 복구할 수 없습니다. 봇의 지식 기반, 파일과 게시된 API는 삭제 핸들러가 지웁니다.

### 사용자 데이터 삭제

Cognito에서 사용자를 삭제해도 그 사용자의 대화, 설정(맞춤 지시문), 봇은 삭제되지 않습니다. [delete_user_data.py](../backend/scripts/delete_user_data.py)는 사용자의 대화(큰 메시지와 관련 문서 포함), 설정, 그 사용자 아래의 모든 봇 테이블 항목(사용자의 봇과, 다른 사용자가 공유한 봇에 대한 연결)을 삭제합니다.

1. 사용자 ID, 즉 사용자의 `sub` 속성을 찾습니다. 외부 ID 공급자로 로그인하는 사용자는 Username과 값이 다릅니다.

   ```sh
   aws cognito-idp admin-get-user --region <스택 리전> --user-pool-id <AuthUserPoolId 출력값> \
     --username <사용자 이름> --query "UserAttributes[?Name=='sub'].Value" --output text
   ```

2. 이 사용자의 봇 중 게시 중인 봇이 없는지 확인합니다. 스크립트는 봇 항목을 직접 삭제하므로, API로 삭제할 때처럼 게시 진행 여부를 확인하지 않습니다.
3. `backend`에서(`poetry install` 뒤) 배포 계정 자격 증명과 채팅 스택 출력값으로 스크립트를 실행합니다. 먼저 `--yes` 없이 실행해 삭제할 대상을 확인하고, 이어서 `--yes`로 실행합니다.

   ```sh
   AWS_PROFILE=<profile> PYTHONPATH=. CONVERSATION_TABLE_NAME=<ConversationTableNameV3> BOT_TABLE_NAME=<BotTableNameV3> \
     LARGE_MESSAGE_BUCKET=<LargeMessageBucketName> REGION=<스택 리전> \
     poetry run python scripts/delete_user_data.py <사용자 ID> [--yes]
   ```

4. 봇 항목이 삭제되면 봇 삭제가 시작되어 봇의 지식 기반 스택, 문서, 게시된 API와 그 API 클라이언트의 대화가 삭제됩니다. 이 사용자가 공유한 봇은 다른 사용자도 더 이상 쓸 수 없습니다. `bot-removal-failures`를 지켜보고, 끝난 뒤 이 사용자 봇의 `ApiPublishmentStack<봇 ID>`나 `BrChatKbStack<봇 ID>` 스택이 남아 있지 않은지 확인하세요.
5. 아직 삭제하지 않았다면 Cognito에서 사용자를 삭제합니다.

삭제한 항목은 테이블의 특정 시점 복구에 최대 35일, 큰 메시지의 이전 버전은 30일 동안 남고, 사용량 분석 내보내기는 `usageAnalysisRetentionDays`가 지나면 만료됩니다. API 게시를 취소해도 클라이언트의 대화는 남으며, 봇을 삭제할 때 함께 삭제됩니다.

### 사용량 내보내기 다시 실행

내보내기 핸들러는 이벤트 `time`이 속한 시간의 직전 1시간을 내보내며, 재시도된 이벤트가 내보내기를 한 번만 시작하도록 이벤트의 `id`를 씁니다. 빠진 시간대(예: UTC 09:00~10:00)를 내보내려면 함수를 찾아 새 `id`로 호출합니다.

```sh
aws cloudformation list-stack-resources --region <스택 리전> --stack-name BedrockChatStack \
  --query "StackResourceSummaries[?ResourceType=='AWS::Lambda::Function' && starts_with(LogicalResourceId, 'UsageAnalysisExportHandler')].PhysicalResourceId" \
  --output text
aws lambda invoke --region <스택 리전> --function-name <내보내기 함수> \
  --cli-binary-format raw-in-base64-out \
  --payload '{"id": "manual-<yyyymmddhh>", "time": "<yyyy-mm-dd>T10:05:00Z"}' result.json
```

## 업그레이드

먼저 README의 [Upgrading an Existing Deployment](../README.md#upgrading-an-existing-deployment)를 읽고, [변경 배포](#변경-배포)대로 배포한 뒤 종단 간 점검을 실행합니다.

- DynamoDB는 테이블을 한 번 업데이트할 때 글로벌 보조 인덱스를 하나만 추가합니다. 대화 테이블에는 `SKIndex`와 `ConversationListIndex`가 있습니다. 둘 다 없다면(DynamoDB 콘솔 > 테이블 > 인덱스) 먼저 커밋 `d095ec1`을 `npx cdk deploy --all`로 배포해 `ConversationListIndex`를 추가한 다음(`scripts/deploy.py`는 브랜치의 최신 커밋만 배포합니다) 현재 버전을 배포하세요. upstream v3 배포에는 `SKIndex`가 있으므로 한 번에 업그레이드됩니다.
- upstream에서 업그레이드하는 경우: 사용량 분석 내보내기 버킷과 Athena 쿼리 결과 버킷에 `usageAnalysisRetentionDays`(기본값 90일) 만료 규칙이 생겨 오래된 내보내기가 삭제되므로, 먼저 복사해 두거나 값을 늘리세요. `CreatingBotAllowed`에는 upstream 기본값에 따라 자동으로 가입한 기존 멤버가 그대로 남으므로 Cognito에서 그룹을 검토하세요(`autoJoinUserGroups`의 기본값은 이제 `[]`).
- 게시된 API는 게시할 때의 코드와 스택 설정(기본 스로틀링, 알람, 비용 지표와 지표 네임스페이스)을 그대로 씁니다. 업그레이드한 뒤 API마다 게시를 취소하고 다시 게시하세요(게시된 API 위에 다시 게시할 수는 없습니다). 새 스택은 엔드포인트 URL과 API 키가 바뀌므로 클라이언트에 새 값을 전달해야 합니다. 클라이언트의 대화는 유지됩니다. 검색 엔진이 추가되기 전에 게시한 API는 봇이 그 엔진(예: AgentCore Web Search)을 쓰면 봇을 불러오지 못하므로, 엔진을 바꾸기 전에 다시 게시하고, `webSearchRegion`을 바꾼 뒤에도 다시 게시하세요.
