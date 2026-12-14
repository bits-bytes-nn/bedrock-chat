<h1 align="center">Bedrock Chat (BrChat)</h1>

[English](../README.md) | [한국어](./README_ko-KR.md) | [日本語](./README_ja-JP.md) | [中文](./README_zh-CN.md) | [Français](./README_fr-FR.md) | [Deutsch](./README_de-DE.md) | [Español](./README_es-ES.md) | [Italian](./README_it-IT.md) | [Norsk](./README_nb-NO.md) | [ไทย](./README_th-TH.md) | [Bahasa Melayu](./README_ms-MY.md) | [Tiếng Việt](./README_vi-VN.md) | [Polski](./README_pl-PL.md) | [Português Brasil](./README_pt-BR.md)

> [!NOTE]
> 영어와 한국어 README는 이 포크를 설명합니다. 다른 번역은 upstream 프로젝트를 따르므로 최신 내용과 다를 수 있습니다.

Bedrock Chat은 [Amazon Bedrock](https://aws.amazon.com/bedrock/) 기반의 다국어 생성형 AI 채팅 애플리케이션입니다. 사용자는 Claude, GPT, Grok, Amazon Nova, Mistral 모델과 대화하고, 자신의 지침과 지식(RAG)을 담은 봇을 만들고, 봇에 도구를 주어 에이전트로 쓰고, 봇을 공유하거나 API로 게시할 수 있습니다. AWS 관리형 서비스 위에서 동작하며 AWS CDK로 배포합니다.

이 저장소는 [aws-samples/bedrock-chat](https://github.com/aws-samples/bedrock-chat)의 포크입니다. 사용자와 운영자가 알아야 할 변경 사항은 [CHANGELOG.md](../CHANGELOG.md)에 있습니다.

![](./imgs/demo.gif)

> [!Warning]
> 버전 3은 버전 2 이하와 호환되지 않습니다. v2에서 업그레이드한다면 먼저 [마이그레이션 가이드](./migration/V2_TO_V3_ko-KR.md)를 따르세요. 그렇지 않으면 **v2의 봇을 사용할 수 없게 됩니다.**

## 목차

- [기능](#기능)
- [아키텍처](#아키텍처)
- [사전 요구 사항](#사전-요구-사항)
- [간편 배포](#간편-배포) (`bin.sh`)
- [CDK로 배포](#cdk로-배포)
- [설정](#설정)
- [기존 배포 업그레이드](#기존-배포-업그레이드)
- [리소스 제거](#리소스-제거)
- [추가 문서](#추가-문서)

## 기능

### 채팅

- 모델 선택기는 [`backend/app/model_registry.py`](../backend/app/model_registry.py)에 정의된 모델을 보여 줍니다. 이 파일이 모델의 이름, 기능, 가격, 요청 파라미터를 담은 유일한 모델 목록이며, 백엔드가 이 목록을 웹 앱에 전달합니다. `bedrockRegion`에서 Amazon Bedrock이 제공하지 않는 모델(온디맨드 또는 추론 프로파일 기준)은 숨겨지고, 배포에서 [`globalAvailableModels`](#기본-모델-설정)로 목록을 더 좁힐 수 있습니다.
- Bedrock이 더 이상 제공하지 않는 모델(레지스트리의 `RETIRED_MODELS`)은 선택할 수 없지만, 그 모델을 쓴 대화와 봇은 계속 읽을 수 있고 모델 이름도 표시됩니다.
- 확장 사고(extended thinking)를 지원하는 Claude 모델에는 추론 토글이 있습니다. 답변은 중지, 재생성할 수 있고 중간에 끊긴 답변은 이어서 생성할 수 있습니다.
- **맞춤 지시문**(메뉴 > 맞춤 지시문): 사용자의 모든 새 채팅에 전달되는 최대 3,000자의 지시문입니다. 채팅은 시작할 때의 지시문을 계속 사용합니다.
- **채팅 기록**: 제목으로 거르는 필터와, 채팅을 Markdown으로 내보내는 기능이 있습니다. 봇 스토어가 켜져 있으면 기록 페이지는 제목 필터 대신 대화 본문을 검색합니다.
- 화면은 여러 언어로 번역되어 있습니다. [언어 설정](#언어-설정)을 참고하세요.

### 봇 개인화와 봇 스토어

사용자는 봇에 자신의 지침과 지식(파일, 웹 페이지)을 추가합니다. 봇은 다른 사용자와 공유하거나, 봇 스토어에서 찾거나, 독립된 API로 게시할 수 있습니다([API 게시](./PUBLISH_API_ko-KR.md)).

<details>
<summary>스크린샷</summary>

![](./imgs/customized_bot_creation.png)
![](./imgs/fine_grained_permission.png)
![](./imgs/bot_store.png)
![](./imgs/bot_api_publish_screenshot3.png)

</details>

Cognito 그룹 `CreatingBotAllowed`의 구성원만 봇을 만들 수 있고, `PublishAllowed`의 구성원만 봇을 게시할 수 있습니다. 기존 [Amazon Bedrock 지식 기반](https://aws.amazon.com/bedrock/knowledge-bases/), S3 데이터 소스, Bedrock 에이전트를 봇에 연결하는 일은 관리자(그룹 `Admin`)만 할 수 있습니다. [새 사용자를 그룹에 자동으로 추가](#새-사용자를-그룹에-자동으로-추가)를 참고하세요.

![](./imgs/import_existing_kb.png)

### 지식 기반의 멀티 테넌트 사용

AWS 계정 하나에서 만들 수 있는 Bedrock 지식 기반 수에는 한도(기본 100개)가 있습니다. 그래서 새 봇은 공유 지식 기반의 테넌트를 사용합니다. 공통 설정을 가진 지식 기반 하나를 여러 봇이 함께 쓰고, 각 봇의 문서는 봇 ID로 걸러집니다. 봇마다 전용 지식 기반을 둘 수도 있으며, 전용 지식 기반마다 OpenSearch Serverless 컬렉션이 따로 생겨 봇이 있는 동안 비용이 발생합니다([제한](#전용-지식-기반-수-제한)).

기존 봇을 공유 지식 기반으로 옮기려면 봇의 지식 설정에서 "Create a tenant in a shared Knowledge Base"를 선택하세요. 여러 봇을 한 번에 옮기려면 봇을 수정한 뒤 동기화 상태 머신을 시작합니다(스택 출력 `BotTableNameV3`, `EmbeddingStateMachineArn`).

```bash
aws dynamodb execute-statement --statement "UPDATE \"$BotTableNameV3\" SET BedrockKnowledgeBase.type='shared' SET SyncStatus='QUEUED' WHERE PK='$UserID' AND SK='BOT#$BotID'"
# 옮길 봇마다 반복

aws stepfunctions start-execution --state-machine-arn $EmbeddingStateMachineArn
```

### 지식 기반 파싱

봇의 지식 설정에서는 PDF 파일과 이미지의 그림, 차트, 표를 읽는 고급 파서를 고를 수 있습니다. 파싱 모델은 다음과 같습니다.

- Claude Haiku 5.5와 Claude Haiku 4.5: 글로벌 교차 리전 추론 프로파일로 호출하므로 문서가 다른 리전에서 처리될 수 있습니다. `enableBedrockGlobalInference`가 false이면 새 봇에서는 선택할 수 없습니다(이미 이 모델을 쓰는 봇은 편집할 수 있지만 동기화는 실패합니다).
- Claude 3 Haiku: 레거시 옵션이며 모든 리전에서 제공되지는 않습니다.

Bedrock이 더 이상 제공하지 않는 Claude 3 Sonnet이나 Claude 3.5 Sonnet으로 저장된 봇은 기본 파서를 사용합니다. 봇의 파서는 봇을 만든 뒤에는 바꿀 수 없습니다.

> [!NOTE]
> OpenSearch Serverless는 새로 색인한 문서를 수집 후 약 1분이 지나야 반환하므로, 동기화는 수집이 끝나고 1분 뒤에 성공으로 표시됩니다.

### 프레젠테이션과 녹음

채팅 첨부 파일과 봇 지식 파일로 Bedrock이 직접 읽지 못하는 PowerPoint 프레젠테이션(`.pptx`)과 녹음 파일(`.mp3`, `.mp4`, `.wav`, `.flac`, `.ogg`, `.amr`, `.webm`, `.m4a`)도 올릴 수 있습니다. 업로드 후 텍스트로 변환됩니다.

- 프레젠테이션은 슬라이드 텍스트, 표, 발표자 노트를 추출합니다(최대 100MB).
- 녹음은 Amazon Transcribe로 전사합니다(최대 500MB). 말하는 언어를 한국어, 영어, 일본어, 중국어 중에서 판별하고 화자를 구분합니다.

지식 파일은 `<파일 이름>.txt`로 등록되고, 채팅 첨부 파일은 텍스트로 전송됩니다. 전사는 Bedrock 리전에서 실행되며 오디오 길이(분)에 따라 과금됩니다([Amazon Transcribe 요금](https://aws.amazon.com/transcribe/pricing/)).

### 크기 제한

메시지 하나의 첨부 파일은 변환된 프레젠테이션과 녹음의 텍스트를 포함해 모두 합쳐 3MB까지입니다. 긴 녹음의 전사본은 이 한도를 넘을 수 있으니 봇의 지식에 추가하세요. 대화 하나는 5MiB까지 커질 수 있습니다. 한도를 넘으면 첨부 파일을 빼거나 새 대화를 시작하세요.

### 에이전트

[Strands Agents](https://strandsagents.com/) 기반의 [에이전트 기능](./AGENT_ko-KR.md)을 쓰면 봇이 인터넷 검색, 지식 기반 검색, Bedrock 에이전트 같은 도구를 사용하고 작업을 여러 단계로 나눠 처리할 수 있습니다. 답변 하나는 모델 호출 20번에서 멈춥니다.

인터넷 검색은 다음 엔진을 지원합니다.

| 엔진 | 키 | 참고 |
|---|---|---|
| DuckDuckGo (`duckduckgo`) | 없음 | 요청 한도가 낮습니다. |
| [AgentCore Web Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html) (`agentcore`) | 없음(IAM) | 쿼리마다 AWS 계정에 과금되고 `webSearchRegion`에서 실행되며, 이 엔진을 쓴 답변은 출처를 표시합니다. |
| [Tavily](https://www.tavily.com/) (`tavily`) | API 키 | |
| [Brave Search](https://brave.com/search/api/) (`brave`) | API 키 | |
| [Firecrawl](https://www.firecrawl.dev/) (`firecrawl`) | API 키 | |

봇 소유자의 API 키는 AWS Secrets Manager에 저장됩니다. 봇 없는 채팅에서도 검색할 수 있습니다. [봇 없는 채팅의 인터넷 검색](#봇-없는-채팅의-인터넷-검색)을 참고하세요.

<details>
<summary>스크린샷</summary>

![](./imgs/agent1.png)
![](./imgs/agent2.png)

</details>

### 관리 기능

관리자는 게시된 API를 관리하고, 봇을 필수 봇으로 지정하고, 봇과 사용자의 사용량을 분석할 수 있습니다([관리자 가이드](./ADMINISTRATOR_ko-KR.md)).

<details>
<summary>스크린샷</summary>

![](./imgs/admin_bot_menue.png)
![](./imgs/bot_store.png)
![](./imgs/admn_api_management.png)
![](./imgs/admin_bot_analytics.png)

</details>

### 언어 설정

언어는 [i18next-browser-languageDetector](https://github.com/i18next/i18next-browser-languageDetector)로 감지하며, 애플리케이션 메뉴나 쿼리 문자열(예: `https://example.com?lng=ko`)로 바꿀 수 있습니다.

백엔드가 알려진 코드와 함께 반환한 오류는 번역해서 보여 줍니다. 그 밖의 오류는 언어가 영어이면 백엔드의 영어 메시지를, 다른 언어이면 번역된 일반 메시지를 보여 줍니다.

## 아키텍처

이 애플리케이션은 AWS 관리형 서비스로 구성되며 AWS 밖의 모델 API를 호출하지 않습니다.

- [Amazon CloudFront](https://aws.amazon.com/cloudfront/)와 [Amazon S3](https://aws.amazon.com/s3/): 콘텐츠 보안 정책(CSP)을 적용한 웹 앱 배포([React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/)).
- [Amazon API Gateway](https://aws.amazon.com/api-gateway/)와 [AWS Lambda](https://aws.amazon.com/lambda/): HTTP API([FastAPI](https://fastapi.tiangolo.com/), [AWS Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter))와 답변을 스트리밍하는 WebSocket API. 두 API 모두 요청 제한이 있고, WebSocket 연결은 `$connect` 단계에서 유효한 Cognito ID 토큰이 있어야 합니다.
- [Amazon Cognito](https://aws.amazon.com/cognito/): 사용자, 그룹, 선택적 외부 ID 공급자.
- [AWS WAF](https://aws.amazon.com/waf/): 웹 앱, Cognito, 게시된 API에 대한 선택적 IP 주소 제한.
- [Amazon DynamoDB](https://aws.amazon.com/dynamodb/): 대화, 봇, 사용자 설정. 큰 대화는 이전 버전을 30일 동안 보관하는 S3 버킷에 저장합니다.
- [Amazon Bedrock](https://aws.amazon.com/bedrock/): Converse API로 호출하는 모델과, 도구 사용을 위한 [Strands Agents](https://strandsagents.com/).
- [Amazon OpenSearch Serverless](https://aws.amazon.com/opensearch-service/features/serverless/) 위의 [Amazon Bedrock Knowledge Bases](https://aws.amazon.com/bedrock/knowledge-bases/): 하이브리드 또는 시맨틱 검색을 쓰는 RAG. [AWS Step Functions](https://aws.amazon.com/step-functions/)와 [AWS CodeBuild](https://aws.amazon.com/codebuild/)가 지식 기반 스택을 만들고 수집을 실행합니다.
- Amazon OpenSearch Serverless와 OpenSearch Ingestion(선택 기능인 봇 스토어): 봇과 대화 검색.
- [Amazon Transcribe](https://aws.amazon.com/transcribe/): 녹음 전사.
- DynamoDB Streams, Amazon SQS, Lambda: 삭제된 봇의 리소스 제거.
- [Amazon Athena](https://aws.amazon.com/athena/): 시간별 DynamoDB 내보내기를 이용한 사용량 분석.
- [Amazon CloudWatch](https://aws.amazon.com/cloudwatch/)와 [Amazon SNS](https://aws.amazon.com/sns/): 알람, 대시보드, JSON 로그([알람과 API 요청 제한](#알람과-api-요청-제한)).

![](./imgs/arch.png)

CDK 앱([`cdk/bin/bedrock-chat.ts`](../cdk/bin/bedrock-chat.ts))은 다음 스택으로 구성됩니다.

| 스택 | 리전 | 내용 |
|---|---|---|
| `BedrockChatStack` | 배포 리전 | 애플리케이션 |
| `BedrockRegionResourcesStack` | `bedrockRegion` | 문서 버킷. 지식 기반과 같은 리전에 있어야 합니다. |
| `FrontendWafStack` | `us-east-1` | CloudFront의 웹 ACL. IP 목록이 주소를 제한하고 `enableFrontendWaf`가 true일 때만 만듭니다. |

실행 중에는 애플리케이션이 CodeBuild로 스택을 더 만듭니다. 전용 지식 기반을 쓰는 봇마다 `BrChatKbStack<봇 ID>`, 공유 지식 기반용 `BrChatSharedKbStack`(둘 다 `bedrockRegion`), 게시된 API마다 `ApiPublishmentStack<API ID>`(배포 리전)입니다.

## 사전 요구 사항

- AWS 계정과, 배포에 쓸 관리자 권한 자격 증명.
- 위 서비스를 제공하는 배포 리전. 지식을 쓰는 봇에는 `bedrockRegion`에 [OpenSearch Serverless와 OpenSearch Ingestion](https://docs.aws.amazon.com/general/latest/gr/opensearch-service.html)이 필요합니다.
- [Amazon Bedrock을 제공하는](https://docs.aws.amazon.com/general/latest/gr/bedrock.html) `bedrockRegion`(기본값 `us-east-1`).
- 모델 액세스: `bedrockRegion`의 [Amazon Bedrock 콘솔](https://console.aws.amazon.com/bedrock/home) > Model catalog에서 제공할 모델을 플레이그라운드로 한 번씩 열어 보세요. AWS Marketplace로 판매되는 모델(Claude, GPT 등)은 첫 호출 때 계정에 활성화되며, 이때 애플리케이션 역할에는 없는 AWS Marketplace 권한이 필요합니다. Anthropic 모델은 일회성 사용 사례 양식 제출이 필요할 수도 있습니다. [Amazon Bedrock 파운데이션 모델 액세스](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html)를 참고하세요.
- `bin.sh`를 쓸 때: AWS CloudShell, 또는 AWS CLI와 `jq`가 있는 셸.
- CDK로 배포할 때: UNIX 셸, Docker, Node.js 22. Python 3.13과 Poetry는 [로컬 개발](./LOCAL_DEVELOPMENT_ko-KR.md)에만 필요합니다.

## 간편 배포

`bin.sh`는 저장소를 복제해 CDK 배포를 실행하는 임시 CodeBuild 프로젝트(스택 `CodeBuildForDeploy`)를 만듭니다. 로컬에 따로 설치할 것이 없습니다.

1. 배포할 리전에서 [CloudShell](https://console.aws.amazon.com/cloudshell/home)을 엽니다.
2. 다음을 실행합니다.

   ```sh
   git clone https://github.com/bits-bytes-nn/bedrock-chat.git
   cd bedrock-chat
   chmod +x bin.sh
   ./bin.sh --repo-url https://github.com/bits-bytes-nn/bedrock-chat.git
   ```

3. 새 배포이거나 이미 v3를 쓰는 배포라면 `y`를 입력합니다. v2 이하에서 올라온다면 멈추고 [마이그레이션 가이드](./migration/V2_TO_V3_ko-KR.md)를 먼저 읽으세요.

> [!IMPORTANT]
> CodeBuild는 `--repo-url`을 새로 복제해 배포합니다. 기본값은 `bin.sh`를 실행한 클론의 `origin`이며(SSH 주소는 HTTPS 주소로 바꾸고, 없으면 upstream aws-samples/bedrock-chat), CodeBuild가 복제할 수 있도록 공개 저장소여야 하고 `--version`(기본값 `v3`) 브랜치가 그 저장소에 있어야 합니다. 빌드가 끝나면 `bin.sh`는 관리자 권한을 가진 CodeBuild 프로젝트가 들어 있는 `CodeBuildForDeploy` 스택을 삭제합니다.

빌드가 성공하면 `bin.sh`가 웹 앱 URL을 출력합니다.

```
Frontend URL: https://xxxxxxxxx.cloudfront.net
```

빌드 상태가 `SUCCEEDED`가 아니거나 URL이 출력되지 않으면, `bin.sh`가 출력한 로그 그룹과 스트림에서 실패한 명령을 찾아 원인을 고친 뒤 같은 파라미터로 `bin.sh`를 다시 실행하세요.

### 선택 파라미터

| 옵션 | 효과 | 기본값 |
|---|---|---|
| `--enable-self-register` | `selfSignUpEnabled`를 true로 설정해 URL에 접근할 수 있는 누구나 가입할 수 있게 합니다. `--allowed-signup-email-domains`와 IP 제한을 함께 쓰세요. (`--disable-self-register`도 받으며 기본값을 유지합니다.) | 꺼짐 |
| `--enable-lambda-snapstart` | [Lambda SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html)를 켜 둡니다. 이 플래그가 없으면 `bin.sh`는 `enableLambdaSnapStart`를 false로 설정합니다. | 꺼짐 |
| `--ipv4-ranges` | 허용할 IPv4 범위, 쉼표로 구분(`allowedIpV4AddressRanges`). | 모든 주소 |
| `--ipv6-ranges` | 허용할 IPv6 범위, 쉼표로 구분(`allowedIpV6AddressRanges`). | 모든 주소 |
| `--disable-ipv6` | `allowedIpV6AddressRanges`를 `[]`로 설정합니다. IPv6 주소는 모두 차단되고 CloudFront는 IPv4로만 서비스합니다. | IPv6 켜짐 |
| `--allowed-signup-email-domains` | 가입을 허용할 이메일 도메인, 쉼표로 구분(`allowedSignUpEmailDomains`). | 제한 없음 |
| `--bedrock-region` | Bedrock을 호출할 리전(`bedrockRegion`). | `us-east-1` |
| `--repo-url` | CodeBuild가 복제할 저장소. | 클론의 `origin`(없으면 upstream aws-samples) |
| `--version` | 배포할 `--repo-url`의 브랜치나 태그. | `v3` |
| `--cdk-json-override` | 배포 전에 `cdk/cdk.json`에 병합할 JSON 객체로, 파일의 값보다 우선합니다. 모든 [파라미터](#파라미터)를 이 방법으로 설정할 수 있습니다. | `{}` |

> [!IMPORTANT]
> IPv4 목록과 IPv6 목록은 따로 적용됩니다. `--ipv4-ranges`만 제한하면 모든 IPv6 주소가 허용되므로 `--ipv6-ranges`나 `--disable-ipv6`도 함께 넘기세요. 이 목록은 웹 앱과 Cognito에만 적용됩니다. 게시된 API는 `publishedApiAllowedIpV4AddressRanges`와 `publishedApiAllowedIpV6AddressRanges`를 쓰며, `--cdk-json-override`로 설정할 수 있습니다.

CodeBuild에는 `cdk/cdk.context.json`이 없으므로, 보통 이 파일에 두는 값(예: `alarmEmail`, `defaultChatSearchEngine`)은 실행할 때마다 `--cdk-json-override`로 넘기거나 포크에 커밋해야 합니다. 예시는 다음과 같습니다.

```bash
./bin.sh --repo-url https://github.com/bits-bytes-nn/bedrock-chat.git \
  --ipv4-ranges "192.0.2.0/25,192.0.2.128/25" \
  --ipv6-ranges "2001:db8:1:2::/64" \
  --allowed-signup-email-domains "example.com" \
  --cdk-json-override '{
  "context": {
    "bedrockRegion": "us-west-2",
    "allowedCountries": ["US", "CA"],
    "globalAvailableModels": [
      "claude-v5.5-sonnet",
      "claude-v5.5-haiku",
      "amazon-nova-pro",
      "gpt-6.1-terra"
    ],
    "alarmEmail": "ops@example.com"
  }
}'
```

### 첫 로그인

![](./imgs/signin.png)

자체 가입은 기본적으로 꺼져 있으므로 첫 사용자를 직접 만들고 관리자로 지정합니다. 사용자 풀 ID는 배포 리전에 있는 `BedrockChatStack`의 `AuthUserPoolId...` 출력이며, Cognito가 임시 비밀번호를 이메일로 보냅니다.

```sh
aws cognito-idp admin-create-user --user-pool-id <user-pool-id> --username user@example.com \
  --desired-delivery-mediums EMAIL --user-attributes Name=email,Value=user@example.com Name=email_verified,Value=true
aws cognito-idp admin-add-user-to-group --user-pool-id <user-pool-id> --username user@example.com --group-name Admin
```

봇을 만들 수 있어야 하는 사용자는 `CreatingBotAllowed`에, API를 게시할 수 있어야 하는 사용자는 `PublishAllowed`에 추가하세요.

## CDK로 배포

CodeBuild 대신 로컬에서 CDK를 실행하는 방법입니다.

1. 저장소를 복제하고 CDK 의존성을 설치합니다.

   ```sh
   git clone https://github.com/bits-bytes-nn/bedrock-chat.git
   cd bedrock-chat/cdk
   npm ci
   ```

2. 배포 값을 설정합니다([파라미터 정의](#파라미터-정의)). `bedrockRegion`이 `us-east-1`이 아니라면 적어도 이 값은 정하세요. 예를 들어 `cdk/cdk.context.json`에 다음과 같이 둡니다.

   ```json
   { "bedrockRegion": "us-west-2", "alarmEmail": "ops@example.com" }
   ```

3. CDK 부트스트랩을 한 번 실행합니다. 인수 없이 실행하면 `cdk bootstrap`은 앱의 스택이 쓰는 모든 계정과 리전(배포 리전, `bedrockRegion`, 프런트엔드 웹 ACL을 만들 때는 `us-east-1`)을 부트스트랩합니다.

   ```sh
   npx cdk bootstrap
   ```

4. 모든 스택을 배포합니다.

   ```sh
   npx cdk deploy --require-approval never --all
   ```

출력에는 웹 앱 URL인 `BedrockChatStack.FrontendURL`이 포함됩니다.

```
Outputs:
BedrockChatStack.AuthUserPoolClientIdXXXXX = xxxxxxx
BedrockChatStack.AuthUserPoolIdXXXXXX = ap-northeast-1_XXXX
BedrockChatStack.BackendApiBackendApiUrlXXXXX = https://xxxxx.execute-api.ap-northeast-1.amazonaws.com
BedrockChatStack.FrontendURL = https://xxxxx.cloudfront.net
```

그다음 [첫 로그인](#첫-로그인)과 같이 첫 사용자를 만드세요.

> [!Important]
> 로컬 디스크 공간이 거의 없으면 CDK 부트스트랩이나 에셋 번들링이 실패할 수 있습니다. 배포 전에 볼륨을 늘리세요.

### 파라미터 정의

파라미터는 [`cdk/lib/utils/parameter-models.ts`](../cdk/lib/utils/parameter-models.ts)에서 검증하며, 기본값도 이 파일에 있습니다. 값은 다음 두 곳 중 하나에서 옵니다.

**CDK 컨텍스트**(`cdk/parameter.ts`에 `default` 환경이 없을 때 사용):

- [`cdk/cdk.json`](../cdk/cdk.json)(Git에 포함): 대부분 파라미터의 공통 기본값.
- `cdk/cdk.context.json`(Git에서 제외): 한 배포의 값. `cdk.json`에 없는 키에만 적용되며, 그래서 `cdk.json`에는 `bedrockRegion`, `webSearchRegion`, `enableBotStore`, `defaultChatSearchEngine`, `alarmEmail`, `dailyChatCostAlarmUsd`가 없습니다. `cdk.json`에 있는 키를 바꾸려면 `cdk.json`을 고치거나 `-c`를 쓰세요.
- 명령줄의 `-c key=value`: 두 파일보다 우선하며 그 배포에만 적용됩니다. 예: `npx cdk deploy --all -c bedrockRegion=ap-northeast-2`. `-c`에는 문자열, 숫자, `true`/`false`를 쓸 수 있고, 목록과 객체는 파일에 설정합니다.

CDK는 조회 결과도 `cdk.context.json`에 캐시합니다. `cdk context --clear`나 `--reset`을 실행하지 마세요. 다음 배포에서 배포 값이 기본값으로 돌아갑니다.

**`cdk/parameter.ts`**(타입 검사됨):

```typescript
bedrockChatParams.set("default", {
  bedrockRegion: "us-east-1",
  allowedIpV4AddressRanges: ["192.168.0.0/16"],
  allowedIpV6AddressRanges: [],
  globalAvailableModels: ["claude-v5.5-sonnet", "claude-v5.5-haiku"],
});
```

> [!WARNING]
> `parameter.ts`의 `default` 항목은 IP 제한을 포함해 `cdk.json`, `cdk.context.json`, `-c`의 모든 값을 대체하고, 항목에 없는 파라미터는 스키마 기본값을 씁니다. 배포의 모든 설정을 이 항목에 넣거나, 컨텍스트 파일을 계속 쓰세요.

### 여러 환경 배포

`default` 이외의 환경은 `cdk/parameter.ts`에 정의하고 `-c envName=<이름>`(영문자로 시작하는 영문자와 숫자, 최대 10자)으로 선택합니다.

```typescript
bedrockChatParams.set("dev", {
  bedrockRegion: "us-west-2",
  allowedIpV4AddressRanges: ["10.0.0.0/8"],
  allowedIpV6AddressRanges: [],
  enableRagReplicas: false,
  enableBotStore: false,
});
```

```bash
npx cdk deploy --all -c envName=dev   # dev 환경
npx cdk deploy --all                  # default 환경
```

- 이름 있는 환경의 스택 이름 앞에는 환경 이름이 붙습니다: `dev-BedrockChatStack`, `dev-BedrockRegionResourcesStack`, `dev-FrontendWafStack`, `dev-BrChatSharedKbStack`. default 환경은 접두사 없는 이름을 씁니다. 봇 지식 기반 스택(`BrChatKbStack*`)과 게시된 API 스택(`ApiPublishmentStack*`)에는 접두사가 붙지 않습니다.
- 일부 리소스 이름에도 접두사가 붙습니다(예: `dev_ddb_export` 테이블, `dev-FrontendWebAcl` 웹 ACL). 나머지는 스택으로 분리됩니다.
- `parameter.ts`에 정의되지 않은 환경을 `-c envName`으로 지정하면 실패합니다.
- 모든 리소스에 `Project`(`bedrock-chat`), `Stage`, `ManagedBy`(`cdk`) 태그가 붙습니다. default 환경의 스테이지는 `prod`이고, 이름 있는 환경의 스테이지는 그 이름입니다. 알람 이름과 대시보드 이름에 스테이지가 들어가므로 default 환경과 `prod`라는 환경을 같은 계정·리전에 배포하지 마세요.

### scripts/deploy.py로 배포

[`scripts/deploy.py`](../scripts/deploy.py)는 CI를 통과한 브랜치에서 배포하는 운영자를 위한, 사전 점검이 있는 배포 스크립트입니다.

```sh
scripts/deploy.py --profile <profile> --region <region> [--branch v3] [--env-name <name>] \
  [--ci github|none] [--allow-unwatched] [--yes]
```

작업 트리가 깨끗하고, HEAD가 `origin/<branch>`와 같고, HEAD(와 HEAD로 병합된 풀 리퀘스트)의 모든 CI 검사가 `ci-ok`를 포함해 통과했고(이 저장소의 GitHub 워크플로가 아닌 CI를 쓰면 `--ci none`으로 건너뜁니다), 알람 토픽에 확인된 구독자가 있어야만 배포합니다(`alarmEmail`을 설정하고 메일을 승인하세요. `--allow-unwatched`로 건너뛸 수 있고, 토픽이 아직 없는 첫 배포는 자동으로 건너뜁니다). 그다음 `cdk diff`를 보여 주고, 확인을 받아 배포한 뒤, 릴리스 기록을 SSM 파라미터 `/ops/bedrock-chat/<stage>/release`에 씁니다. Python 3와 AWS CLI가 필요하고, `--ci github`이면 저장소에 로그인한 GitHub CLI(`gh`)도 필요합니다. 자세한 내용은 [관리자 가이드](./ADMINISTRATOR_ko-KR.md#배포)를 참고하세요.

### 배포 확인

[`tools/e2e`](../tools/e2e/README.md)는 임시 Cognito 사용자로 배포에 대해 엔드투엔드 검사(smoke, ux, instructions, history, eval, search-off)를 실행하고, 끝나면 그 사용자를 삭제합니다. Bedrock을 호출하고 배포에 데이터를 쓰므로 테스트해도 되는 배포에서만 실행하세요.

## 설정

### 파라미터

기본값은 `cdk/cdk.json`에서, 이 파일에 없는 키는 `parameter-models.ts`에서 옵니다.

| 파라미터 | 기본값 | 설명 |
|---|---|---|
| `bedrockRegion` | `us-east-1` | 모델, 지식 기반, 가드레일, Transcribe의 리전 |
| `webSearchRegion` | `""`(= `bedrockRegion`) | AgentCore Web Search의 리전 |
| `enableBedrockGlobalInference` | `true` | 글로벌 교차 리전 추론 프로파일 사용 |
| `enableBedrockCrossRegionInference` | `true` | 지역 단위 교차 리전 추론 프로파일 사용 |
| `globalAvailableModels` | `[]`(전체) | 사용자가 고를 수 있는 모델 ID |
| `defaultModel` | `""`(= `claude-v5.5-sonnet`, 없으면 제공되는 첫 모델) | 새 채팅에 미리 선택되는 모델 |
| `titleModel` | `""`(비어 있으면 `defaultModel` 설정값, 그다음 `claude-v5.5-haiku`, 없으면 사용자가 고를 수 있는 가장 저렴한 모델) | 대화 제목과 검색 결과 요약에 쓰는 모델 |
| `defaultChatSearchEngine` | `""`(꺼짐) | 봇 없는 채팅의 인터넷 검색 |
| `selfSignUpEnabled` | `false` | 자체 가입 허용 |
| `allowedSignUpEmailDomains` | `[]` | 가입을 허용할 이메일 도메인 |
| `autoJoinUserGroups` | `[]` | 새 사용자가 가입할 그룹 |
| `identityProviders` | `[]` | 외부 ID 공급자 |
| `userPoolDomainPrefix` | `""` | 외부 ID 공급자용 Cognito 도메인 접두사 |
| `tokenValidMinutes` | `30` | Cognito ID 토큰 유효 시간(분) |
| `allowedIpV4AddressRanges` | 전체 | 웹 앱과 Cognito에 허용할 IPv4 범위 |
| `allowedIpV6AddressRanges` | 전체 | 웹 앱과 Cognito에 허용할 IPv6 범위 |
| `publishedApiAllowedIpV4AddressRanges` | 전체 | 게시된 API에 허용할 IPv4 범위 |
| `publishedApiAllowedIpV6AddressRanges` | 전체 | 게시된 API에 허용할 IPv6 범위 |
| `allowedCountries` | `[]` | CloudFront가 허용할 ISO 3166-1 alpha-2 국가 코드 |
| `enableFrontendWaf` | `true` | IP 목록이 주소를 제한할 때 `us-east-1`에 CloudFront 웹 ACL 생성 |
| `enableFrontendIpv6` | `true` | 웹 앱을 IPv6로도 서비스 |
| `alternateDomainName` | `""` | 웹 앱의 사용자 지정 도메인 |
| `hostedZoneId` | `""` | 사용자 지정 도메인의 Route 53 호스팅 영역 |
| `logoPath` | `""` | 내비게이션 드로어 상단의 로고 |
| `enableRagReplicas` | `true` | 지식 기반 컬렉션의 대기 복제본 |
| `enableBotStore` | `true` | 봇·대화 검색을 포함한 봇 스토어 |
| `enableBotStoreReplicas` | `false` | 봇 스토어 컬렉션의 대기 복제본 |
| `botStoreLanguage` | `en` | 봇 스토어의 분석기 언어 |
| `enableLambdaSnapStart` | `true` | Python 함수의 Lambda SnapStart |
| `maxDedicatedKnowledgeBasesPerUser` | `2` | 사용자당 전용 지식 기반 봇 수, 0이면 제한 없음 |
| `usageAnalysisRetentionDays` | `90` | 사용량 분석 내보내기와 Athena 결과 보관 일수 |
| `apiThrottleRateLimit` | `500` | HTTP·WebSocket API의 초당 요청 수 |
| `apiThrottleBurstLimit` | `1000` | HTTP·WebSocket API의 버스트 |
| `alarmEmail` | `""` | 알람 토픽을 구독할 이메일 주소 |
| `dailyChatCostAlarmUsd` | `100` | 일일 채팅 비용 알람 임계값(USD), 0이면 꺼짐 |
| `devAccessIamRoleArn` | `""` | 개발용으로 봇 스토어 컬렉션 데이터 접근 권한을 줄 IAM 역할 |

### 자체 가입 끄기

자체 가입은 기본적으로 꺼져 있습니다. 관리자가 Cognito 사용자 풀에서 사용자를 만들며, 로그인 페이지에는 가입 탭이 없습니다. URL에 접근할 수 있는 누구나 계정을 만들게 하려면 `selfSignUpEnabled`를 `true`로 설정하고 IP 주소와 이메일 도메인도 제한하세요. [외부 ID 공급자](#외부-id-공급자)를 쓰면 이 값은 무시되지만, 공급자가 인증한 사람은 누구나 로그인할 수 있습니다.

### 가입 이메일 도메인 제한

특정 도메인에서만 가입을 허용하려면 `allowedSignUpEmailDomains`에 나열합니다.

```json
"allowedSignUpEmailDomains": ["example.com"]
```

### 외부 ID 공급자

`identityProviders`와 `userPoolDomainPrefix`로 [Google](./idp/SET_UP_GOOGLE_ko-KR.md)과 [사용자 지정 OIDC 공급자](./idp/SET_UP_CUSTOM_OIDC_ko-KR.md)를 연결할 수 있습니다.

> [!Important]
> 누가 로그인할 수 있는지는 공급자가 정합니다. 공급자가 인증한 모든 계정에 사용자가 생기고, `autoJoinUserGroups`의 그룹에도 가입됩니다. 공급자를 제한하거나(예: 사내 전용 Google OAuth 앱) [`allowedSignUpEmailDomains`](#가입-이메일-도메인-제한)를 설정하세요.

### 새 사용자를 그룹에 자동으로 추가

사용자 풀에는 다음 그룹이 있습니다.

- [`Admin`](./ADMINISTRATOR_ko-KR.md): 관리 기능.
- [`CreatingBotAllowed`](#봇-개인화와-봇-스토어): 봇 생성.
- [`PublishAllowed`](./PUBLISH_API_ko-KR.md): 봇을 API로 게시.

`CreatingBotAllowed`의 구성원은 비용이 드는 전용 지식 기반 봇을 만들 수 있으므로, 새 사용자는 기본적으로 어떤 그룹에도 가입되지 않습니다([제한](#전용-지식-기반-수-제한)). Cognito에서 사용자를 그룹에 추가하거나, 모든 새 사용자가 가입할 그룹을 나열하세요.

```json
"autoJoinUserGroups": ["CreatingBotAllowed"]
```

### IP 주소 제한

`allowedIpV4AddressRanges`와 `allowedIpV6AddressRanges`는 AWS WAF로 웹 앱(CloudFront)과 Cognito를 제한합니다. 두 목록이 합쳐서 모든 IPv4·IPv6 주소를 허용하면(기본값) 웹 ACL을 만들지 않습니다. 그런 ACL은 아무것도 막지 못하면서 월 요금만 들기 때문입니다. `allowedIpV6AddressRanges`가 비어 있으면 모든 IPv6 주소를 막고 CloudFront의 IPv6도 꺼지므로, IPv6 클라이언트는 IPv4로 연결합니다.

게시된 API에는 별도 목록인 `publishedApiAllowedIpV4AddressRanges`와 `publishedApiAllowedIpV6AddressRanges`가 있습니다.

### 선택 사항인 프런트엔드 WAF

CloudFront용 웹 ACL은 `us-east-1`에 만들어야 합니다. 정책상 기본 리전 밖에 리소스를 만들 수 없다면 `enableFrontendWaf`를 `false`로 설정하세요. 그러면 CloudFront가 웹 ACL 없이 배포되어 엣지에서는 IP 제한이 적용되지 않습니다. Cognito와 게시된 API의 웹 ACL(리전 단위)은 영향을 받지 않습니다.

```json
"enableFrontendWaf": false
```

### 허용 국가 설정(지역 제한)

`allowedCountries`에는 [ISO 3166-1 alpha-2 국가 코드](https://en.wikipedia.org/wiki/List_of_ISO_3166_country_codes)를 넣습니다. CloudFront가 다른 국가의 요청을 거부합니다. 예를 들어 뉴질랜드와 호주만 허용하려면 다음과 같이 설정합니다.

```json
"allowedCountries": ["NZ", "AU"]
```

### IPv6 끄기

웹 앱은 기본적으로 IPv4와 IPv6로 서비스됩니다. IPv4로만 서비스하려면 다음과 같이 설정합니다.

```json
"enableFrontendIpv6": false
```

### 사용자 지정 도메인 설정

CloudFront에 사용자 지정 도메인을 설정합니다.

```json
"alternateDomainName": "chat.example.com",
"hostedZoneId": "Z0123456789ABCDEF"
```

배포 시 `us-east-1`에 DNS 검증 방식의 ACM 인증서를 만들고, Route 53 호스팅 영역에 DNS 레코드를 만들고, CloudFront가 이 도메인을 쓰도록 설정합니다. 도메인은 같은 AWS 계정의 Route 53에서 관리해야 합니다.

### 로고

`logoPath`는 내비게이션 드로어 상단에 표시할 이미지의 `frontend/public` 기준 경로(또는 `https://` URL)입니다.

### 기본 모델 설정

모델 ID는 [`backend/app/model_registry.py`](../backend/app/model_registry.py)의 `MODELS` 키입니다.

- `globalAvailableModels`: 사용자가 채팅과 봇에서 고를 수 있는 모델. 비어 있으면(기본값) 모든 모델을 제공합니다. 어느 경우든 `bedrockRegion`에서 Bedrock이 제공하지 않는 모델은 숨기고, 지원이 종료되었거나 알 수 없는 ID는 무시합니다.
- `defaultModel`: 새 채팅을 시작할 때 미리 선택되는 모델. 비어 있으면 `claude-v5.5-sonnet`입니다. 배포가 제공하지 않는 모델(`globalAvailableModels`에 없거나 `bedrockRegion`에 없음)은 건너뛰고, 끝까지 없으면 제공되는 첫 모델을 씁니다.
- `titleModel`: 대화 제목을 짓고 인터넷 검색 결과를 요약하는 모델. 값을 지정하면 `bedrockRegion`에서 제공되는 한 `globalAvailableModels`에 없어도 그 모델을 씁니다(제목은 백엔드 호출입니다). 비어 있거나 제공되지 않으면 사용자가 고를 수 있는 모델 가운데 `defaultModel` 설정값, 그다음 `claude-v5.5-haiku`를 쓰고, 둘 다 없으면 그중 가장 저렴한 모델을 씁니다. 작고 저렴한 모델로 충분합니다.

```json
"globalAvailableModels": ["claude-v5.5-sonnet", "claude-v5.5-haiku", "amazon-nova-pro", "gpt-6.1-terra"],
"defaultModel": "claude-v5.5-sonnet",
"titleModel": "claude-v5.5-haiku"
```

계정에서 기본 모델을 쓸 수 없거나 다른 모델 구성을 제공하려면 이 값을 설정하세요.

### 교차 리전 추론과 글로벌 추론

[교차 리전 추론과 글로벌 추론](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)을 쓰면 Bedrock이 처리량을 위해 요청을 여러 리전으로 분산합니다. 글로벌 추론은 전 세계 어디로든 보내고, 교차 리전 추론은 한 지역(예: 미국) 안에서만 보냅니다. 서비스 제어 정책(SCP)이 둘 중 하나를 막을 수 있으므로 따로 설정합니다. 둘 다 기본적으로 켜져 있습니다.

```json
"enableBedrockGlobalInference": false,
"enableBedrockCrossRegionInference": false
```

글로벌 추론을 끄면 새 봇에서 Claude Haiku 파싱 모델도 쓸 수 없습니다([지식 기반 파싱](#지식-기반-파싱)).

### 봇 없는 채팅의 인터넷 검색

봇 없는 채팅에는 기본적으로 도구가 없습니다. `defaultChatSearchEngine`을 설정하면 배포 전체에 엔진 하나로 인터넷 검색 도구를 줄 수 있습니다. 값은 `duckduckgo`나 `agentcore`(API 키 불필요), 또는 `tavily`, `brave`, `firecrawl`입니다. `cdk.json`에는 이 키가 없으므로 `cdk/cdk.context.json`, `parameter.ts`, `-c defaultChatSearchEngine=tavily` 중 하나로 설정하고, `bin.sh`를 쓸 때는 실행할 때마다 `--cdk-json-override`로 넘기세요. 이 값 없이 배포하면 검색이 꺼지고 키를 담은 시크릿이 삭제됩니다.

API 키가 필요한 엔진이면 스택이 빈 시크릿을 만들고 그 이름을 출력 `DefaultChatSearchApiKeySecretName`으로 보여 줍니다. 배포 후 키를 넣으면 이후 배포에서도 유지됩니다. 셸 기록에 남지 않도록 키는 명령줄이 아니라 파일로 넘기세요.

```bash
# key.json 내용: {"api_key": "<API 키>"}
aws secretsmanager put-secret-value --secret-id <DefaultChatSearchApiKeySecretName> --secret-string file://key.json
rm key.json
```

키를 넣기 전까지는 검색이 실패하고 모델은 검색 없이 답합니다. 엔진을 바꾸면 시크릿이 새로 만들어지므로 새 엔진의 키를 다시 넣으세요. 도구 사용을 지원하지 않는 모델은 검색하지 않습니다. 봇 없는 채팅의 답변은 `agentcore`를 제외하면 본문에 출처를 표시하지 않으며, 검색 결과는 답변과 함께 보여 줍니다.

[AgentCore Web Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html)(`agentcore`)는 IAM으로 인증하고 쿼리마다 AWS 계정에 과금됩니다([AgentCore 요금](https://aws.amazon.com/bedrock/agentcore/pricing/)). Bedrock 모델보다 제공 리전이 적으므로, `bedrockRegion`에서 제공되지 않으면 `webSearchRegion`을 제공 리전으로 설정하세요(이때 검색 쿼리는 `bedrockRegion` 밖으로 나갑니다). `webSearchRegion`도 `defaultChatSearchEngine`처럼 `cdk.json`에 없습니다. 봇도 이 엔진을 고를 수 있으므로 채팅 핸들러는 항상 그 리전에서 호출할 수 있게 설정됩니다. 로캘은 지정할 수 없고, 기간 제한을 걸면 게시일이 있는 페이지만 남습니다. 이용 약관상 검색 결과를 쓴 답변에는 출처를 함께 보여 줘야 하므로, 이런 답변은 봇 설정과 관계없이 출처를 표시하고 게시된 API의 클라이언트도 `thinkingLog`의 출처를 보여 줘야 합니다.

### 알람과 API 요청 제한

CloudWatch 알람은 장애 때와 복구 때 SNS 토픽(스택 출력 `AlarmTopicArnExport`)으로 알립니다. 이름은 `bedrock-chat-<stage>-<condition>` 형식입니다(예: `bedrock-chat-prod-chat-errors`, [스테이지](#여러-환경-배포)). 다음 경우에 알람이 울립니다.

- HTTP API가 서버 오류(5xx)로 응답할 때
- 채팅 답변 생성이 실패할 때
- WebSocket 채팅 Lambda가 실패할 때(예: 시간 초과, 메모리 부족)
- WebSocket 연결 권한 부여자가 실패해 모든 채팅 연결이 거부될 때
- Lambda 동시성 한도로 채팅 요청이 제한될 때(`apiThrottleRateLimit` 때문에 생기는 API Gateway 429 응답과는 다릅니다)
- 지식 동기화 상태 머신이 실패, 시간 초과, 중단되거나 봇의 지식 동기화가 실패할 때
- 지식 동기화 결과 기록이 실패할 때. 봇이 `QUEUED`나 `RUNNING`에 머물거나, 동기화 중 삭제된 봇의 지식 기반 스택이 남았을 수 있습니다. 봇이 없는 `BrChatKbStack*` 스택을 찾아보세요.
- 삭제된 봇의 리소스를 제거하지 못했을 때([복구](./ADMINISTRATOR_ko-KR.md#봇-삭제-복구))
- 사용량 분석용 시간별 대화 내보내기가 실패할 때
- 봇 사용 횟수 업데이트가 실패할 때(답변은 저장됩니다)
- 인터넷 검색이 실패할 때. 예를 들어 검색 요금제 소진, 거부된 API 키, AgentCore Web Search가 없는 `webSearchRegion` 등입니다(답변은 검색 없이 계속됩니다).
- 하루 채팅 답변 비용이 `dailyChatCostAlarmUsd` 이상일 때(기본값 100 USD, 0이면 꺼짐). 비용은 백엔드의 모델 가격으로 계산하며 게시된 API와 AgentCore Web Search 쿼리(정가 기준)도 포함합니다.
- 게시된 API가 답변하지 못하거나 그 Lambda 함수가 실패할 때. 이 알람은 각 `ApiPublishmentStack*` 스택에 있습니다([API 게시](./PUBLISH_API_ko-KR.md#아키텍처)).

오류 알람은 기간(5분, 봇 사용 업데이트와 인터넷 검색은 1시간) 안에 실패가 한 번만 있어도 울립니다. `alarmEmail`을 설정하면 이메일 주소가 구독되며, AWS가 먼저 확인 메일을 보냅니다. 동기화가 실패했거나 멈춘 봇을 복구하는 방법은 [지식 동기화 복구](./ADMINISTRATOR_ko-KR.md#지식-동기화-복구)를 참고하세요.

CloudWatch 대시보드 `bedrock-chat-<stage>-<region>`(스택 출력 `MonitoringDashboardName…`)은 알람, 구성 요소별 일일 비용(`Ops` 네임스페이스의 `CostUSD` 지표), 채팅 핸들러, 모델별 답변, HTTP API, 지식 동기화를 보여 줍니다. Lambda 함수는 JSON 로그를 남기며, 답변 지표는 [답변 지표](./ADMINISTRATOR_ko-KR.md#답변-지표)에 설명되어 있습니다.

HTTP·WebSocket API의 요청은 초당 `apiThrottleRateLimit`건(기본값 500), 버스트 `apiThrottleBurstLimit`건(기본값 1000)으로 제한됩니다. 규모가 큰 배포라면 값을 올리세요. 게시된 API는 별도 사용량 계획을 쓰며, 게시자가 다른 값을 정하지 않으면 초당 10건, 버스트 20건입니다.

`alarmEmail`을 둘 위치는 파라미터를 어디서 가져오는지에 따라 다릅니다.

- `cdk.json`과 컨텍스트: `cdk/cdk.context.json`에 둡니다. 예: `{"alarmEmail": "ops@example.com"}`.
- `parameter.ts`: 환경 항목에 둡니다.
- `bin.sh`: 실행할 때마다 `--cdk-json-override`로 넘기거나 포크에 커밋합니다.

`-c`나 `--cdk-json-override`로만 넘긴 값은 그 배포에만 적용되며, 값 없이 다시 배포하면 이메일 구독이 제거됩니다.

### 전용 지식 기반 수 제한

전용 지식 기반을 쓰는 봇마다 OpenSearch Serverless 컬렉션이 있어 봇이 있는 동안 비용이 발생합니다. `maxDedicatedKnowledgeBasesPerUser`(기본값 2)는 사용자 한 명이 소유할 수 있는 이런 봇의 수를 제한합니다. 0이면 제한이 없고, 관리자는 제한을 받지 않습니다. 공유 지식 기반이나 기존 지식 기반을 쓰는 봇은 세지 않습니다.

```json
"maxDedicatedKnowledgeBasesPerUser": 2
```

### RAG 복제본 설정

`enableRagReplicas`(기본값 `true`)는 지식 기반의 OpenSearch Serverless 컬렉션에 대기 복제본을 켭니다. `true`는 비용이 더 들지만 프로덕션에 맞게 가용성을 높이고, `false`는 개발·테스트용으로 비용을 줄입니다. 개별 봇이 아니라 배포 전체에 적용됩니다. OpenSearch Serverless는 워크로드에 따라 용량 단위(OCU)를 조정합니다. [OpenSearch Serverless 요금](https://aws.amazon.com/opensearch-service/pricing/)을 참고하세요.

### 봇 스토어 설정

봇 스토어에서는 공유된 봇을 찾고 대화를 검색할 수 있습니다.

```json
"enableBotStore": true,
"enableBotStoreReplicas": false,
"botStoreLanguage": "en"
```

- `enableBotStore`(기본값 `true`, `cdk.json`에 없으므로 `cdk/cdk.context.json`, `parameter.ts`, `-c` 중 하나로 설정): 봇 스토어는 OpenSearch Serverless 컬렉션 하나와 OpenSearch Ingestion 파이프라인 두 개를 계속 실행하므로 사용하지 않아도 비용이 듭니다. `false`이면 이 리소스를 만들지 않고, Discover 페이지에 봇 검색이 없으며, 기록 페이지는 대화 검색 대신 제목 필터를 씁니다. 봇은 링크로 계속 공유할 수 있습니다. 다시 켜면 DynamoDB에서 색인을 다시 만듭니다.
- `botStoreLanguage`(기본값 `en`): 봇을 색인하고 검색할 언어. `en`, `de`, `fr`, `es`, `ja`, `ko`, `zhhans`, `zhhant`, `it`, `nb`, `th`, `id`, `ms` 중 하나입니다.
- `enableBotStoreReplicas`(기본값 `false`): 봇 스토어 컬렉션의 대기 복제본. 컬렉션을 만든 뒤에는 바꿀 수 없습니다.

### 사용 분석 보존 기간

[사용량 분석](./ADMINISTRATOR_ko-KR.md#사용량-분석-데이터)에 쓰는 DynamoDB 내보내기와 Athena 쿼리 결과는 `usageAnalysisRetentionDays`(기본값 90일)가 지나면 삭제됩니다. 내보내기에는 삭제된 대화를 포함한 대화 본문이 들어 있습니다.

```json
"usageAnalysisRetentionDays": 90
```

### Lambda SnapStart

[Lambda SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html)는 콜드 스타트를 줄여 줍니다. Python 함수에서는 [캐시 크기에 따라 과금](https://aws.amazon.com/lambda/pricing/#SnapStart_Pricing)되고 [모든 리전에서 제공되지는 않습니다](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html#snapstart-supported-regions). `cdk.json`에서는 기본적으로 켜져 있습니다(`bin.sh`는 `--enable-lambda-snapstart`를 넘기지 않으면 끕니다). 끄려면 다음과 같이 설정합니다.

```json
"enableLambdaSnapStart": false
```

## 기존 배포 업그레이드

같은 파라미터로 `npx cdk deploy --all`(또는 `bin.sh`, `scripts/deploy.py`)을 실행하면 배포가 그대로 업데이트됩니다. 먼저 관리자 가이드의 [업그레이드](./ADMINISTRATOR_ko-KR.md#업그레이드)와 [CHANGELOG.md](../CHANGELOG.md)를 읽으세요. upstream이나 이 포크의 이전 버전에서 업그레이드한다면 다음을 확인하세요.

- **`cdk.context.json`의 값**: `cdk.json`에 정의된 키(예: `defaultModel`, `titleModel`, `logoPath`, `maxDedicatedKnowledgeBasesPerUser`, `usageAnalysisRetentionDays`, `apiThrottleRateLimit`, `apiThrottleBurstLimit`)는 `cdk.json`이 `cdk.context.json`보다 우선하므로, 이 키의 값을 `cdk.context.json`에 두면 무시됩니다. `cdk.json`에 없는 키(`bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd`와 [파라미터 정의](#파라미터-정의)에 나열한 나머지)는 `cdk.context.json`이나 `-c`로 설정하지 않으면 스키마 기본값을 씁니다.
- **이름 있는 환경의 공유 지식 기반**: `default` 이외의 환경은 `bedrockRegion`에 자기만의 공유 지식 기반 스택 `<envPrefix>-BrChatSharedKbStack`을 가집니다. `BrChatSharedKbStack`을 쓰던 이름 있는 환경의 봇은 다시 동기화할 때까지 그 지식 기반 ID를 유지합니다. 옮기려면 해당 봇에 `SyncStatus='QUEUED'`를 설정하고 상태 머신을 시작하세요([지식 기반의 멀티 테넌트 사용](#지식-기반의-멀티-테넌트-사용) 참고). 예전 `BrChatSharedKbStack`은 같은 계정·Bedrock 리전에 `default` 환경이 배포되어 있지 않고, 어느 환경의 봇(봇 테이블 출력 `BotTableNameV3`)도 이 스택의 `KnowledgeBaseId*` 출력과 같은 `BedrockKnowledgeBase.knowledge_base_id`를 갖지 않을 때만 삭제하세요.
- **모든 주소를 허용하는 목록의 프런트엔드 WAF**: 모든 주소를 허용하는 IP 목록은 프런트엔드와 Cognito 웹 ACL을 만들지 않습니다. 이전 배포에서 `us-east-1`에 남은 `FrontendWafStack`은 `cdk deploy --all`이 제거하지 않으므로 배포 후 CloudFormation에서 삭제하세요.
- **게시된 API**는 게시할 때의 코드와 설정을 유지합니다. 업그레이드 후 다시 게시하세요.

## 리소스 제거

1. 애플리케이션이 실행 중에 만든 리소스를 먼저 삭제합니다. 이 리소스는 계속 과금되고 `cdk destroy`가 알지 못합니다. 앱에서 지식 기반을 쓰는 봇과 게시된 API를 모두 삭제하거나, [CloudFormation](https://console.aws.amazon.com/cloudformation/home)에서 그 스택(`bedrockRegion`의 `BrChatKbStack*`, 배포 리전의 `ApiPublishmentStack*`)을 삭제하세요. `bedrockRegion`의 `BrChatSharedKbStack`(이름 있는 환경은 `<envPrefix>-BrChatSharedKbStack`)도 삭제하세요. 봇을 삭제해도 이 스택은 남습니다. 이전 버전에서 업그레이드한 이름 있는 환경은 `BrChatSharedKbStack`도 쓰고 있을 수 있습니다. [기존 배포 업그레이드](#기존-배포-업그레이드)를 참고하세요.
2. `cdk`에서 `npx cdk destroy --all`을 실행합니다(이름 있는 환경은 `-c envName=<이름>` 추가). CDK 없이 지우려면 `BedrockChatStack`, `BedrockRegionResourcesStack`, 그리고 있다면 `us-east-1`의 `FrontendWafStack`을 삭제합니다(이름 있는 환경은 앞에 `<envPrefix>-`가 붙습니다).
3. 사용자 데이터를 잃지 않도록 대화·봇 테이블, Cognito 사용자 풀, 문서 버킷, 대용량 메시지 버킷은 남겨 둡니다. 이것까지 지우려면 테이블과 사용자 풀의 삭제 보호를 끄고, 버킷을 비운 뒤, 콘솔이나 AWS CLI로 삭제하세요.

사용자 한 명의 데이터만 지우려면 [사용자 데이터 삭제](./ADMINISTRATOR_ko-KR.md#사용자-데이터-삭제)를 참고하세요.

## 추가 문서

- [ADMINISTRATOR_ko-KR.md](./ADMINISTRATOR_ko-KR.md): 관리 기능, 사용량 분석, 배포, 업그레이드, 복구 절차, 사용자 데이터 삭제.
- [AGENT_ko-KR.md](./AGENT_ko-KR.md): 에이전트, 도구, 도구 직접 만들기.
- [PUBLISH_API_ko-KR.md](./PUBLISH_API_ko-KR.md): 봇을 API로 게시하기.
- [LOCAL_DEVELOPMENT_ko-KR.md](./LOCAL_DEVELOPMENT_ko-KR.md): 백엔드·프런트엔드 로컬 실행, 테스트, 훅.
- [tools/e2e/README.md](../tools/e2e/README.md)(영어): 배포에 대한 엔드투엔드 검사.
- [CHANGELOG.md](../CHANGELOG.md)(영어): 이 포크의 월별 변경 사항.
- [docs/decisions.md](./decisions.md)(영어): 측정 결과와 운영자 결정, 그 이유.
- 이전 주요 버전에서 오는 [마이그레이션 가이드](./migration/V2_TO_V3_ko-KR.md).
- upstream [워크숍](https://catalog.us-east-1.prod.workshops.aws/workshops/4bf8d30b-f7c9-440a-a853-9394a41909d2/en-US)은 upstream 프로젝트를 설명합니다.

### 로컬 개발

[LOCAL_DEVELOPMENT_ko-KR.md](./LOCAL_DEVELOPMENT_ko-KR.md)를 참고하세요.

### 기여

버그 수정, 번역, 기능 추가, [에이전트 도구](./AGENT_ko-KR.md#도구-직접-개발하기) 기여를 환영합니다. 기능 추가나 큰 변경은 풀 리퀘스트 전에 이슈를 열어 방향을 논의해 주세요. 먼저 [로컬 개발](./LOCAL_DEVELOPMENT_ko-KR.md)과 [CONTRIBUTING](../CONTRIBUTING.md)을 읽어 주세요.

## 크레딧

Bedrock Chat은 [aws-samples/bedrock-chat](https://github.com/aws-samples/bedrock-chat)의 메인테이너와 기여자가 만들었습니다.

- 메인테이너: [Takehiro Suzuki](https://github.com/statefb), [Yusuke Wada](https://github.com/wadabee), [Yukinobu Mine](https://github.com/Yukinobu-Mine)
- 주요 기여자: [fsatsuki](https://github.com/fsatsuki), [k70suK3-k06a7ash1](https://github.com/k70suK3-k06a7ash1)

[![bedrock chat contributors](https://contrib.rocks/image?repo=aws-samples/bedrock-chat&max=1000)](https://github.com/aws-samples/bedrock-chat/graphs/contributors)

## 라이선스

이 라이브러리는 MIT-0 라이선스를 따릅니다. [LICENSE 파일](../LICENSE)을 참고하세요.
