<h1 align="center">Bedrock Chat (BrChat)</h1>

[English](./README.md) | [한국어](./docs/README_ko-KR.md) | [日本語](./docs/README_ja-JP.md) | [中文](./docs/README_zh-CN.md) | [Français](./docs/README_fr-FR.md) | [Deutsch](./docs/README_de-DE.md) | [Español](./docs/README_es-ES.md) | [Italian](./docs/README_it-IT.md) | [Norsk](./docs/README_nb-NO.md) | [ไทย](./docs/README_th-TH.md) | [Bahasa Melayu](./docs/README_ms-MY.md) | [Tiếng Việt](./docs/README_vi-VN.md) | [Polski](./docs/README_pl-PL.md) | [Português Brasil](./docs/README_pt-BR.md)

> [!NOTE]
> The English and Korean READMEs describe this fork. The other translations follow the upstream project and may be out of date.

Bedrock Chat is a multilingual generative AI chat application on [Amazon Bedrock](https://aws.amazon.com/bedrock/). Users chat with Claude, GPT, Grok, Amazon Nova and Mistral models, build bots with their own instructions and knowledge (RAG), give bots tools as agents, share bots, and publish bots as APIs. It runs on AWS managed services and is deployed with the AWS CDK.

This repository is a fork of [aws-samples/bedrock-chat](https://github.com/aws-samples/bedrock-chat). User-visible and operator-visible changes are listed in [CHANGELOG.md](./CHANGELOG.md).

![](./docs/imgs/demo.gif)

> [!Warning]
> Version 3 is not compatible with version 2 or earlier. To upgrade from v2, follow the [migration guide](./docs/migration/V2_TO_V3.md) first; otherwise **bots from v2 become unusable.**

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Prerequisites](#prerequisites)
- [Super-easy Deployment](#super-easy-deployment) (`bin.sh`)
- [Deploy using CDK](#deploy-using-cdk)
- [Configuration](#configuration)
- [Upgrading an Existing Deployment](#upgrading-an-existing-deployment)
- [Remove resources](#remove-resources)
- [Further documentation](#further-documentation)

## Features

### Chat

- The model picker offers the models defined in [`backend/app/model_registry.py`](./backend/app/model_registry.py), the single list of models with their labels, capabilities, prices and request parameters. The backend serves this list to the web app. Models that Amazon Bedrock does not offer in `bedrockRegion` (on demand or through an inference profile) are hidden, and the deployment can restrict the list further with [`globalAvailableModels`](#configure-default-models).
- Models that Bedrock no longer offers (`RETIRED_MODELS` in the registry) cannot be selected, but conversations and bots that used them stay readable and name the model.
- Claude models with extended thinking have a reasoning toggle. Answers can be stopped, regenerated and continued when they were cut off.
- **Custom instructions** (menu > Custom instructions): up to 3,000 characters that every new chat of the user receives. A chat keeps the instructions it started with.
- **Chat history**: a filter by title, and an export of a chat as Markdown. When the bot store is on, the history page searches the text of conversations instead of filtering titles.
- The interface is translated; see [Language settings](#language-settings).

### Bot Personalization / Bot store

Users add their own instructions and knowledge (files, web pages) to bots. Bots can be shared with other users, found in the bot store, and published as stand-alone APIs ([API publication](./docs/PUBLISH_API.md)).

<details>
<summary>Screenshots</summary>

![](./docs/imgs/customized_bot_creation.png)
![](./docs/imgs/fine_grained_permission.png)
![](./docs/imgs/bot_store.png)
![](./docs/imgs/bot_api_publish_screenshot3.png)

</details>

Only members of the Cognito group `CreatingBotAllowed` can create bots, and only members of `PublishAllowed` can publish them. Only administrators (group `Admin`) can attach an existing [Amazon Bedrock knowledge base](https://aws.amazon.com/bedrock/knowledge-bases/), S3 data sources or Bedrock agents to a bot. See [Add new users to groups automatically](#add-new-users-to-groups-automatically).

![](./docs/imgs/import_existing_kb.png)

### Multi-Tenant Usage of Knowledge Base

An AWS account can have a limited number of Bedrock knowledge bases (100 by default). New bots therefore use a tenant in a shared knowledge base: one knowledge base with common settings serves many bots, and each bot's documents are filtered by its bot ID. A bot can also have its own (dedicated) knowledge base; each dedicated knowledge base has its own OpenSearch Serverless collection, which is billed while the bot exists ([limit](#limit-dedicated-knowledge-bases)).

To move an existing bot to a shared knowledge base, choose "Create a tenant in a shared Knowledge Base" in the bot's knowledge settings. To move many bots at once, update them and start the sync state machine (stack outputs `BotTableNameV3` and `EmbeddingStateMachineArn`):

```bash
aws dynamodb execute-statement --statement "UPDATE \"$BotTableNameV3\" SET BedrockKnowledgeBase.type='shared' SET SyncStatus='QUEUED' WHERE PK='$UserID' AND SK='BOT#$BotID'"
# Repeat for every bot to move

aws stepfunctions start-execution --state-machine-arn $EmbeddingStateMachineArn
```

### Knowledge base parsing

The bot's knowledge settings offer an advanced parser that reads figures, charts and tables in PDF files and images, using one of these models:

- Claude Haiku 5.5 and Claude Haiku 4.5, called through a global cross-Region inference profile, so documents may be processed in other Regions. When `enableBedrockGlobalInference` is false, new bots cannot choose them (bots that already have them can still be edited, but their sync fails).
- Claude 3 Haiku, a legacy option that is not available in every Region.

Bots saved with Claude 3 Sonnet or Claude 3.5 Sonnet, which Bedrock no longer offers, use the default parser. The parser of a bot cannot be changed after it is created.

> [!NOTE]
> OpenSearch Serverless returns newly indexed documents about a minute after ingestion, so a sync is marked as succeeded a minute after its ingestion completes.

### Presentations and recordings

Chat attachments and bot knowledge files can also be PowerPoint presentations (`.pptx`) and recordings (`.mp3`, `.mp4`, `.wav`, `.flac`, `.ogg`, `.amr`, `.webm`, `.m4a`), which Bedrock cannot read directly. They are converted to text after the upload:

- Presentations are parsed for slide text, tables and speaker notes (up to 100 MB).
- Recordings are transcribed with Amazon Transcribe (up to 500 MB). The spoken language is identified among Korean, English, Japanese and Chinese, and speakers are labeled.

A knowledge file is registered as `<filename>.txt`; a chat attachment is sent as text. Transcription runs in the Bedrock Region and is billed per minute of audio ([Amazon Transcribe pricing](https://aws.amazon.com/transcribe/pricing/)).

### Size limits

The attachments of one message may total 3 MB, counting the text of converted presentations and recordings, so the transcript of a long recording may not fit; add such files to a bot's knowledge instead. A conversation may grow to 5 MiB. Beyond these limits, remove attachments or start a new conversation.

### Agent

With the [agent functionality](./docs/AGENT.md), built on [Strands Agents](https://strandsagents.com/), a bot can use tools such as internet search, knowledge base retrieval and Bedrock agents, and break a task into several steps. An answer stops after 20 model calls.

Internet search supports these engines:

| Engine | Key | Notes |
|---|---|---|
| DuckDuckGo (`duckduckgo`) | none | Low rate limits. |
| [AgentCore Web Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html) (`agentcore`) | none (IAM) | Billed to the AWS account per query; runs in `webSearchRegion`; answers that use it cite their sources. |
| [Tavily](https://www.tavily.com/) (`tavily`) | API key | |
| [Brave Search](https://brave.com/search/api/) (`brave`) | API key | |
| [Firecrawl](https://www.firecrawl.dev/) (`firecrawl`) | API key | |

A bot owner's API key is stored in AWS Secrets Manager. Chats without a bot can search too; see [Internet Search in Chats Without a Bot](#internet-search-in-chats-without-a-bot).

<details>
<summary>Screenshots</summary>

![](./docs/imgs/agent1.png)
![](./docs/imgs/agent2.png)

</details>

### Administrative features

Administrators manage published APIs, mark bots as essential and analyze the usage of bots and users ([administrator guide](./docs/ADMINISTRATOR.md)).

<details>
<summary>Screenshots</summary>

![](./docs/imgs/admin_bot_menue.png)
![](./docs/imgs/bot_store.png)
![](./docs/imgs/admn_api_management.png)
![](./docs/imgs/admin_bot_analytics.png)

</details>

### Language settings

The language is detected with [i18next-browser-languageDetector](https://github.com/i18next/i18next-browser-languageDetector) and can be changed in the application menu or with a query string, for example `https://example.com?lng=ja`.

Errors that the backend returns with a known code are shown translated. Other errors show the backend's English message when the language is English, and a translated generic message otherwise.

## Architecture

The application is built on AWS managed services and calls no model APIs outside AWS.

- [Amazon CloudFront](https://aws.amazon.com/cloudfront/) and [Amazon S3](https://aws.amazon.com/s3/): web app delivery ([React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/)), with a content security policy.
- [Amazon API Gateway](https://aws.amazon.com/api-gateway/) and [AWS Lambda](https://aws.amazon.com/lambda/): the HTTP API ([FastAPI](https://fastapi.tiangolo.com/) with the [AWS Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter)) and the WebSocket API that streams answers. Both are throttled, and WebSocket connections need a valid Cognito ID token at `$connect`.
- [Amazon Cognito](https://aws.amazon.com/cognito/): users, groups and optional external identity providers.
- [AWS WAF](https://aws.amazon.com/waf/): optional IP address restrictions for the web app, Cognito and published APIs.
- [Amazon DynamoDB](https://aws.amazon.com/dynamodb/): conversations, bots and user settings. Large conversations are stored in an S3 bucket that keeps earlier versions for 30 days.
- [Amazon Bedrock](https://aws.amazon.com/bedrock/): the models, called through the Converse API, and [Strands Agents](https://strandsagents.com/) for tool use.
- [Amazon Bedrock Knowledge Bases](https://aws.amazon.com/bedrock/knowledge-bases/) on [Amazon OpenSearch Serverless](https://aws.amazon.com/opensearch-service/features/serverless/): RAG with hybrid or semantic search. [AWS Step Functions](https://aws.amazon.com/step-functions/) and [AWS CodeBuild](https://aws.amazon.com/codebuild/) build the knowledge base stacks and run the ingestion.
- Amazon OpenSearch Serverless and OpenSearch Ingestion (optional bot store): search of bots and conversations.
- [Amazon Transcribe](https://aws.amazon.com/transcribe/): transcription of recordings.
- DynamoDB Streams, Amazon SQS and Lambda: removing the resources of deleted bots.
- [Amazon Athena](https://aws.amazon.com/athena/): usage analysis over hourly DynamoDB exports.
- [Amazon CloudWatch](https://aws.amazon.com/cloudwatch/) and [Amazon SNS](https://aws.amazon.com/sns/): alarms, a dashboard and JSON logs ([Alarms and API Throttling](#alarms-and-api-throttling)).

![](docs/imgs/arch.png)

The CDK app ([`cdk/bin/bedrock-chat.ts`](./cdk/bin/bedrock-chat.ts)) has these stacks:

| Stack | Region | Contents |
|---|---|---|
| `BedrockChatStack` | deployment Region | The application. |
| `BedrockRegionResourcesStack` | `bedrockRegion` | The document bucket, which must be in the Region of the knowledge bases. |
| `FrontendWafStack` | `us-east-1` | The web ACL of CloudFront; created only when the IP lists restrict addresses and `enableFrontendWaf` is true. |

At runtime, the application creates more stacks with CodeBuild: `BrChatKbStack<bot ID>` for each bot with a dedicated knowledge base and `BrChatSharedKbStack` for the shared knowledge bases (both in `bedrockRegion`), and `ApiPublishmentStack<API ID>` for each published API (in the deployment Region).

## Prerequisites

- An AWS account and credentials with administrator access for the deployment.
- A deployment Region with the services above. Bots with knowledge need [OpenSearch Serverless and OpenSearch Ingestion](https://docs.aws.amazon.com/general/latest/gr/opensearch-service.html) in `bedrockRegion`.
- A `bedrockRegion` where [Amazon Bedrock is available](https://docs.aws.amazon.com/general/latest/gr/bedrock.html) (default `us-east-1`).
- Model access: in `bedrockRegion`, open each model you want to offer once in the playground of the [Amazon Bedrock console](https://console.aws.amazon.com/bedrock/home) > Model catalog. The first call enables a model sold through AWS Marketplace (such as Claude and GPT) for the account, which needs AWS Marketplace permissions that the application's roles do not have. Anthropic models may also need a one-time use case form. See [Access Amazon Bedrock foundation models](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html).
- For `bin.sh`: AWS CloudShell, or a shell with the AWS CLI and `jq`.
- For the CDK path: a UNIX shell, Docker and Node.js 22. Python 3.13 and Poetry are needed only for [local development](./docs/LOCAL_DEVELOPMENT.md).

## Super-easy Deployment

`bin.sh` creates a temporary CodeBuild project (stack `CodeBuildForDeploy`) that clones the repository and runs the CDK deployment, so nothing needs to be installed locally.

1. Open [CloudShell](https://console.aws.amazon.com/cloudshell/home) in the Region where you want to deploy.
2. Run:

   ```sh
   git clone https://github.com/bits-bytes-nn/bedrock-chat.git
   cd bedrock-chat
   chmod +x bin.sh
   ./bin.sh --repo-url https://github.com/bits-bytes-nn/bedrock-chat.git
   ```

3. Answer `y` if this is a new deployment or one that already runs v3. If you come from v2 or earlier, stop and read the [migration guide](./docs/migration/V2_TO_V3.md).

> [!IMPORTANT]
> CodeBuild deploys a fresh clone of `--repo-url`, which defaults to the `origin` of the clone you run `bin.sh` from (an SSH remote is turned into its HTTPS URL; without one, upstream aws-samples/bedrock-chat). The repository must be public for CodeBuild to clone it, and `--version` (default `v3`) must exist there. When the build finishes, `bin.sh` deletes the `CodeBuildForDeploy` stack, whose CodeBuild project has administrator access.

When the build succeeds, `bin.sh` prints the web app URL:

```
Frontend URL: https://xxxxxxxxx.cloudfront.net
```

If it reports a build status other than `SUCCEEDED` or prints no URL, find the failed command in the build log whose group and stream `bin.sh` prints, fix the cause and run `bin.sh` again with the same parameters.

### Optional Parameters

| Option | Effect | Default |
|---|---|---|
| `--enable-self-register` | Sets `selfSignUpEnabled` to true, so anyone who can reach the URL can sign up. Combine it with `--allowed-signup-email-domains` and IP restrictions. (`--disable-self-register` is accepted and keeps the default.) | off |
| `--enable-lambda-snapstart` | Keeps [Lambda SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html) on. Without this flag, `bin.sh` sets `enableLambdaSnapStart` to false. | off |
| `--ipv4-ranges` | Comma-separated allowed IPv4 ranges (`allowedIpV4AddressRanges`). | all addresses |
| `--ipv6-ranges` | Comma-separated allowed IPv6 ranges (`allowedIpV6AddressRanges`). | all addresses |
| `--disable-ipv6` | Sets `allowedIpV6AddressRanges` to `[]`: no IPv6 address is allowed and CloudFront serves IPv4 only. | IPv6 on |
| `--allowed-signup-email-domains` | Comma-separated email domains allowed to sign up (`allowedSignUpEmailDomains`). | no restriction |
| `--bedrock-region` | Region where Bedrock is called (`bedrockRegion`). | `us-east-1` |
| `--repo-url` | The repository that CodeBuild clones. | the clone's `origin` (else upstream aws-samples) |
| `--version` | The branch or tag of `--repo-url` to deploy. | `v3` |
| `--cdk-json-override` | A JSON object merged into `cdk/cdk.json` before the deployment; it wins over the values in the file. Any [parameter](#parameters) can be set this way. | `{}` |

> [!IMPORTANT]
> The IPv4 and IPv6 lists are separate: restricting only `--ipv4-ranges` leaves every IPv6 address allowed, so also pass `--ipv6-ranges` or `--disable-ipv6`. These lists cover the web app and Cognito only; published APIs use `publishedApiAllowedIpV4AddressRanges` and `publishedApiAllowedIpV6AddressRanges`, which you can set with `--cdk-json-override`.

CodeBuild has no `cdk/cdk.context.json`, so values that you would keep there (for example `alarmEmail` or `defaultChatSearchEngine`) must be passed with `--cdk-json-override` on every run, or committed in your fork. Example:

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

### First sign-in

![](./docs/imgs/signin.png)

Self sign-up is off by default, so create the first user and make them an administrator. The user pool ID is the `AuthUserPoolId...` output of `BedrockChatStack` in the deployment Region; Cognito emails a temporary password.

```sh
aws cognito-idp admin-create-user --user-pool-id <user-pool-id> --username user@example.com \
  --desired-delivery-mediums EMAIL --user-attributes Name=email,Value=user@example.com Name=email_verified,Value=true
aws cognito-idp admin-add-user-to-group --user-pool-id <user-pool-id> --username user@example.com --group-name Admin
```

Add users who may create bots to `CreatingBotAllowed`, and users who may publish APIs to `PublishAllowed`.

## Deploy using CDK

This path runs the CDK from your machine instead of CodeBuild.

1. Clone the repository and install the CDK dependencies:

   ```sh
   git clone https://github.com/bits-bytes-nn/bedrock-chat.git
   cd bedrock-chat/cdk
   npm ci
   ```

2. Set the deployment's values ([Defining Parameters](#defining-parameters)). At least choose `bedrockRegion` if it is not `us-east-1`, for example in `cdk/cdk.context.json`:

   ```json
   { "bedrockRegion": "us-west-2", "alarmEmail": "ops@example.com" }
   ```

3. Bootstrap the CDK once. Without arguments, `cdk bootstrap` bootstraps every account and Region that the app's stacks use (the deployment Region, `bedrockRegion` and `us-east-1` when the frontend web ACL is created):

   ```sh
   npx cdk bootstrap
   ```

4. Deploy all stacks:

   ```sh
   npx cdk deploy --require-approval never --all
   ```

The outputs include the web app URL in `BedrockChatStack.FrontendURL`:

```
Outputs:
BedrockChatStack.AuthUserPoolClientIdXXXXX = xxxxxxx
BedrockChatStack.AuthUserPoolIdXXXXXX = ap-northeast-1_XXXX
BedrockChatStack.BackendApiBackendApiUrlXXXXX = https://xxxxx.execute-api.ap-northeast-1.amazonaws.com
BedrockChatStack.FrontendURL = https://xxxxx.cloudfront.net
```

Then create the first user as in [First sign-in](#first-sign-in).

> [!Important]
> CDK bootstrapping and asset bundling can fail if the local disk is nearly full. Expand the volume before deploying.

### Defining Parameters

The parameters are validated in [`cdk/lib/utils/parameter-models.ts`](./cdk/lib/utils/parameter-models.ts), which also holds their defaults. They come from one of two sources:

**CDK context** (used when `cdk/parameter.ts` defines no `default` environment):

- [`cdk/cdk.json`](./cdk/cdk.json) (in Git) holds the shared defaults of most parameters.
- `cdk/cdk.context.json` (ignored by Git) holds the values of one deployment. It applies only to keys that `cdk.json` does not define, which is why `cdk.json` leaves out `bedrockRegion`, `webSearchRegion`, `enableBotStore`, `defaultChatSearchEngine`, `alarmEmail` and `dailyChatCostAlarmUsd`. To change a key that `cdk.json` defines, edit `cdk.json` or use `-c`.
- `-c key=value` on the command line overrides both files for that deployment only, for example `npx cdk deploy --all -c bedrockRegion=ap-northeast-2`. Strings, numbers and `true`/`false` work with `-c`; set lists and objects in a file.

The CDK also caches lookups in `cdk.context.json`. Do not run `cdk context --clear` or `--reset`: the deployment's values would go back to the defaults on the next deploy.

**`cdk/parameter.ts`** (type-checked):

```typescript
bedrockChatParams.set("default", {
  bedrockRegion: "us-east-1",
  allowedIpV4AddressRanges: ["192.168.0.0/16"],
  allowedIpV6AddressRanges: [],
  globalAvailableModels: ["claude-v5.5-sonnet", "claude-v5.5-haiku"],
});
```

> [!WARNING]
> A `default` entry in `parameter.ts` replaces every value from `cdk.json`, `cdk.context.json` and `-c`, including IP restrictions; parameters it leaves out get the schema defaults. Put all of the deployment's settings into it, or keep using the context files.

### Deploying Multiple Environments

Environments other than `default` are defined in `cdk/parameter.ts` and selected with `-c envName=<name>` (a letter followed by letters and digits, up to 10 characters):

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
npx cdk deploy --all -c envName=dev   # the dev environment
npx cdk deploy --all                  # the default environment
```

- The stacks of a named environment are prefixed with its name: `dev-BedrockChatStack`, `dev-BedrockRegionResourcesStack`, `dev-FrontendWafStack` and `dev-BrChatSharedKbStack`. The default environment keeps the unprefixed names. Bot knowledge base stacks (`BrChatKbStack*`) and published API stacks (`ApiPublishmentStack*`) have no prefix.
- Some resource names carry the prefix too (for example the `dev_ddb_export` table and the `dev-FrontendWebAcl` web ACL); the rest are isolated by their stacks.
- `-c envName` fails for an environment that `parameter.ts` does not define.
- Every resource is tagged with `Project` (`bedrock-chat`), `Stage` and `ManagedBy` (`cdk`). The stage of the default environment is `prod`; a named environment's stage is its name. Alarm names and the dashboard name contain the stage, so do not deploy the default environment and an environment named `prod` to the same account and Region.

### Deploying with scripts/deploy.py

[`scripts/deploy.py`](./scripts/deploy.py) is a checked deployment for operators who deploy from a CI-tested branch:

```sh
scripts/deploy.py --profile <profile> --region <region> [--branch v3] [--env-name <name>] \
  [--ci github|none] [--allow-unwatched] [--yes]
```

It refuses to deploy unless the working tree is clean, HEAD equals `origin/<branch>`, every CI check of HEAD (and of the pull request merged as HEAD) passed with `ci-ok` among them (`--ci none` skips this for CI other than this repository's GitHub workflow), and the alarm topic has a confirmed subscriber (set `alarmEmail` and confirm the email; `--allow-unwatched` skips this, and a first deployment, whose topic does not exist yet, skips it by itself). It then shows `cdk diff`, asks for confirmation, deploys, and writes a release record to the SSM parameter `/ops/bedrock-chat/<stage>/release`. It needs Python 3 and the AWS CLI, and with `--ci github` the GitHub CLI (`gh`) signed in to the repository. Details are in the [administrator guide](./docs/ADMINISTRATOR.md#deploying).

### Checking a deployment

[`tools/e2e`](./tools/e2e/README.md) runs end-to-end checks (smoke, ux, instructions, history, eval, search-off) against a deployment as a temporary Cognito user, which is deleted afterwards. They call Bedrock and write to the deployment, so run them only where you may test.

## Configuration

### Parameters

Defaults come from `cdk/cdk.json` or, for the keys it does not define, from `parameter-models.ts`.

| Parameter | Default | Description |
|---|---|---|
| `bedrockRegion` | `us-east-1` | Region of the models, knowledge bases, guardrails and Transcribe. |
| `webSearchRegion` | `""` (= `bedrockRegion`) | Region of AgentCore Web Search. |
| `enableBedrockGlobalInference` | `true` | Use global cross-Region inference profiles. |
| `enableBedrockCrossRegionInference` | `true` | Use geographic cross-Region inference profiles. |
| `globalAvailableModels` | `[]` (all) | Model IDs that users can choose. |
| `defaultModel` | `""` (= `claude-v5.5-sonnet`, else the first offered model) | Model preselected for new chats. |
| `titleModel` | `""` (empty: the `defaultModel` setting if any, then `claude-v5.5-haiku`, else the cheapest model users can choose) | Model for conversation titles and search result summaries. |
| `defaultChatSearchEngine` | `""` (off) | Internet search of chats without a bot. |
| `selfSignUpEnabled` | `false` | Allow self sign-up. |
| `allowedSignUpEmailDomains` | `[]` | Email domains allowed to sign up. |
| `autoJoinUserGroups` | `[]` | Groups that new users join. |
| `identityProviders` | `[]` | External identity providers. |
| `userPoolDomainPrefix` | `""` | Cognito domain prefix for external identity providers. |
| `tokenValidMinutes` | `30` | Validity of the Cognito ID token, in minutes. |
| `allowedIpV4AddressRanges` | all | Allowed IPv4 ranges of the web app and Cognito. |
| `allowedIpV6AddressRanges` | all | Allowed IPv6 ranges of the web app and Cognito. |
| `publishedApiAllowedIpV4AddressRanges` | all | Allowed IPv4 ranges of published APIs. |
| `publishedApiAllowedIpV6AddressRanges` | all | Allowed IPv6 ranges of published APIs. |
| `allowedCountries` | `[]` | ISO 3166-1 alpha-2 country codes allowed by CloudFront. |
| `enableFrontendWaf` | `true` | Create the CloudFront web ACL in `us-east-1` when the IP lists restrict addresses. |
| `enableFrontendIpv6` | `true` | Serve the web app over IPv6. |
| `alternateDomainName` | `""` | Custom domain of the web app. |
| `hostedZoneId` | `""` | Route 53 hosted zone of the custom domain. |
| `logoPath` | `""` | Logo at the top of the navigation drawer. |
| `enableRagReplicas` | `true` | Standby replicas for the knowledge base collections. |
| `enableBotStore` | `true` | Bot store with bot and conversation search. |
| `enableBotStoreReplicas` | `false` | Standby replicas for the bot store collection. |
| `botStoreLanguage` | `en` | Analyzer language of the bot store. |
| `enableLambdaSnapStart` | `true` | Lambda SnapStart for the Python functions. |
| `maxDedicatedKnowledgeBasesPerUser` | `2` | Bots with a dedicated knowledge base per user; 0 is no limit. |
| `usageAnalysisRetentionDays` | `90` | Days to keep usage analysis exports and Athena results. |
| `apiThrottleRateLimit` | `500` | Requests per second of the HTTP and WebSocket APIs. |
| `apiThrottleBurstLimit` | `1000` | Burst of the HTTP and WebSocket APIs. |
| `alarmEmail` | `""` | Email address subscribed to the alarm topic. |
| `dailyChatCostAlarmUsd` | `100` | Daily chat cost alarm threshold in USD; 0 turns it off. |
| `devAccessIamRoleArn` | `""` | IAM role given data access to the bot store collection, for development. |

### Disable self sign up

Self sign-up is disabled by default: administrators create users in the Cognito user pool, and the sign-in page has no sign-up tab. To let anyone who can reach the URL create an account, set `selfSignUpEnabled` to `true`, and also restrict IP addresses and email domains. With an [external identity provider](#external-identity-provider), the value is ignored, but anyone the provider accepts can sign in.

### Restrict Domains for Sign-Up Email Addresses

To allow sign-ups only from specific domains, list them in `allowedSignUpEmailDomains`:

```json
"allowedSignUpEmailDomains": ["example.com"]
```

### External Identity Provider

[Google](./docs/idp/SET_UP_GOOGLE.md) and [custom OIDC providers](./docs/idp/SET_UP_CUSTOM_OIDC.md) are supported through `identityProviders` and `userPoolDomainPrefix`.

> [!Important]
> The provider decides who can sign in: every account it authenticates gets a user, which also joins the groups in `autoJoinUserGroups`. Restrict the provider (for example, an internal Google OAuth app) or set [`allowedSignUpEmailDomains`](#restrict-domains-for-sign-up-email-addresses).

### Add new users to groups automatically

The user pool has these groups:

- [`Admin`](./docs/ADMINISTRATOR.md): administrative features.
- [`CreatingBotAllowed`](#bot-personalization--bot-store): create bots.
- [`PublishAllowed`](./docs/PUBLISH_API.md): publish bots as APIs.

New users join no group by default, because members of `CreatingBotAllowed` can create bots with dedicated knowledge bases, which cost money ([limit](#limit-dedicated-knowledge-bases)). Add users to groups in Cognito, or list the groups that every new user joins:

```json
"autoJoinUserGroups": ["CreatingBotAllowed"]
```

### IP address restrictions

`allowedIpV4AddressRanges` and `allowedIpV6AddressRanges` restrict the web app (CloudFront) and Cognito with AWS WAF. Lists that together allow every IPv4 and every IPv6 address (the default) create no web ACL, since such an ACL would block nothing and cost a monthly fee. An empty `allowedIpV6AddressRanges` blocks every IPv6 address and turns IPv6 off on CloudFront, so IPv6 clients connect over IPv4.

Published APIs have their own lists, `publishedApiAllowedIpV4AddressRanges` and `publishedApiAllowedIpV6AddressRanges`.

### Optional Frontend WAF

A web ACL for CloudFront must be created in `us-east-1`. Where policies forbid resources outside the primary Region, set `enableFrontendWaf` to `false`: CloudFront is then deployed without a web ACL, so the IP restrictions do not apply at the edge. The Cognito and published API web ACLs (regional) are not affected.

```json
"enableFrontendWaf": false
```

### Configure allowed countries (geo restriction)

`allowedCountries` takes [ISO 3166-1 alpha-2 country codes](https://en.wikipedia.org/wiki/List_of_ISO_3166_country_codes); CloudFront denies requests from other countries. For example, to allow only New Zealand and Australia:

```json
"allowedCountries": ["NZ", "AU"]
```

### Disable IPv6 support

The web app is served over IPv4 and IPv6 by default. To serve it over IPv4 only, set:

```json
"enableFrontendIpv6": false
```

### Configure Custom Domain

Set a custom domain for CloudFront:

```json
"alternateDomainName": "chat.example.com",
"hostedZoneId": "Z0123456789ABCDEF"
```

The deployment then creates an ACM certificate with DNS validation in `us-east-1`, creates the DNS records in the Route 53 hosted zone and configures CloudFront to use the domain. The domain must be managed by Route 53 in the same AWS account.

### Logo

`logoPath` is a path under `frontend/public` (or an `https://` URL) of the image at the top of the navigation drawer.

### Configure Default Models

The model IDs are the keys of `MODELS` in [`backend/app/model_registry.py`](./backend/app/model_registry.py).

- `globalAvailableModels`: the models that users can choose in chats and bots. Empty (the default) offers every model. Either way, models that Bedrock does not offer in `bedrockRegion` are hidden; retired or unknown IDs are ignored.
- `defaultModel`: the model preselected when a user starts a new chat. Empty means `claude-v5.5-sonnet`. A model that the deployment does not offer (not in `globalAvailableModels`, or not in `bedrockRegion`) is skipped, down to the first offered model.
- `titleModel`: the model that writes conversation titles and summarizes internet search results. Set, it is used when `bedrockRegion` offers it, even if it is not in `globalAvailableModels` (titles are backend calls). Empty, or not offered, means the `defaultModel` setting, then `claude-v5.5-haiku`, among the models users can choose, else the cheapest of those. A small, inexpensive model is enough.

```json
"globalAvailableModels": ["claude-v5.5-sonnet", "claude-v5.5-haiku", "amazon-nova-pro", "gpt-6.1-terra"],
"defaultModel": "claude-v5.5-sonnet",
"titleModel": "claude-v5.5-haiku"
```

Set these if your account cannot use the default models, or to offer a different set.

### Cross-region and Global inference

[Cross-Region and global inference](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html) let Bedrock route requests across Regions for throughput. Global inference routes them anywhere in the world; cross-Region inference stays within a geography (for example, the US). Because service control policies may block either one, they are configured separately. Both are on by default:

```json
"enableBedrockGlobalInference": false,
"enableBedrockCrossRegionInference": false
```

Turning off global inference also removes the Claude Haiku parsing models for new bots ([Knowledge base parsing](#knowledge-base-parsing)).

### Internet Search in Chats Without a Bot

Chats without a bot have no tools by default. Set `defaultChatSearchEngine` to give them the internet search tool with one engine for the whole deployment: `duckduckgo` or `agentcore` (no API key), or `tavily`, `brave` or `firecrawl`. `cdk.json` does not define this key, so set it in `cdk/cdk.context.json`, `parameter.ts` or with `-c defaultChatSearchEngine=tavily`; with `bin.sh`, pass it in `--cdk-json-override` on every run. A deployment without the value turns the search off and deletes the secret with the key.

For an engine with an API key, the stack creates an empty secret and shows its name in the output `DefaultChatSearchApiKeySecretName`. Put the key in after the deployment; later deployments keep it. Write the key to a file rather than the command line, so that it stays out of the shell history:

```bash
# key.json contains {"api_key": "<your API key>"}
aws secretsmanager put-secret-value --secret-id <DefaultChatSearchApiKeySecretName> --secret-string file://key.json
rm key.json
```

Until the key is set, searches fail and the model answers without them. Changing the engine replaces the secret, so put the key of the new engine in again. Models without tool use get no search. Answers of chats without a bot do not cite their sources inline, except with `agentcore`; the search results are shown with the answer.

[AgentCore Web Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html) (`agentcore`) is authorized with IAM and billed to the AWS account per query ([AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/)). It is offered in fewer Regions than Bedrock models: when `bedrockRegion` does not have it, set `webSearchRegion` to a Region that does (the search query then leaves `bedrockRegion`). Like `defaultChatSearchEngine`, `webSearchRegion` is not in `cdk.json`. Bots can choose this engine too, so the chat handlers can always call it in that Region. It takes no locale, and a time limit keeps only pages with a publication date. Its terms require showing the sources of the results with an answer that uses them, so such answers cite their sources whatever the bot's setting, and a client of a published API must show the sources in `thinkingLog` too.

### Alarms and API Throttling

CloudWatch alarms notify an SNS topic (stack output `AlarmTopicArnExport`) on failure and again on recovery. They are named `bedrock-chat-<stage>-<condition>`, for example `bedrock-chat-prod-chat-errors` ([stage](#deploying-multiple-environments)). They go off when:

- the HTTP API answers with a server error (5xx);
- generating a chat answer fails;
- the WebSocket chat Lambda fails, for example with a timeout or out of memory;
- the WebSocket connection authorizer fails, which rejects every chat connection;
- Lambda concurrency limits throttle chat requests (not the API Gateway 429 responses caused by `apiThrottleRateLimit`);
- the knowledge sync state machine fails, times out or is aborted, or a bot's knowledge sync fails;
- recording a knowledge sync result fails. A bot may then stay `QUEUED` or `RUNNING`, or the knowledge base stack of a bot deleted during its sync may be left behind; look for `BrChatKbStack*` stacks without a bot;
- the resources of a deleted bot could not be removed ([recovery](./docs/ADMINISTRATOR.md#bot-removal-recovery));
- the hourly conversation export for usage analysis fails;
- updating the usage counts of bots fails (the answers are still saved);
- an internet search fails, for example for an exhausted search plan, a rejected API key or a `webSearchRegion` without AgentCore Web Search (the answer goes on without the search);
- a day of chat answers costs at least `dailyChatCostAlarmUsd` (default 100 USD; 0 turns it off). The cost is computed with the model prices in the backend and includes published APIs and AgentCore Web Search queries at their list price;
- a published API fails to answer or its Lambda functions fail. These alarms are in each `ApiPublishmentStack*` stack ([API publication](./docs/PUBLISH_API.md#architecture)).

Error alarms go off on a single failure in their period (5 minutes, or an hour for bot usage updates and internet searches). Set `alarmEmail` to subscribe an email address; AWS sends a confirmation email first. To recover a bot from a failed or stuck sync, see [Knowledge sync recovery](./docs/ADMINISTRATOR.md#knowledge-sync-recovery).

The CloudWatch dashboard `bedrock-chat-<stage>-<region>` (stack output `MonitoringDashboardName…`) shows the alarms, the daily cost by component (metric `CostUSD` in the `Ops` namespace), the chat handler, answers by model, the HTTP API and knowledge syncs. The Lambda functions write JSON logs; the answer metrics are described in [Answer metrics](./docs/ADMINISTRATOR.md#answer-metrics).

The HTTP and WebSocket APIs are limited to `apiThrottleRateLimit` requests per second (default 500) with a burst of `apiThrottleBurstLimit` (default 1000); raise them for large deployments. Published APIs have their own usage plan, 10 requests per second with a burst of 20 unless the publisher sets other values.

Where to keep `alarmEmail` depends on where the parameters come from:

- `cdk.json` and context: in `cdk/cdk.context.json`, for example `{"alarmEmail": "ops@example.com"}`.
- `parameter.ts`: in the environment's entry.
- `bin.sh`: in `--cdk-json-override` on every run, or committed in your fork.

A value given only with `-c` or `--cdk-json-override` applies to that deployment; deploying again without it removes the email subscription.

### Limit dedicated knowledge bases

Each bot with its own (dedicated) knowledge base has an OpenSearch Serverless collection that is billed while the bot exists. `maxDedicatedKnowledgeBasesPerUser` (default 2) limits how many such bots a user can own; 0 removes the limit, and administrators are not limited. Bots that use a shared or an existing knowledge base do not count.

```json
"maxDedicatedKnowledgeBasesPerUser": 2
```

### Configure RAG Replicas

`enableRagReplicas` (default `true`) turns on standby replicas for the OpenSearch Serverless collections of the knowledge bases. `true` improves availability for production at a higher cost; `false` lowers the cost for development and testing. It applies to the whole deployment, not to individual bots. OpenSearch Serverless scales its capacity units (OCUs) with the workload; see [OpenSearch Serverless pricing](https://aws.amazon.com/opensearch-service/pricing/).

### Configure Bot Store

The bot store lets users find shared bots and search their conversations.

```json
"enableBotStore": true,
"enableBotStoreReplicas": false,
"botStoreLanguage": "en"
```

- `enableBotStore` (default `true`; not in `cdk.json`, so set it in `cdk/cdk.context.json`, `parameter.ts` or `-c`): the bot store runs an OpenSearch Serverless collection and two OpenSearch Ingestion pipelines continuously, which cost money even when idle. With `false`, these resources are not created, the Discover page has no bot search, and the history page filters titles instead of searching conversations; bots are still shared by link. Turning it on again rebuilds the index from DynamoDB.
- `botStoreLanguage` (default `en`): the language that bots are indexed and searched in. One of `en`, `de`, `fr`, `es`, `ja`, `ko`, `zhhans`, `zhhant`, `it`, `nb`, `th`, `id`, `ms`.
- `enableBotStoreReplicas` (default `false`): standby replicas for the bot store collection. It cannot be changed after the collection is created.

### Usage analysis retention

The DynamoDB exports used for [usage analysis](./docs/ADMINISTRATOR.md#notes) and the Athena query results are deleted after `usageAnalysisRetentionDays` (default 90). The exports contain conversation text, including deleted conversations.

```json
"usageAnalysisRetentionDays": 90
```

### Lambda SnapStart

[Lambda SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html) shortens cold starts. For Python functions it is [charged by cache size](https://aws.amazon.com/lambda/pricing/#SnapStart_Pricing) and [not available in every Region](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html#snapstart-supported-regions). It is on by default in `cdk.json` (off with `bin.sh` unless you pass `--enable-lambda-snapstart`). To turn it off:

```json
"enableLambdaSnapStart": false
```

## Upgrading an Existing Deployment

`npx cdk deploy --all` (or `bin.sh`, or `scripts/deploy.py`) with the same parameters updates a deployment in place. Read [Upgrading](./docs/ADMINISTRATOR.md#upgrading) in the administrator guide and [CHANGELOG.md](./CHANGELOG.md) first. When you upgrade from upstream or an older version of this fork, check these points:

- **Values in `cdk.context.json`**: `cdk.json` wins over `cdk.context.json` for the keys it defines (for example `defaultModel`, `titleModel`, `logoPath`, `maxDedicatedKnowledgeBasesPerUser`, `usageAnalysisRetentionDays`, `apiThrottleRateLimit` and `apiThrottleBurstLimit`), so values for those keys in `cdk.context.json` are ignored. Keys that `cdk.json` does not define (`bedrockRegion`, `enableBotStore`, `dailyChatCostAlarmUsd` and the others listed in [Defining Parameters](#defining-parameters)) get their schema defaults unless you set them in `cdk.context.json` or with `-c`.
- **Shared knowledge bases of named environments**: each environment other than `default` has its own shared knowledge base stack, `<envPrefix>-BrChatSharedKbStack`, in `bedrockRegion`. Bots of a named environment that used `BrChatSharedKbStack` keep its knowledge base IDs until they sync again. To move them, set `SyncStatus='QUEUED'` on those bots and start the state machine, as in [Multi-Tenant Usage of Knowledge Base](#multi-tenant-usage-of-knowledge-base). Delete the old `BrChatSharedKbStack` only if no `default` environment is deployed in the same account and Bedrock Region and no bot of any environment (bot table output `BotTableNameV3`) has a `BedrockKnowledgeBase.knowledge_base_id` equal to one of the stack's `KnowledgeBaseId*` outputs.
- **Frontend WAF of allow-all lists**: IP lists that allow every address create no frontend or Cognito web ACL. A `FrontendWafStack` left in `us-east-1` from an earlier deployment is not removed by `cdk deploy --all`; delete it in CloudFormation after the deployment.
- **Published APIs** keep the code and settings they were published with. Publish them again after upgrading.

## Remove resources

1. Delete the resources that the application created at runtime, because they keep billing and `cdk destroy` does not know about them: delete every bot with a knowledge base and every published API in the app, or delete their stacks in [CloudFormation](https://console.aws.amazon.com/cloudformation/home) (`BrChatKbStack*` in `bedrockRegion`, `ApiPublishmentStack*` in the deployment Region). Also delete `BrChatSharedKbStack` (`<envPrefix>-BrChatSharedKbStack` in a named environment) in `bedrockRegion`; deleting bots does not remove it. A named environment upgraded from an earlier version may also use `BrChatSharedKbStack`; see [Upgrading an Existing Deployment](#upgrading-an-existing-deployment).
2. Run `npx cdk destroy --all` in `cdk` (with `-c envName=<name>` for a named environment). Without the CDK, delete `BedrockChatStack`, `BedrockRegionResourcesStack` and, if present, `FrontendWafStack` in `us-east-1` (prefixed with `<envPrefix>-` in a named environment).
3. The conversation and bot tables, the Cognito user pool, the document bucket and the large message bucket are retained so that user data is not lost. To delete them too, turn off deletion protection on the tables and the user pool, empty the buckets, and delete them in the console or with the AWS CLI.

To delete the data of a single user instead, see [Deleting a user's data](./docs/ADMINISTRATOR.md#deleting-a-users-data).

## Further documentation

- [ADMINISTRATOR.md](./docs/ADMINISTRATOR.md): administrative features, usage analysis, deploying, upgrading, recovery runbooks and deleting user data.
- [AGENT.md](./docs/AGENT.md): agents, tools and how to write your own tools.
- [PUBLISH_API.md](./docs/PUBLISH_API.md): publishing bots as APIs.
- [LOCAL_DEVELOPMENT.md](./docs/LOCAL_DEVELOPMENT.md): running the backend and frontend locally, tests and hooks.
- [tools/e2e/README.md](./tools/e2e/README.md): end-to-end checks of a deployment.
- [CHANGELOG.md](./CHANGELOG.md): changes of this fork by month.
- [docs/decisions.md](./docs/decisions.md): measured results and operator decisions, with their reasons.
- [Migration guides](./docs/migration/V2_TO_V3.md) from earlier major versions.
- The upstream [workshop](https://catalog.us-east-1.prod.workshops.aws/workshops/4bf8d30b-f7c9-440a-a853-9394a41909d2/en-US) describes the upstream project.

### Local Development

See [LOCAL_DEVELOPMENT.md](./docs/LOCAL_DEVELOPMENT.md).

### Contribution

Bug fixes, translations, features and [agent tools](./docs/AGENT.md#how-to-develop-your-own-tools) are welcome. For features and larger changes, open an issue to discuss the approach before a pull request. Read [Local Development](./docs/LOCAL_DEVELOPMENT.md) and [CONTRIBUTING](./CONTRIBUTING.md) first.

## Credits

Bedrock Chat was created by the maintainers and contributors of [aws-samples/bedrock-chat](https://github.com/aws-samples/bedrock-chat):

- Maintainers: [Takehiro Suzuki](https://github.com/statefb), [Yusuke Wada](https://github.com/wadabee), [Yukinobu Mine](https://github.com/Yukinobu-Mine)
- Significant contributors: [fsatsuki](https://github.com/fsatsuki), [k70suK3-k06a7ash1](https://github.com/k70suK3-k06a7ash1)

[![bedrock chat contributors](https://contrib.rocks/image?repo=aws-samples/bedrock-chat&max=1000)](https://github.com/aws-samples/bedrock-chat/graphs/contributors)

## License

This library is licensed under the MIT-0 License. See [the LICENSE file](./LICENSE).
