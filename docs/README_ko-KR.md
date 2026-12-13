> [!NOTE]
> 이 번역은 upstream aws-samples 프로젝트를 기준으로 이 포크에 맞게 고친 것입니다. 최신 내용은 [영어 README](../README.md)를 기준으로 합니다. 업그레이드 시 주의 사항은 [업그레이드](./ADMINISTRATOR_ko-KR.md#업그레이드), 사용자 데이터 삭제 방법은 [사용자 데이터 삭제](./ADMINISTRATOR_ko-KR.md#사용자-데이터-삭제)에 정리되어 있습니다.

<h1 align="center">Bedrock Chat (BrChat)</h1>

<p align="center">
  <img src="https://img.shields.io/github/v/release/aws-samples/bedrock-chat?style=flat-square" />
  <img src="https://img.shields.io/github/license/aws-samples/bedrock-chat?style=flat-square" />
  <img src="https://img.shields.io/github/actions/workflow/status/aws-samples/bedrock-chat/cdk.yml?style=flat-square" />
  <a href="https://github.com/aws-samples/bedrock-chat/issues?q=is%3Aissue%20state%3Aopen%20label%3Aroadmap">
    <img src="https://img.shields.io/badge/roadmap-view-blue?style=flat-square" />
  </a>
</p>

[English](../README.md) | [日本語](./README_ja-JP.md) | [한국어](./README_ko-KR.md) | [中文](./README_zh-CN.md) | [Français](./README_fr-FR.md) | [Deutsch](./README_de-DE.md) | [Español](./README_es-ES.md) | [Italian](./README_it-IT.md) | [Norsk](./README_nb-NO.md) | [ไทย](./README_th-TH.md) | [Bahasa Melayu](./README_ms-MY.md) | [Tiếng Việt](./README_vi-VN.md) | [Polski](./README_pl-PL.md) | [Português Brasil](./README_pt-BR.md)

### upstream과 달라진 점

이 포크는 [aws-samples/bedrock-chat](https://github.com/aws-samples/bedrock-chat)과 다음 점이 다릅니다.

- Bedrock의 최신 Claude·OpenAI 모델을 제공합니다. 지원이 종료된 모델로 나눈 대화는 계속 읽을 수 있지만 그 모델을 선택할 수는 없습니다([모델](#cdk를-사용한-배포)).
- 채팅 첨부 파일과 지식 파일에서 PowerPoint 파싱과 오디오·비디오 음성 변환을 지원합니다([프레젠테이션과 녹음](#프레젠테이션과-녹음)).
- 지식 기반 파싱 모델로 Claude Haiku 4.5를 사용합니다([파싱](#지식-기반-파싱)).
- 자체 회원가입이 기본적으로 꺼져 있고, 스택을 삭제해도 사용자 데이터(테이블, 사용자 풀, 버킷)는 남습니다([리소스 제거](#리소스-제거)).
- 기존 지식 기반, S3 소스와 Bedrock 에이전트는 관리자만 봇에 연결할 수 있습니다.
- 새 사용자는 어떤 그룹에도 가입되지 않습니다(`autoJoinUserGroups` 기본값 `[]`)([그룹](#새-사용자를-그룹에-자동으로-추가)).
- 사용자마다 전용 지식 기반을 쓰는 봇 수를 `maxDedicatedKnowledgeBasesPerUser`로 제한합니다([제한](#전용-지식-기반-수-제한)).
- 일일 채팅 비용 알람을 포함한 CloudWatch 알람과 API 요청 제한을 둡니다([알람](#알람과-api-요청-제한)).
- WebSocket 연결은 `$connect` 단계에서 유효한 ID 토큰이 있어야 합니다([알람과 요청 제한](#알람과-api-요청-제한)).
- HTTP API는 앱 출처와 `http://localhost:5173`에서 오는 요청만 CORS로 허용합니다([로컬 개발](./LOCAL_DEVELOPMENT_ko-KR.md#프론트엔드-개발)).
- 게시된 API는 기본적으로 초당 10건, 버스트 20건까지 요청을 허용하며, 답변에 실패하면 알람이 울립니다([API 게시](./PUBLISH_API_ko-KR.md#아키텍처)).
- 사용 분석 내보내기는 `usageAnalysisRetentionDays`(기본값 90일)가 지나면 삭제됩니다([보존 기간](#사용-분석-보존-기간)).
- 사용자의 대화와 봇을 삭제하는 스크립트를 제공합니다([사용자 데이터 삭제](./ADMINISTRATOR_ko-KR.md#사용자-데이터-삭제)).
- 대화를 저장할 때 동시에 들어온 업데이트를 덮어쓰지 않고 병합합니다.

[Amazon Bedrock](https://aws.amazon.com/bedrock/)을 기반으로 한 다국어 생성형 AI 플랫폼입니다.
채팅, 지식 기반 커스텀 봇(RAG), 봇 스토어를 통한 봇 공유, 에이전트를 사용한 작업 자동화를 지원합니다.

![](./imgs/demo.gif)

> [!Warning]
>
> **V3가 출시되었습니다. 업데이트하려면 [마이그레이션 가이드](./migration/V2_TO_V3_ko-KR.md)를 주의 깊게 검토하세요.** 주의하지 않으면 **V2의 봇들이 사용할 수 없게 됩니다.**

### 봇 개인화 / 봇 스토어

자신만의 지시사항과 지식([RAG](https://aws.amazon.com/what-is/retrieval-augmented-generation/))을 추가할 수 있습니다. 봇은 봇 스토어 마켓플레이스를 통해 애플리케이션 사용자들과 공유할 수 있습니다. 커스터마이즈된 봇은 독립 실행형 API로도 게시할 수 있습니다 ([자세히 보기](./PUBLISH_API_ko-KR.md)).

<details>
<summary>스크린샷</summary>

![](./imgs/customized_bot_creation.png)
![](./imgs/fine_grained_permission.png)
![](./imgs/bot_store.png)
![](./imgs/bot_api_publish_screenshot3.png)

기존 [Amazon Bedrock의 KnowledgeBase](https://aws.amazon.com/bedrock/knowledge-bases/)도 가져올 수 있습니다.

![](./imgs/import_existing_kb.png)

</details>

> [!Important]
> 거버넌스 상의 이유로 허가된 사용자만 커스텀 봇을 생성할 수 있습니다. 커스텀 봇 생성을 허용하려면 사용자가 `CreatingBotAllowed` 그룹의 멤버여야 합니다. 이는 관리 콘솔 > Amazon Cognito User pools 또는 aws cli를 통해 설정할 수 있습니다. 사용자 풀 ID는 CloudFormation > BedrockChatStack > Outputs > `AuthUserPoolIdxxxx`에서 확인할 수 있습니다.

### 지식 기반의 멀티 테넌트 사용

Amazon Bedrock Knowledge Bases에서는 AWS 계정 하나에 만들 수 있는 지식 기반 수가 기본적으로 100개로 제한됩니다. 이 제한을 피하려면 '멀티 테넌트' 모드를 사용할 수 있습니다. 공통 설정을 가진 지식 기반 하나를 여러 봇이 함께 쓰고, 각 봇이 업로드한 파일에는 봇 ID를 메타데이터로 붙여 봇별로 필터링합니다.

새로 만든 봇은 기본적으로 멀티 테넌트 모드를 사용합니다. 기존 봇을 멀티 테넌트 모드로 옮기려면 봇의 지식 설정을 "공유 지식 기반에 테넌트 만들기"로 바꾸세요.

여러 봇을 한꺼번에 멀티 테넌트 모드로 옮기려면 다음과 같은 명령을 실행하세요.

```bash
aws dynamodb execute-statement --statement "UPDATE \"$BotTableNameV3\" SET BedrockKnowledgeBase.type='shared' SET SyncStatus='QUEUED' WHERE PK='$UserID' AND SK='BOT#$BotID'"
# 대상 봇마다 실행

aws stepfunctions start-execution --state-machine-arn $EmbeddingStateMachineArn
```

### 관리 기능

API 관리, 필수 봇 표시, 봇 사용량 분석 [자세히 보기](./ADMINISTRATOR_ko-KR.md)

<details>
<summary>스크린샷</summary>

![](./imgs/admin_bot_menue.png)
![](./imgs/bot_store.png)
![](./imgs/admn_api_management.png)
![](./imgs/admin_bot_analytics.png)

</details>

### 에이전트

[에이전트 기능](./AGENT_ko-KR.md)을 사용하면 챗봇이 더 복잡한 작업을 자동으로 처리할 수 있습니다. 예를 들어, 사용자의 질문에 답하기 위해 에이전트는 외부 도구에서 필요한 정보를 검색하거나 작업을 여러 단계로 나누어 처리할 수 있습니다.

<details>
<summary>스크린샷</summary>

![](./imgs/agent1.png)
![](./imgs/agent2.png)

</details>

### 프레젠테이션과 녹음

채팅 첨부 파일과 봇의 지식 파일로 Bedrock이 직접 읽지 못하는 PowerPoint 프레젠테이션(`.pptx`)과 녹음 파일(`.mp3`, `.mp4`, `.wav`, `.flac`, `.ogg`, `.amr`, `.webm`, `.m4a`)도 쓸 수 있습니다. 이 파일들은 업로드 후 텍스트로 변환됩니다.

- 프레젠테이션은 슬라이드 텍스트, 표, 발표자 노트를 추출합니다(최대 100 MB).
- 녹음 파일은 Amazon Transcribe로 텍스트로 변환합니다(최대 500 MB). 음성 언어는 한국어, 영어, 일본어, 중국어 중에서 식별하고 화자를 구분해 표시합니다.

지식 파일은 `<filename>.txt`로 등록되고, 채팅 첨부 파일은 텍스트로 전송됩니다. 음성 변환은 Bedrock 리전에서 실행되며 오디오 길이(분)에 따라 요금이 부과됩니다. [Amazon Transcribe 요금](https://aws.amazon.com/transcribe/pricing/)을 참고하세요.

### 크기 제한

메시지 하나의 첨부 파일은 변환된 프레젠테이션과 녹음 파일의 텍스트를 포함해 모두 3 MB까지입니다. 따라서 긴 녹음 파일은 변환 텍스트가 이 한도를 넘을 수 있으니 봇의 지식에 추가하세요. 대화 하나는 5 MiB까지 커질 수 있습니다. 한도를 넘으면 첨부 파일을 빼거나 새 대화를 시작하세요.

### 지식 기반 파싱

봇의 지식 설정에서는 PDF 파일과 이미지 안의 그림, 차트, 표까지 읽는 고급 파싱 모델을 고를 수 있습니다. Claude Haiku 5.5(권장: 가격이 Haiku 4.5의 10분의 1)와 Claude Haiku 4.5는 글로벌 교차 리전 추론 프로파일로 호출되므로 문서가 다른 리전에서 처리될 수 있습니다. 정책이 글로벌 추론을 막는 경우처럼 `enableBedrockGlobalInference`가 false이면 새 봇에서는 이 파싱 모델들을 쓸 수 없습니다(이전에 이 모델로 저장한 봇은 편집할 수 있지만 동기화는 실패합니다). 이때는 기본 파서를 사용하세요. Claude 3 Haiku는 레거시 옵션으로 남아 있으며 일부 리전에서는 사용할 수 없습니다. Bedrock이 더 이상 제공하지 않는 Claude 3 Sonnet이나 3.5 Sonnet으로 저장한 봇은 기본 파서를 사용합니다.

> [!NOTE]
> OpenSearch Serverless는 새로 인덱싱한 문서를 수집 후 1분쯤 지나야 검색 결과로 돌려줍니다. 그래서 동기화는 수집이 끝나고 1분 뒤에 성공으로 표시됩니다.

## 🎓워크숍

자세한 워크숍은 [여기](https://catalog.us-east-1.prod.workshops.aws/workshops/4bf8d30b-f7c9-440a-a853-9394a41909d2/en-US)에서 볼 수 있습니다.

<details>
<summary>스크린샷</summary>

![](./imgs/workshop.png)

</details>

## 🚀 간편한 배포

- Bedrock 리전(`--bedrock-region`, 기본값 us-east-1)의 [Amazon Bedrock 콘솔](https://console.aws.amazon.com/bedrock/home) > `Model catalog`에서 제공할 모델을 하나씩 플레이그라운드로 한 번 호출하세요. AWS Marketplace로 판매되는 모델(Claude, GPT)은 첫 호출 때 계정에서 활성화되는데, 이때 필요한 AWS Marketplace 권한이 애플리케이션 역할에는 없습니다. Claude Opus 4.7보다 이전 Anthropic 모델은 처음 한 번 사용 사례 양식도 제출해야 합니다. 자세한 내용은 [Access Amazon Bedrock foundation models](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html)를 참고하세요.

### 지원되는 리전

봇과 지식 베이스를 사용하려면(OpenSearch Serverless가 기본 선택임) Bedrock Chat을 [OpenSearch Serverless와 Ingestion API를 사용할 수 있는 리전](https://docs.aws.amazon.com/general/latest/gr/opensearch-service.html)에 배포해야 합니다. 지원되는 리전은 다음과 같습니다: us-east-1, us-east-2, us-west-1, us-west-2, ap-south-1, ap-northeast-1, ap-northeast-2, ap-southeast-1, ap-southeast-2, ca-central-1, eu-central-1, eu-west-1, eu-west-2, eu-south-2, eu-north-1, sa-east-1

**bedrock-region** 파라미터의 경우 [Bedrock이 사용 가능한 리전](https://docs.aws.amazon.com/general/latest/gr/bedrock.html)을 선택해야 합니다.

- 배포하고자 하는 리전에서 [CloudShell](https://console.aws.amazon.com/cloudshell/home)을 엽니다
- 다음 명령어로 배포를 실행합니다. 배포할 버전을 지정하거나 보안 정책을 적용해야 하는 경우 [선택적 파라미터](#선택적-파라미터)에서 적절한 파라미터를 지정하세요.

```sh
git clone https://github.com/aws-samples/bedrock-chat.git
cd bedrock-chat
chmod +x bin.sh
./bin.sh
```

> [!IMPORTANT]
> `bin.sh`는 `--repo-url`의 저장소를 배포하며 기본값은 upstream aws-samples/bedrock-chat입니다. 이 포크를 배포하려면 `./bin.sh --repo-url https://github.com/bits-bytes-nn/bedrock-chat.git`처럼 URL을 지정하세요. 배포가 끝나면 `bin.sh`는 관리자 권한을 가진 CodeBuild 프로젝트가 들어 있는 `CodeBuildForDeploy` 스택을 삭제합니다.

- 새 배포인지, 이미 v3를 쓰는 배포인지 묻습니다. 이 경우 `y`를 입력하세요. v2 이하에서 올라오는 경우 먼저 [마이그레이션 가이드](./migration/V2_TO_V3_ko-KR.md)를 읽으세요.

### 선택적 파라미터

배포 시 보안 강화와 사용자 지정을 위해 다음 파라미터들을 지정할 수 있습니다:

- **--enable-self-register**: URL에 접근할 수 있는 누구나 가입할 수 있게 합니다 (기본값: 비활성화, 관리자가 Cognito에서 사용자를 생성). 켜는 경우 `--allowed-signup-email-domains`와 IP 제한을 함께 설정하세요.
- **--enable-lambda-snapstart**: [Lambda SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html) 활성화 (기본값: 비활성화). 이 플래그가 설정되면 Lambda 함수의 콜드 스타트 시간이 개선되어 더 나은 사용자 경험을 위한 빠른 응답 시간을 제공합니다.
- **--ipv4-ranges**: 허용된 IPv4 범위의 쉼표로 구분된 목록. (기본값: 모든 ipv4 주소 허용)
- **--ipv6-ranges**: 허용된 IPv6 범위의 쉼표로 구분된 목록. (기본값: 모든 ipv6 주소 허용)
- **--disable-ipv6**: 프론트엔드를 IPv4로만 제공합니다. (기본값: IPv6 사용)
- **--allowed-signup-email-domains**: 가입이 허용된 이메일 도메인의 쉼표로 구분된 목록. (기본값: 도메인 제한 없음)
- **--bedrock-region**: bedrock이 사용 가능한 리전 정의. (기본값: us-east-1)
- **--repo-url**: 포크되었거나 사용자 지정 소스 컨트롤의 경우, 배포할 Bedrock Chat의 사용자 지정 리포지토리. (기본값: https://github.com/aws-samples/bedrock-chat.git)
- **--version**: `--repo-url`에서 배포할 브랜치나 태그. (기본값: `v3`)
- **--cdk-json-override**: CDK 컨텍스트 값을 배포 중에 재정의하기 위해 override JSON 블록을 사용할 수 있습니다. 이를 통해 cdk.json 파일을 직접 수정하지 않고도 구성을 수정할 수 있습니다.

> [!IMPORTANT]
> IPv4와 IPv6 목록은 따로 적용됩니다. `--ipv4-ranges`(또는 `allowedIpV4AddressRanges`)만 제한하면 모든 IPv6 주소가 계속 허용되므로 `--ipv6-ranges`나 `--disable-ipv6`도 함께 지정하세요. `allowedIpV6AddressRanges`를 빈 목록으로 두면 CloudFront의 IPv6도 꺼지므로 IPv6 클라이언트는 IPv4로 접속합니다. 이 목록은 프론트엔드와 Cognito에만 적용됩니다. 게시된 API에는 `publishedApiAllowedIpV4AddressRanges`, `publishedApiAllowedIpV6AddressRanges`가 적용되며 `--cdk-json-override`로 설정할 수 있습니다.

사용 예시:

```bash
./bin.sh --cdk-json-override '{
  "context": {
    "selfSignUpEnabled": false,
    "enableLambdaSnapStart": true,
    "allowedIpV4AddressRanges": ["192.168.1.0/24"],
    "allowedIpV6AddressRanges": [],
    "allowedCountries": ["US", "CA"],
    "allowedSignUpEmailDomains": ["example.com"],
    "globalAvailableModels": [
      "claude-v5.5-sonnet",
      "claude-v5.5-haiku",
      "amazon-nova-pro",
      "amazon-nova-lite",
      "gpt-6.1-terra"
    ]
  }
}'
```

override JSON은 cdk.json과 동일한 구조를 따라야 합니다. 다음을 포함한 모든 컨텍스트 값을 재정의할 수 있습니다:

- `selfSignUpEnabled`
- `enableLambdaSnapStart`
- `allowedIpV4AddressRanges`
- `allowedIpV6AddressRanges`
- `allowedCountries`
- `allowedSignUpEmailDomains`
- `bedrockRegion`
- `enableRagReplicas`
- `enableBedrockCrossRegionInference`
- `globalAvailableModels`: 활성화할 모델 ID 목록을 허용합니다. 기본값은 빈 목록으로, 모든 모델을 활성화합니다. 어느 경우든 `bedrockRegion`에서 추론 프로파일이나 온디맨드로 호출할 수 없는 모델은 표시되지 않습니다.
- `logoPath`: 내비게이션 드로어 상단에 표시되는 프론트엔드 `public/` 디렉토리 내의 로고 자산에 대한 상대 경로.
- 그리고 cdk.json에 정의된 기타 컨텍스트 값들

> [!Note]
> override 값은 AWS 코드 빌드에서 배포 시 기존 cdk.json 구성과 병합됩니다. override에 지정된 값이 cdk.json의 값보다 우선합니다.

#### 파라미터를 포함한 명령어 예시:

```sh
./bin.sh --ipv4-ranges "192.0.2.0/25,192.0.2.128/25" --ipv6-ranges "2001:db8:1:2::/64,2001:db8:1:3::/64" --bedrock-region "us-west-2"
```

- 약 35분 후에 브라우저에서 접속할 수 있는 다음과 같은 출력이 표시됩니다

```
Frontend URL: https://xxxxxxxxx.cloudfront.net
```

![](./imgs/signin.png)

위와 같은 로그인 화면이 표시됩니다. 자체 가입이 꺼져 있으므로 첫 사용자를 만들고 관리자로 지정하세요. 사용자 풀 ID는 배포 리전의 `BedrockChatStack` 출력 중 `AuthUserPoolId...` 값이며, 임시 비밀번호는 Cognito가 이메일로 보냅니다.

```sh
aws cognito-idp admin-create-user --user-pool-id <user-pool-id> --username user@example.com \
  --desired-delivery-mediums EMAIL --user-attributes Name=email,Value=user@example.com Name=email_verified,Value=true
aws cognito-idp admin-add-user-to-group --user-pool-id <user-pool-id> --username user@example.com --group-name Admin
```

> [!Important]
> 자체 가입은 기본적으로 꺼져 있습니다. `--enable-self-register`로 켜면 URL을 아는 누구나 가입할 수 있으므로 IP 주소 제한(`--ipv4-ranges`, `--ipv6-ranges`)과 이메일 도메인 제한(`--allowed-signup-email-domains`)을 함께 설정하세요.

> [!TIP]
> `bin.sh`가 보고한 빌드 상태가 `SUCCEEDED`가 아니거나 `Frontend URL`이 출력되지 않으면, `bin.sh`가 출력한 로그 그룹과 로그 스트림에서 실패한 명령을 찾으세요. 원인을 해결한 뒤 같은 파라미터로 `bin.sh`를 다시 실행합니다. `--version`은 `--repo-url` 저장소에서 배포할 브랜치나 태그를 지정합니다(기본값 `v3`).

## 아키텍처

AWS 관리형 서비스를 기반으로 구축된 아키텍처로, 인프라 관리가 필요하지 않습니다. Amazon Bedrock을 활용하여 AWS 외부 API와의 통신이 불필요합니다. 이를 통해 확장 가능하고 안정적이며 안전한 애플리케이션을 배포할 수 있습니다.

- [Amazon DynamoDB](https://aws.amazon.com/dynamodb/): 대화 기록 저장을 위한 NoSQL 데이터베이스
- [Amazon API Gateway](https://aws.amazon.com/api-gateway/) + [AWS Lambda](https://aws.amazon.com/lambda/): 백엔드 API 엔드포인트 ([AWS Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter), [FastAPI](https://fastapi.tiangolo.com/))
- [Amazon CloudFront](https://aws.amazon.com/cloudfront/) + [S3](https://aws.amazon.com/s3/): 프론트엔드 애플리케이션 전송 ([React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/))
- [AWS WAF](https://aws.amazon.com/waf/): IP 주소 제한
- [Amazon Cognito](https://aws.amazon.com/cognito/): 사용자 인증
- [Amazon Bedrock](https://aws.amazon.com/bedrock/): API를 통해 기반 모델을 활용할 수 있는 관리형 서비스
- [Amazon Bedrock Knowledge Bases](https://aws.amazon.com/bedrock/knowledge-bases/): 검색 증강 생성(Retrieval-Augmented Generation, [RAG](https://aws.amazon.com/what-is/retrieval-augmented-generation/))을 위한 관리형 인터페이스를 제공하며, 문서 임베딩 및 구문 분석 서비스 제공
- [AWS Lambda](https://aws.amazon.com/lambda/)와 [DynamoDB Streams](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html): 봇 삭제 이벤트를 받아 봇의 리소스와 CloudFormation 스택 삭제
- [AWS Step Functions](https://aws.amazon.com/step-functions/): Bedrock Knowledge Bases에 외부 지식을 임베딩하기 위한 수집 파이프라인 오케스트레이션
- [Amazon OpenSearch Serverless](https://aws.amazon.com/opensearch-service/features/serverless/): Bedrock Knowledge Bases의 백엔드 데이터베이스로 작동하며, 전체 텍스트 검색과 벡터 검색 기능을 제공하여 관련 정보를 정확하게 검색 가능
- [Amazon Athena](https://aws.amazon.com/athena/): S3 버킷을 분석하기 위한 쿼리 서비스

![](./imgs/arch.png)

## CDK를 사용한 배포

Super-easy Deployment는 내부적으로 CDK를 사용하여 배포를 수행하기 위해 [AWS CodeBuild](https://aws.amazon.com/codebuild/)를 사용합니다. 이 섹션에서는 CDK를 직접 사용하여 배포하는 절차를 설명합니다.

- UNIX, Docker와 Node.js 22 런타임 환경이 필요합니다.

> [!Important]
> 배포 중 로컬 환경에 저장 공간이 부족한 경우 CDK 부트스트래핑에서 오류가 발생할 수 있습니다. 배포 전에 인스턴스의 볼륨 크기를 확장하는 것을 권장합니다.

- 이 저장소를 복제합니다. 아래 URL은 upstream 프로젝트이므로, 이 포크를 배포하려면 포크의 URL을 사용하세요.

```
git clone https://github.com/aws-samples/bedrock-chat
```

- npm 패키지를 설치합니다

```
cd bedrock-chat
cd cdk
npm ci
```

- 필요한 경우 [cdk.json](../cdk/cdk.json)의 다음 항목을 수정합니다.

  - `bedrockRegion`: Bedrock이 사용 가능한 리전. **참고: Bedrock은 현재 모든 리전을 지원하지 않습니다.**
  - `allowedIpV4AddressRanges`, `allowedIpV6AddressRanges`: 허용된 IP 주소 범위. 두 목록이 모든 IPv4와 IPv6 주소를 허용하면(기본값) 프런트엔드와 Cognito에는 웹 ACL을 만들지 않습니다. 아무것도 막지 않으면서 매달 비용만 들기 때문입니다.
  - `enableLambdaSnapStart`: 기본값은 true입니다. [Python 함수에 대해 Lambda SnapStart를 지원하지 않는 리전](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html#snapstart-supported-regions)에 배포하는 경우 false로 설정하세요.
  - `globalAvailableModels`: 기본값은 모두입니다. 설정된 경우(모델 ID 목록), Bedrock Chat 애플리케이션의 모든 사용자의 채팅과 봇 생성 시 드롭다운 메뉴에 나타나는 모델을 전역적으로 제어할 수 있습니다.
  - `logoPath`: 애플리케이션 드로어 상단에 표시되는 이미지를 가리키는 `frontend/public` 아래의 상대 경로.
모델 ID는 [model_registry.py](../backend/app/model_registry.py)의 `MODELS` 키입니다. 이 파일이 모델별 표시 이름, 기능, 가격과 요청 파라미터를 함께 정의합니다. 배포 리전의 Bedrock 콘솔 Model access에서 모델이 활성화되어 있는지 확인하세요. 리전에서 Bedrock이 제공하지 않는 모델은 메뉴에서 빠집니다. Amazon Bedrock이 더 이상 제공하지 않는 모델(`RETIRED_MODELS`)은 기존 대화를 읽기 위해서만 남아 있으며 선택할 수 없습니다.

- CDK를 배포하기 전에 배포하려는 리전에 대해 한 번 Bootstrap 작업을 수행해야 합니다.

```
npx cdk bootstrap
```

- 이 샘플 프로젝트를 배포합니다

```
npx cdk deploy --require-approval never --all
```

> [!NOTE]
> 배포 환경별 값은 Git이 무시하는 `cdk/cdk.context.json`에 두거나 `-c`로 넘기세요. `cdk.json`은 배포마다 다른 값인 `bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd`, `alarmEmail`을 일부러 정의하지 않으므로(기본값은 각각 `us-east-1`, `true`, `100`, 없음), 예를 들어 `cdk/cdk.context.json`에 `{"bedrockRegion": "ap-northeast-2", "enableBotStore": false}`를 두면 이후 모든 배포에 적용됩니다. CDK는 이 파일에 조회 결과도 캐시하므로 `cdk context --clear`나 `--reset`을 실행하지 마세요. 다음 배포에서 값이 기본값으로 돌아갑니다. 명령행 컨텍스트는 두 파일보다 우선하고, `cdk.context.json`의 값은 `cdk.json`에 같은 키가 있으면 적용되지 않습니다. 숫자와 `true`/`false` 값은 `-c`로 넘길 수 있지만, 목록과 객체(예: `allowedIpV4AddressRanges`)는 `cdk.json`이나 `--cdk-json-override`로 지정해야 합니다. 파라미터를 `parameter.ts`에서 가져오는 경우(`default` 항목이 있거나 `-c envName=...`을 지정한 경우)에는 `cdk.json`, `cdk.context.json`, `-c` 값이 모두 무시됩니다. `alarmEmail`을 어디에 둘지는 [알람과 API 요청 제한](#알람과-api-요청-제한)을 참고하세요.

- 다음과 같은 출력이 표시됩니다. 웹 앱의 URL은 `BedrockChatStack.FrontendURL`에 출력되므로 브라우저에서 접속하시기 바랍니다.

```sh
 ✅  BedrockChatStack

✨  Deployment time: 78.57s

Outputs:
BedrockChatStack.AuthUserPoolClientIdXXXXX = xxxxxxx
BedrockChatStack.AuthUserPoolIdXXXXXX = ap-northeast-1_XXXX
BedrockChatStack.BackendApiBackendApiUrlXXXXX = https://xxxxx.execute-api.ap-northeast-1.amazonaws.com
BedrockChatStack.FrontendURL = https://xxxxx.cloudfront.net
```

### 파라미터 정의

배포를 위한 파라미터는 `cdk.json`을 사용하거나 타입 안전한 `parameter.ts` 파일을 사용하는 두 가지 방법으로 정의할 수 있습니다.

#### cdk.json 사용 (전통적인 방법)

파라미터를 구성하는 전통적인 방법은 `cdk.json` 파일을 편집하는 것입니다. 이 방식은 간단하지만 타입 체크가 없습니다:

```json
{
  "app": "npx ts-node --prefer-ts-exts bin/bedrock-chat.ts",
  "context": {
    "bedrockRegion": "us-east-1",
    "allowedIpV4AddressRanges": ["0.0.0.0/1", "128.0.0.0/1"],
    "selfSignUpEnabled": false,
    "globalAvailableModels": [
      "claude-v5.5-sonnet",
      "claude-v5.5-haiku",
      "amazon-nova-pro",
      "amazon-nova-lite",
      "gpt-6.1-terra"
    ]
  }
}
```

#### parameter.ts 사용 (권장되는 타입 안전 방법)

더 나은 타입 안전성과 개발자 경험을 위해 `parameter.ts` 파일을 사용하여 파라미터를 정의할 수 있습니다:

```typescript
// 기본 환경에 대한 파라미터 정의
bedrockChatParams.set("default", {
  bedrockRegion: "us-east-1",
  allowedIpV4AddressRanges: ["192.168.0.0/16"],
  allowedIpV6AddressRanges: [],
  selfSignUpEnabled: false,
  globalAvailableModels: [
      "claude-v5.5-sonnet",
      "claude-v5.5-haiku",
      "amazon-nova-pro",
      "amazon-nova-lite",
      "gpt-6.1-terra"
    ],
});

// 추가 환경에 대한 파라미터 정의
bedrockChatParams.set("dev", {
  bedrockRegion: "us-west-2",
  allowedIpV4AddressRanges: ["10.0.0.0/8"],
  allowedIpV6AddressRanges: [],
  enableRagReplicas: false, // 개발 환경을 위한 비용 절감
  enableBotStoreReplicas: false, // 개발 환경을 위한 비용 절감
});

bedrockChatParams.set("prod", {
  bedrockRegion: "us-east-1",
  allowedIpV4AddressRanges: ["172.16.0.0/12"],
  allowedIpV6AddressRanges: [],
  enableLambdaSnapStart: true,
  enableRagReplicas: true, // 프로덕션을 위한 가용성 향상
  enableBotStoreReplicas: true, // 프로덕션을 위한 가용성 향상
});
```

> [!Note]
> 기존 사용자는 변경 없이 `cdk.json`을 계속 사용할 수 있습니다. `parameter.ts` 방식은 새로운 배포나 여러 환경을 관리해야 할 때 권장됩니다.

### 다중 환경 배포

`parameter.ts` 파일과 `-c envName` 옵션을 사용하여 동일한 코드베이스에서 여러 환경을 배포할 수 있습니다.

#### 전제 조건

1. 위에서 보여진 대로 `parameter.ts`에 환경을 정의합니다
2. 각 환경은 환경별 접두사가 있는 자체 리소스 세트를 가집니다

#### 배포 명령어

특정 환경을 배포하려면:

```bash
# 개발 환경 배포
npx cdk deploy --all -c envName=dev

# 프로덕션 환경 배포
npx cdk deploy --all -c envName=prod
```

환경이 지정되지 않은 경우 "default" 환경이 사용됩니다:

```bash
# 기본 환경 배포
npx cdk deploy --all
```

#### 중요 사항

1. **스택 이름 지정**:

   - 각 환경의 메인 스택은 환경 이름으로 접두사가 붙습니다(예: `dev-BedrockChatStack`, `prod-BedrockChatStack`)
   - 공유 지식 기반 스택에도 접두사가 붙습니다(예: `dev-BrChatSharedKbStack`). 기본 환경에서는 `BrChatSharedKbStack` 그대로입니다
   - 하지만 커스텀 봇 스택(`BrChatKbStack*`)과 API 게시 스택(`ApiPublishmentStack*`)은 런타임에 동적으로 생성되므로 환경 접두사를 받지 않습니다

2. **리소스 이름 지정**:

   - 일부 리소스만 이름에 환경 접두사를 받습니다(예: `dev_ddb_export` 테이블, `dev-FrontendWebAcl`)
   - 대부분의 리소스는 원래 이름을 유지하지만 다른 스택에 있어 격리됩니다

3. **환경 식별**:

   - 모든 리소스는 환경 이름이 포함된 `CDKEnvironment` 태그가 지정됩니다
   - 이 태그를 사용하여 리소스가 어떤 환경에 속하는지 식별할 수 있습니다
   - 예: `CDKEnvironment: dev` 또는 `CDKEnvironment: prod`

4. **기본 환경 재정의**: `parameter.ts`에서 "default" 환경을 정의하면 `cdk.json`의 설정을 재정의합니다. `cdk.json`을 계속 사용하려면 `parameter.ts`에서 "default" 환경을 정의하지 마세요.

5. **환경 요구사항**: "default" 이외의 환경을 만들려면 `parameter.ts`를 사용해야 합니다. 해당하는 환경 정의 없이 `-c envName` 옵션만으로는 충분하지 않습니다.

6. **리소스 격리**: 각 환경은 자체 리소스 세트를 생성하므로 동일한 AWS 계정에서 충돌 없이 개발, 테스트 및 프로덕션 환경을 가질 수 있습니다.

### 기존 배포 업그레이드

관리자 가이드의 [업그레이드](./ADMINISTRATOR_ko-KR.md#업그레이드)도 함께 참고하세요.

- **이름 있는 환경의 공유 지식 기반**: `default`가 아닌 환경은 이제 Bedrock 리전에 자체 공유 지식 기반 스택 `<envPrefix>-BrChatSharedKbStack`을 사용합니다. 이전에는 모든 환경이 `BrChatSharedKbStack`을 사용했으며, 이름 있는 환경의 봇은 다시 동기화될 때까지 이 스택의 지식 기반 ID를 그대로 가집니다. 옮기려면 해당 환경에서 공유 지식 기반을 쓰는 봇에 `SyncStatus='QUEUED'`를 지정하고, 그 환경의 상태 머신(출력 `EmbeddingStateMachineArn`)을 시작하세요. 명령은 [지식 기반의 멀티 테넌트 사용](#지식-기반의-멀티-테넌트-사용)을 참고하세요. 기존 `BrChatSharedKbStack`은 자동으로 삭제되지 않습니다. 같은 계정과 Bedrock 리전에 `default` 환경이 배포되어 있지 않고(이 환경이 이 스택을 사용합니다), 모든 환경의 봇 테이블(출력 `BotTableNameV3`)에서 `BedrockKnowledgeBase.knowledge_base_id`가 이 스택의 `KnowledgeBaseId*` 출력값과 같은 항목이 없을 때만 CloudFormation에서 삭제하세요.
- **`cdk.context.json`의 값**: `cdk.json`에는 `defaultModel`, `titleModel`, `logoPath`, `maxDedicatedKnowledgeBasesPerUser`, `usageAnalysisRetentionDays`, `apiThrottleRateLimit`, `apiThrottleBurstLimit`이 정의되어 있습니다. 이 키의 값을 `cdk/cdk.context.json`에 두면 `cdk.json`이 우선하므로 무시됩니다. `cdk.json`으로 옮기거나 `-c`로 넘기세요. `bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd`는 이제 `cdk.json`에 없습니다. `cdk.json`의 값(`us-east-1`, `true`, `100`)에 기대던 배포는 같은 기본값을 받고, `-c`로 넘기던 배포는 대신 `cdk/cdk.context.json`에 둘 수 있습니다.
- **전체 허용 목록의 프런트엔드 WAF**: 모든 주소를 허용하는 IP 목록은 이제 프런트엔드와 Cognito 웹 ACL을 만들지 않습니다. `cdk deploy --all`은 기존 `us-east-1`의 `FrontendWafStack`을 남기므로, 배포한 뒤 CloudFormation에서 삭제하세요.

## 기타

### 리소스 제거

애플리케이션이 실행 중에 만든 리소스를 먼저 삭제하세요. 비용이 계속 발생하고 `cdk destroy`로는 삭제되지 않습니다. 앱에서 지식 기반이 있는 봇과 게시한 API를 모두 삭제하거나, [CloudFormation](https://console.aws.amazon.com/cloudformation/home)에서 Bedrock 리전의 `BrChatKbStack*` 스택과 배포 리전의 `ApiPublishmentStack*` 스택을 삭제합니다. 어느 쪽이든 Bedrock 리전의 `BrChatSharedKbStack`(이름 있는 환경에서는 `<envPrefix>-BrChatSharedKbStack`) 스택도 따로 삭제하세요. 이 스택은 공유 지식 기반용으로 CodeBuild가 만들며, 봇을 삭제해도 남습니다. 이전 버전에서 업그레이드한 이름 있는 환경은 `BrChatSharedKbStack`도 사용할 수 있으니 [기존 배포 업그레이드](#기존-배포-업그레이드)를 참고하세요.

그다음 `cdk`에서 `npx cdk destroy --all`을 실행하세요. CDK를 사용하지 않는 경우 CloudFormation에서 `BedrockChatStack`, `BedrockRegionResourcesStack`, `FrontendWafStack`(이름 있는 환경에서는 `<envPrefix>-BedrockChatStack` 등)을 삭제하세요. `FrontendWafStack`은 `us-east-1` 리전에 있다는 점에 유의하세요.

대화·봇 테이블, Cognito 사용자 풀, 문서 버킷과 대용량 메시지 버킷은 사용자 데이터를 보호하기 위해 남겨 둡니다. 함께 삭제하려면 테이블과 사용자 풀의 삭제 보호를 끄고 버킷을 비운 뒤 콘솔이나 AWS CLI로 삭제하세요.

### 언어 설정

이 애셋은 [i18next-browser-languageDetector](https://github.com/i18next/i18next-browser-languageDetector)를 사용하여 언어를 자동으로 감지합니다. 애플리케이션 메뉴에서 언어를 전환할 수 있습니다. 또는 아래와 같이 쿼리 문자열을 사용하여 언어를 설정할 수 있습니다.

> `https://example.com?lng=ja`

백엔드가 알려진 코드와 함께 반환한 오류는 번역해서 보여 줍니다. 그 밖의 오류는 언어가 영어이면 백엔드의 영어 메시지를, 다른 언어이면 번역된 일반 메시지를 보여 줍니다.

### 자체 회원가입 비활성화

자체 회원가입은 기본적으로 비활성화되어 있습니다(`selfSignUpEnabled: false`). 관리자가 Cognito 사용자 풀에서 사용자를 만들고, 로그인 화면에는 회원가입 탭이 없습니다. URL에 접근할 수 있는 누구나 계정을 만들게 하려면 [cdk.json](../cdk/cdk.json)에서 `selfSignUpEnabled`를 `true`로 바꾸세요. [외부 ID 공급자](#외부-id-공급자)를 구성하는 경우 이 값은 무시되지만, 공급자가 인증한 계정은 누구나 로그인할 수 있습니다. 해당 절을 참고하세요.

### 회원가입 이메일 주소의 도메인 제한

기본적으로 이 샘플은 회원가입 이메일 주소의 도메인을 제한하지 않습니다. 특정 도메인에서만 회원가입을 허용하려면 `cdk.json`을 열고 `allowedSignUpEmailDomains`에 도메인 목록을 지정하세요.

```ts
"allowedSignUpEmailDomains": ["example.com"],
```

### 외부 ID 공급자

이 샘플은 외부 ID 공급자를 지원합니다. 현재 [Google](./idp/SET_UP_GOOGLE_ko-KR.md)과 [사용자 지정 OIDC 공급자](./idp/SET_UP_CUSTOM_OIDC_ko-KR.md)를 지원합니다.

> [!Important]
> 로그인할 수 있는 사람은 공급자가 정합니다. 공급자가 인증한 계정마다 사용자가 생깁니다. `autoJoinUserGroups`에 그룹을 지정했다면 그 사용자도 해당 그룹의 권한을 얻습니다. 공급자 쪽에서 대상을 제한하거나(예: 조직 내부용 Google OAuth 앱) `allowedSignUpEmailDomains`를 설정하세요.

### 선택적 프론트엔드 WAF

CloudFront 배포의 경우 AWS WAF WebACL은 us-east-1 리전에 생성되어야 합니다. 일부 조직에서는 정책에 의해 기본 리전 외부에 리소스를 생성하는 것이 제한될 수 있습니다. 이러한 환경에서는 us-east-1에서 프론트엔드 WAF를 프로비저닝하려고 할 때 CDK 배포가 실패할 수 있습니다.

이러한 제한을 수용하기 위해 프론트엔드 WAF 스택은 선택사항입니다. 비활성화된 경우 CloudFront 배포는 WebACL 없이 배포됩니다. 이는 프론트엔드 엣지에서 IP 허용/거부 제어가 없다는 것을 의미합니다. 인증 및 기타 모든 애플리케이션 제어는 정상적으로 작동합니다. 이 설정은 프론트엔드 WAF(CloudFront 범위)에만 영향을 미치며, 게시된 API WAF(지역)는 영향을 받지 않습니다.

프론트엔드 WAF를 비활성화하려면 `parameter.ts`에서 다음과 같이 설정하세요(권장되는 타입-세이프 방법):

```ts
bedrockChatParams.set("default", {
  enableFrontendWaf: false
});
```

> [!WARNING]
> `parameter.ts`의 `default` 항목은 IP 제한을 포함한 `cdk.json`의 모든 설정을 대체합니다. 다른 설정도 함께 옮기거나, 이 키만 `cdk.json`에 설정하세요.

또는 레거시 `cdk/cdk.json`을 사용하는 경우 다음과 같이 설정하세요:

```json
"enableFrontendWaf": false
```

### 새 사용자를 그룹에 자동으로 추가

이 샘플에는 사용자에게 권한을 부여하기 위한 다음과 같은 그룹이 있습니다:

- [`Admin`](./ADMINISTRATOR_ko-KR.md)
- [`CreatingBotAllowed`](#봇-개인화--봇-스토어)
- [`PublishAllowed`](./PUBLISH_API_ko-KR.md)

새로 생성된 사용자를 자동으로 그룹에 가입시키려면 [cdk.json](../cdk/cdk.json)에서 지정할 수 있습니다.

```json
"autoJoinUserGroups": ["CreatingBotAllowed"],
```

기본값에서는 새 사용자가 어떤 그룹에도 가입되지 않습니다. `CreatingBotAllowed` 멤버는 비용이 드는 전용 지식 기반 봇을 만들 수 있기 때문입니다. Cognito에서 직접 그룹에 추가하거나 여기에 그룹을 지정하세요.

### RAG 복제본 구성

`enableRagReplicas`는 [cdk.json](../cdk/cdk.json)의 옵션으로, Amazon OpenSearch Serverless를 사용하는 지식 베이스의 RAG 데이터베이스 복제본 설정을 제어합니다.

- **기본값**: true
- **true**: 추가 복제본을 활성화하여 가용성을 향상시키며, 프로덕션 환경에 적합하지만 비용이 증가합니다.
- **false**: 복제본을 줄여 비용을 절감하며, 개발 및 테스트에 적합합니다.

이는 계정/리전 수준의 설정으로, 개별 봇이 아닌 전체 애플리케이션에 영향을 미칩니다.

> [!Note]
> 2024년 6월 기준, Amazon OpenSearch Serverless는 0.5 OCU를 지원하여 소규모 워크로드의 초기 비용을 낮춥니다. 프로덕션 배포는 2 OCU로 시작할 수 있으며, 개발/테스트 워크로드는 1 OCU를 사용할 수 있습니다. OpenSearch Serverless는 워크로드 요구 사항에 따라 자동으로 확장됩니다. 자세한 내용은 [공지사항](https://aws.amazon.com/jp/about-aws/whats-new/2024/06/amazon-opensearch-serverless-entry-cost-half-collection-types/)을 참조하세요.

### 봇 스토어 구성

봇 스토어 기능을 통해 사용자는 사용자 정의 봇을 공유하고 검색할 수 있습니다. [cdk.json](../cdk/cdk.json)에서 다음 설정을 통해 봇 스토어를 구성할 수 있습니다:

```json
{
  "context": {
    "enableBotStore": true,
    "enableBotStoreReplicas": false,
    "botStoreLanguage": "en"
  }
}
```

- **enableBotStore**: 봇 스토어 기능의 활성화 여부를 제어합니다(기본값: `true`). 봇 스토어는 OpenSearch Ingestion 파이프라인 2개와 OpenSearch Serverless 컬렉션 1개를 상시 실행하므로 사용하지 않을 때도 기본 비용이 발생합니다. 이 리소스는 대화도 색인하므로, `false`로 두면 Discover 화면의 봇 검색과 대화 기록 화면의 대화 검색이 숨겨집니다. 봇은 계속 링크로 공유할 수 있습니다. 다시 켜면 DynamoDB에서 색인을 다시 만듭니다.
- **botStoreLanguage**: 봇 검색 및 발견을 위한 기본 언어를 설정합니다(기본값: `"en"`). 이는 봇이 인덱싱되고 검색되는 방식에 영향을 미치며, 지정된 언어에 맞게 텍스트 분석을 최적화합니다.
- **enableBotStoreReplicas**: 봇 스토어가 사용하는 OpenSearch Serverless 컬렉션의 대기 복제본 활성화 여부를 제어합니다(기본값: `false`). `true`로 설정하면 가용성이 향상되지만 비용이 증가하며, `false`로 설정하면 비용이 감소하지만 가용성에 영향을 미칠 수 있습니다.
  > **중요**: 컬렉션이 이미 생성된 후에는 이 속성을 업데이트할 수 없습니다. 이 속성을 수정하려고 시도해도 컬렉션은 원래 값을 계속 사용합니다.

### 봇 없는 대화의 인터넷 검색

봇 없이 시작한 대화에는 기본으로 도구가 없습니다. `defaultChatSearchEngine`을 설정하면 배포 전체에서 엔진 하나를 쓰는 [인터넷 검색 도구](./AGENT_ko-KR.md)가 켜집니다. 값은 `duckduckgo`·`agentcore`(API 키 불필요), `tavily`, `brave`, `firecrawl` 중 하나입니다. 이 파라미터는 `cdk.json`에 없으므로 `parameter.ts`, `cdk/cdk.context.json` 또는 `-c defaultChatSearchEngine=tavily`로 지정합니다. `bin.sh`를 쓰면 실행할 때마다 `--cdk-json-override '{"context": {"defaultChatSearchEngine": "tavily"}}'`를 넘깁니다. 값 없이 배포하면 검색이 꺼지고 키가 든 시크릿도 삭제됩니다.

[AgentCore Web Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html)(`agentcore`)는 키 대신 IAM으로 권한을 확인하고, 질의 수에 따라 AWS 계정에 요금이 청구됩니다([AgentCore 요금](https://aws.amazon.com/bedrock/agentcore/pricing/)). Bedrock 모델보다 제공 리전이 적으므로, `bedrockRegion`이 제공 리전이 아니면 `webSearchRegion`을 제공 리전으로 지정합니다(예: `ap-northeast-2`이면 `ap-northeast-1`). 이때 검색어는 `bedrockRegion` 밖으로 나갑니다. `defaultChatSearchEngine`처럼 `cdk.json`에 없으므로 `parameter.ts`, `cdk/cdk.context.json` 또는 배포마다 `-c webSearchRegion=ap-northeast-1`로 지정합니다. 봇도 이 엔진을 고를 수 있으므로 채팅 핸들러는 항상 그 리전에서 호출할 수 있고, 제공하지 않는 리전처럼 검색이 실패하면 `InternetSearchFailures` 알람이 울립니다. 지역·언어 설정은 없고, 기간을 지정하면 게시일이 있는 페이지만 남습니다. 이용 약관상 검색 결과를 쓴 답변에는 출처를 함께 보여야 하므로, 이 엔진을 쓸 수 있는 답변은 봇 설정과 관계없이 출처를 인용합니다. published API 클라이언트도 `thinking_log`의 출처를 보여 줘야 합니다.

API 키가 필요한 엔진이면 스택이 빈 시크릿을 만들고 그 이름을 스택 출력 `DefaultChatSearchApiKeySecretName`으로 알려 줍니다. 배포 후 키를 넣으면 이후 배포에서도 유지됩니다. 셸 기록에 남지 않도록 키는 명령행 대신 파일로 넘깁니다.

```bash
# key.json 내용: {"api_key": "<API 키>"}
aws secretsmanager put-secret-value --secret-id <DefaultChatSearchApiKeySecretName> --secret-string file://key.json
rm key.json
```

키를 넣기 전에는 검색이 실패하고 모델은 검색 없이 답합니다. 엔진을 바꾸면 시크릿도 바뀌므로 새 엔진의 키를 다시 넣어야 합니다. 도구를 지원하지 않는 모델에는 검색이 붙지 않습니다. 봇 없는 대화의 답변에는 `agentcore`를 제외하고 본문 인용 표시가 없으며, 검색 결과는 답변과 함께 표시됩니다.

### 알람과 API 요청 제한

다음 상황이 생기면 CloudWatch 알람이 SNS 토픽(출력 `AlarmTopicArn`)으로 알림을 보냅니다.

- HTTP API가 서버 오류(5xx)로 응답할 때
- WebSocket 연결 권한 부여자(authorizer)가 실패해 모든 채팅 연결이 거부될 때
- 채팅 답변 생성이 반복해서 실패할 때
- WebSocket 채팅 Lambda가 시간 초과나 메모리 부족 등으로 실패할 때
- Lambda 동시성 한도 때문에 채팅 요청이 제한될 때(`apiThrottleRateLimit`로 생기는 API Gateway 429 응답과는 다릅니다)
- 지식 동기화 상태 머신이 실패하거나 시간 초과되거나 중단될 때, 또는 봇의 지식 동기화가 실패할 때
- 지식 기반 동기화 상태 업데이트가 실패할 때. 삭제된 봇의 지식 기반 스택이 남아 있다는 뜻일 수 있으니, 대응하는 봇이 없는 `BrChatKbStack*` 스택을 찾아보세요
- 삭제된 봇의 리소스를 제거하지 못했을 때([복구](./ADMINISTRATOR_ko-KR.md#봇-삭제-복구))
- 사용 분석을 위한 매시간 대화 내보내기가 실패할 때
- 봇 사용 횟수 업데이트가 1시간에 5번 이상 실패할 때(답변은 그대로 저장됩니다)
- 검색 요금제 한도 소진, API 키 거부, AgentCore Web Search가 없는 `webSearchRegion` 등으로 인터넷 검색이 1시간에 5번 이상 실패할 때(답변은 검색 없이 계속됩니다)
- 하루 동안의 채팅 답변 비용이 `dailyChatCostAlarmUsd`(기본값 100 USD, 0이면 끔) 이상일 때. 비용은 백엔드의 모델 가격으로 계산하며, 게시된 API와 AgentCore Web Search 질의를 정가 기준으로 포함합니다
- 게시된 API가 답변하지 못하거나 그 Lambda 함수가 실패할 때. 이 알람은 각 `ApiPublishmentStack*` 스택에 있습니다([API 게시](./PUBLISH_API_ko-KR.md#아키텍처))

이메일 주소로 알림을 받으려면 `alarmEmail`을 설정하세요. AWS가 먼저 구독 확인 이메일을 보냅니다. 실패했거나 멈춘 동기화에서 봇을 복구하는 방법은 [지식 동기화 복구](./ADMINISTRATOR_ko-KR.md#지식-동기화-복구)를 참고하세요.

HTTP API와 WebSocket API는 초당 `apiThrottleRateLimit`건(기본값 500), 버스트 `apiThrottleBurstLimit`건(기본값 1000)까지 요청을 허용합니다. 대규모 배포라면 값을 높이세요. WebSocket API는 유효한 Cognito ID 토큰이 없는 연결을 `$connect` 단계에서 거부합니다.

```typescript
bedrockChatParams.set("default", {
  alarmEmail: "ops@example.com",
  apiThrottleRateLimit: 500,
  apiThrottleBurstLimit: 1000,
});
```

> [!Important]
> `parameter.ts`에 `default` 환경을 정의하면 IP 제한을 포함한 `cdk.json`의 모든 설정을 대체합니다. 설정 하나만 바꾸려면 `cdk.json`에 추가하세요. `alarmEmail`을 둘 위치는 파라미터를 어디서 가져오는지에 따라 다릅니다.
>
> - `parameter.ts`(`default` 항목이 있거나 `-c envName=...`으로 환경을 선택한 경우): 해당 항목에 설정합니다. `cdk.json`, `cdk.context.json`, `-c` 값은 무시됩니다.
> - `cdk.json`: Git이 무시하는 `cdk/cdk.context.json`에 둡니다. 예: `{"alarmEmail": "ops@example.com"}`
> - `bin.sh`: CodeBuild는 `--repo-url`을 새로 복제해 배포하므로 `cdk.context.json`이 없습니다. 실행할 때마다 `--cdk-json-override '{"context": {"alarmEmail": "ops@example.com"}}'`를 넘기거나, 포크에 값을 커밋하세요.
>
> `-c`나 `--cdk-json-override`로 넘긴 값은 그 배포에만 적용되며, 값 없이 다시 배포하면 이메일 구독이 제거됩니다. `-c`는 문자열, 숫자, `true`/`false`에 쓸 수 있고, 목록과 객체는 `cdk.json`이나 `--cdk-json-override`로 설정하세요.

### 전용 지식 기반 수 제한

자체(전용) 지식 기반을 가진 봇마다 OpenSearch Serverless 컬렉션이 하나씩 있고, 봇이 있는 동안 계속 요금이 부과됩니다. `maxDedicatedKnowledgeBasesPerUser`(기본값 2)는 사용자 한 명이 소유할 수 있는 이런 봇의 수를 제한합니다. 0이면 제한이 없고, 관리자는 제한을 받지 않습니다. 공유 지식 기반이나 기존 지식 기반을 쓰는 봇은 세지 않습니다.

```json
"maxDedicatedKnowledgeBasesPerUser": 2
```

### 사용 분석 보존 기간

[사용 분석](./ADMINISTRATOR_ko-KR.md#참고사항)에 쓰는 DynamoDB 내보내기와 Athena 쿼리 결과는 `usageAnalysisRetentionDays`(기본값 90일)가 지나면 삭제됩니다.

```json
"usageAnalysisRetentionDays": 90
```

### 교차 리전 추론과 글로벌 추론

[교차 리전 추론과 글로벌 추론](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)을 사용하면 Amazon Bedrock이 모델 추론 요청을 여러 AWS 리전으로 동적으로 라우팅해 수요가 몰릴 때의 처리량과 복원력을 높입니다. 글로벌 추론은 전 세계 리전 중 지연 시간과 가용성이 가장 좋은 곳으로, 교차 리전 추론은 미국 안처럼 같은 지역 안의 리전으로 요청을 보냅니다. SCP가 둘 중 하나나 둘 다를 막을 수 있으므로 각각 따로 설정할 수 있으며, 기본값은 둘 다 사용입니다.

끄려면 `cdk.json`이나 `parameter.ts`에서 다음 값을 설정하세요.

```json
"enableBedrockGlobalInference": false,
"enableBedrockCrossRegionInference": false,
```

### 기본 모델 구성

기본적으로 애플리케이션은 새 대화의 기본 모델로 `claude-v5.5-sonnet`을, 대화 제목 생성과 인터넷 검색 결과 요약에는 `claude-v5.5-haiku`를 사용합니다. 하지만 AWS 계정에 따라 이 모델에 접근할 수 없거나, 다른 모델을 기본값으로 쓰고 싶을 수 있습니다.

`parameter.ts`에서 다음 파라미터로 기본 모델을 구성할 수 있습니다.

```typescript
bedrockChatParams.set("default", {
  // 사용자가 새 채팅을 시작할 때 기본으로 선택되는 모델
  defaultModel: "claude-v5.5-sonnet",
  
  // 대화 제목 생성에 쓰는 모델(비용 최적화)
  titleModel: "claude-v5.5-haiku",
});
```

> [!WARNING]
> `parameter.ts`의 `default` 항목은 IP 제한을 포함한 `cdk.json`의 모든 설정을 대체합니다. 다른 설정도 함께 옮기거나, 이 키만 `cdk.json`에 설정하세요.

- **defaultModel**(선택): 사용자가 새 대화를 시작할 때 채팅 UI에서 미리 선택되는 모델입니다. 설정하지 않으면 `claude-v5.5-sonnet`이 기본값입니다.
- **titleModel**(선택): 대화 제목을 자동으로 생성하는 데 쓰는 모델입니다. 설정하지 않으면 `defaultModel`을, 그것도 없으면 `claude-v5.5-haiku`를 사용합니다.

**이 설정이 필요한 경우:**

- AWS 계정에서 기본 모델(`claude-v5.5-sonnet` 또는 `claude-v5.5-haiku`)에 접근할 수 없을 때
- 사용자에게 다른 모델을 기본값으로 제공하고 싶을 때
- 제목 생성에 더 저렴한 모델(`claude-v5.5-haiku`나 `amazon-nova-lite` 등)을 써서 비용을 줄이고 싶을 때
- 일관성을 위해 채팅과 제목 생성에 같은 모델을 쓰고 싶을 때

> [!Note]
> `titleModel`은 짧은 대화 제목을 생성하는 내부 용도로만 쓰입니다. 사용자의 채팅 경험에 영향을 주지 않고 비용을 줄일 수 있으므로 작고 저렴한 모델을 권장합니다.

### Lambda SnapStart

[Lambda SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html)는 Lambda 함수의 콜드 스타트 시간을 개선하여 더 나은 사용자 경험을 위한 더 빠른 응답 시간을 제공합니다. 반면에 Python 함수의 경우 [캐시 크기에 따른 요금이 부과](https://aws.amazon.com/lambda/pricing/#SnapStart_Pricing)되며 현재 [일부 리전에서는 사용할 수 없습니다](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html#snapstart-supported-regions). SnapStart를 비활성화하려면 `cdk.json`을 편집하세요.

```json
"enableLambdaSnapStart": false
```

### 사용자 정의 도메인 구성

[cdk.json](../cdk/cdk.json)에서 다음 매개변수를 설정하여 CloudFront 배포에 대한 사용자 정의 도메인을 구성할 수 있습니다:

```json
{
  "alternateDomainName": "chat.example.com",
  "hostedZoneId": "Z0123456789ABCDEF"
}
```

- `alternateDomainName`: 채팅 애플리케이션의 사용자 정의 도메인 이름(예: chat.example.com)
- `hostedZoneId`: 도메인 레코드가 생성될 Route 53 호스팅 영역의 ID

이러한 매개변수가 제공되면 배포는 자동으로:

- us-east-1 리전에서 DNS 검증이 포함된 ACM 인증서를 생성합니다
- Route 53 호스팅 영역에 필요한 DNS 레코드를 생성합니다
- CloudFront가 사용자 정의 도메인을 사용하도록 구성합니다

> [!Note]
> 도메인은 AWS 계정의 Route 53에서 관리되어야 합니다. 호스팅 영역 ID는 Route 53 콘솔에서 찾을 수 있습니다.

### 허용된 국가 구성(지역 제한)

클라이언트가 접근하는 국가를 기반으로 Bedrock-Chat에 대한 접근을 제한할 수 있습니다.
[cdk.json](../cdk/cdk.json)의 `allowedCountries` 매개변수를 사용하여 [ISO-3166 국가 코드](https://en.wikipedia.org/wiki/List_of_ISO_3166_country_codes) 목록을 지정하세요.
예를 들어, 뉴질랜드 기반 비즈니스는 뉴질랜드(NZ)와 호주(AU)의 IP 주소만 포털에 접근할 수 있도록 하고 다른 모든 사용자의 접근을 거부하도록 결정할 수 있습니다.
이 동작을 구성하려면 [cdk.json](../cdk/cdk.json)에서 다음 설정을 사용하세요:

```json
{
  "allowedCountries": ["NZ", "AU"]
}
```

또는 `parameter.ts`를 사용하세요(권장되는 타입-세이프 방법):

```ts
// 기본 환경에 대한 매개변수 정의
bedrockChatParams.set("default", {
  allowedCountries: ["NZ", "AU"],
});
```

> [!WARNING]
> `parameter.ts`의 `default` 항목은 IP 제한을 포함한 `cdk.json`의 모든 설정을 대체합니다. 다른 설정도 함께 옮기거나, 이 키만 `cdk.json`에 설정하세요.

### IPv6 지원 비활성화

프론트엔드는 기본적으로 IP와 IPv6 주소를 모두 가져옵니다. 드문 경우지만
명시적으로 IPv6 지원을 비활성화해야 할 수 있습니다. 이를 위해
[parameter.ts](../cdk/parameter.ts) 또는 유사하게 [cdk.json](../cdk/cdk.json)에서 다음 매개변수를 설정하세요:

```ts
"enableFrontendIpv6": false
```

설정하지 않으면 IPv6 지원이 기본적으로 활성화됩니다.

### 로컬 개발

[LOCAL DEVELOPMENT](./LOCAL_DEVELOPMENT_ko-KR.md)를 참조하세요.

### 기여

이 리포지토리에 기여하는 것을 고려해 주셔서 감사합니다! 버그 수정, 언어 번역(i18n), 기능 개선, [에이전트 도구](./AGENT_ko-KR.md#자체-도구-개발-방법) 및 기타 개선 사항을 환영합니다.

기능 개선 및 기타 개선 사항의 경우, **풀 리퀘스트를 만들기 전에 기능 요청 이슈를 만들어 구현 방식과 세부 사항을 먼저 논의해 주시면 감사하겠습니다. 버그 수정과 언어 번역(i18n)은 바로 풀 리퀘스트를 만들어 주세요.**

기여하기 전에 다음 가이드도 확인해 주세요.

- [로컬 개발](./LOCAL_DEVELOPMENT_ko-KR.md)
- [CONTRIBUTING](../CONTRIBUTING.md)

## 연락처

- [Takehiro Suzuki](https://github.com/statefb)
- [Yusuke Wada](https://github.com/wadabee)
- [Yukinobu Mine](https://github.com/Yukinobu-Mine)

## 🏆 주요 기여자

- [fsatsuki](https://github.com/fsatsuki)
- [k70suK3-k06a7ash1](https://github.com/k70suK3-k06a7ash1)

## 기여자

[![bedrock chat contributors](https://contrib.rocks/image?repo=aws-samples/bedrock-chat&max=1000)](https://github.com/aws-samples/bedrock-chat/graphs/contributors)

## 라이선스

이 라이브러리는 MIT-0 라이선스를 따릅니다. [라이선스 파일](../LICENSE)을 참조하세요.