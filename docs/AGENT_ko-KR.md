# 에이전트와 도구

## 에이전트 동작 방식

도구를 켠 봇은 에이전트로 답합니다. 모델이 호출할 도구를 정하고, 결과를 읽고, 답할 수 있을 때까지 이를 반복합니다([ReAct](https://www.promptingguide.ai/techniques/react) 방식). 에이전트는 Amazon Bedrock 위에서 [Strands Agents](https://strandsagents.com/)로 구현되어 있으며 코드는 [backend/app/strands_integration](../backend/app/strands_integration/)에 있습니다.

- `agent/factory.py`: Bedrock 모델, 봇의 도구·지시문·생성 파라미터·가드레일로 Strands `Agent`를 만듭니다.
- `chat_strands.py`: 답변 하나에 대해 에이전트를 실행하고 텍스트, 추론, 도구 호출과 도구 결과를 클라이언트로 스트리밍합니다.
- `utils.py`: 답변에 어떤 도구를 줄지 정합니다.

모든 답변에 적용되는 동작은 다음과 같습니다.

- **도구 사용 지원.** 도구 사용을 지원하는 모델(`backend/app/model_registry.py`의 `supports_tool_use`)에만 도구를 줍니다. 다른 모델에서는 봇이 도구 없이 답하며, 봇에 지식이 있으면 백엔드가 답변 전에 검색해 결과를 프롬프트에 넣습니다.
- **모델 호출 한도.** 답변 하나의 모델 호출은 최대 20회입니다(`handlers/model_call_limit.py`의 `MAX_MODEL_CALLS_PER_ANSWER`). 도구를 한 번 오갈 때마다 전체 컨텍스트를 다시 보내므로, 도구를 계속 호출하는 모델의 비용을 이 한도로 막습니다. 한도에 이르면 더 좁은 질문을 요청하는 안내로 답변을 끝내고 `ModelCallLimitReached` 지표를 기록합니다.
- **재시도.** Strands의 재시도는 꺼져 있습니다. Bedrock 클라이언트가 스트림 시작 전의 요청 제한과 일시적 오류를 재시도하고(botocore standard 모드, 최대 3회 시도), 첫 내용이 나오기 전에 `internalServerException`이나 `serviceUnavailableException`을 알린 스트림은 최대 두 번 다시 보냅니다(`backend/app/strands_integration/agent/factory.py`의 `StoppableBedrockModel`). 사용자에게 내용이 전달된 뒤 끊긴 스트림은 다시 보내지 않습니다.
- **컨텍스트.** 대화가 모델의 컨텍스트 길이를 넘어도 오래된 메시지를 버리지 않고, 오류 코드 `input_too_long`으로 답변이 실패합니다.

## 봇의 도구

봇 소유자는 봇 편집 화면의 **에이전트** 섹션에서 도구를 켭니다. 새 봇에는 도구가 없습니다. 도구 목록은 `GET /bot/{bot_id}/agent/available-tools`에서 가져옵니다.

![](./imgs/agent_tools.png)

| 도구(모델이 보는 이름) | 켜는 방법 | 설정 |
|---|---|---|
| 인터넷 검색(`internet_search`) | 에이전트 섹션의 토글 | 검색 엔진. API 키가 필요한 엔진은 키와 최대 결과 수 |
| Bedrock Agent(`bedrock_agent`) | 에이전트 섹션의 토글 | 기존 [Amazon Bedrock 에이전트](https://aws.amazon.com/bedrock/agents/)의 에이전트 ID와 별칭 ID |
| 지식 검색(`knowledge_base_tool`) | 봇에 지식이 있으면 자동으로 추가 | 없음 |

### 인터넷 검색

모델은 `query`, `locale`(`{언어}-{국가}`, 기본값 `en-us`), `time_limit`(`d`, `w`, `m`, `y`. 비우면 날짜 없는 페이지를 포함한 모든 결과)을 넘깁니다. 검색 결과는 `content`, `source_name`, `source_link`를 가진 JSON 항목으로 돌아가며, `http`·`https`가 아닌 링크는 제외됩니다.

| 엔진 | 값 | API 키 | 검색당 결과 수 | 비고 |
|---|---|---|---|---|
| DuckDuckGo | `duckduckgo` | 불필요 | 20 | 결과 요약문을 사용합니다. 요청 한도가 낮아 시험용입니다. |
| [AgentCore Web Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html) | `agentcore` | 불필요(IAM) | 10 | 페이지마다 본문 발췌를 돌려줍니다. 질의 수에 따라 AWS 계정에 과금됩니다. 배포의 `webSearchRegion`(기본값 `bedrockRegion`)에서 실행됩니다. 질의는 200자까지이고, locale은 무시하며, 기간을 지정하면 게시일이 없는 페이지는 빠집니다. 답변은 항상 출처를 인용합니다([인용](#인용) 참고). |
| [Tavily](https://www.tavily.com/) | `tavily` | 필요 | 1-20(기본값 10) | 질의와 관련된 페이지 내용을 돌려줍니다. |
| [Brave Search](https://brave.com/search/api/) | `brave` | 필요 | 1-20(기본값 10) | 결과 요약문을 사용합니다. locale의 국가를 Brave에 넘깁니다. |
| [Firecrawl](https://www.firecrawl.dev/) | `firecrawl` | 필요 | 1-100(기본값 10) | 결과 페이지를 수집해 제목 생성 모델(`TITLE_MODEL`)로 하나씩 요약하므로 검색마다 모델 호출이 늘어납니다. |

Tavily, Brave, Firecrawl API 호출은 HTTP 429와 5xx에 대해 최대 3회까지 시도하며, `Retry-After`가 5초 이하이면 그만큼 기다립니다. 시간 초과는 재시도하지 않습니다. 검색에 실패하면 엔진과 상태만 적은 오류를 모델에 돌려주므로 모델이 사용자에게 이유를 알릴 수 있고, `InternetSearchFailures` 지표에 집계됩니다. 이 알람은 1시간에 한 번이라도 실패하면 울립니다(`cdk/lib/constructs/monitoring.ts`). AgentCore Web Search가 잘못된 질의로 거부한 경우는 집계하지 않습니다.

**API 키.** 봇 소유자의 키는 AWS Secrets Manager에 `<엔진>/<사용자 ID>/<봇 ID>`로 저장되고, 봇에는 시크릿 ARN만 남습니다. 엔진마다 시크릿이 따로 있어 엔진을 바꾸면 새 엔진의 키를 다시 입력해야 하며, 봇을 저장한 뒤 이전 엔진의 시크릿을 삭제합니다. 봇을 삭제하면 그 봇의 시크릿도 삭제됩니다.

**봇 없는 대화**에는 도구가 없습니다. 배포에서 `defaultChatSearchEngine`을 설정하면 그 엔진의 인터넷 검색 도구를 쓰며, 키는 스택 출력 `DefaultChatSearchApiKeySecretName`이 가리키는 시크릿에 넣습니다([설정 방법](./README_ko-KR.md#봇-없는-채팅의-인터넷-검색)).

![](./imgs/agent1.png)
![](./imgs/agent2.png)

### Bedrock Agent

모델의 질의를 Amazon Bedrock 에이전트에 보내고, 호출마다 새 세션을 열어 에이전트의 답변과 추적 정보를 돌려줍니다. 에이전트는 Amazon Bedrock에서 먼저 만들어 둡니다. Bedrock에 등록한 에이전트 설명이 도구 설명이 되며, 모델은 이 설명을 보고 언제 호출할지 판단합니다.

에이전트는 애플리케이션의 역할로 호출되므로 봇에 Bedrock 에이전트를 추가하거나 다른 에이전트 ID로 바꾸는 일은 관리자(`Admin` 그룹)만 할 수 있습니다. 다른 소유자는 봇에 이미 연결된 에이전트를 그대로 유지할 수 있습니다.

![](./imgs/bedrock_agent_tool.png)

### 지식 검색

지식(업로드한 파일, URL, 사이트맵, S3 데이터 소스 또는 기존 지식 기반)이 있는 봇은 지식 기반을 검색하는 `knowledge_base_tool`을 받고, 문서가 다룰 수 있는 질문에는 답하기 전에 검색하라는 지시문이 추가됩니다. 다음 두 경우에는 도구 대신 답변 전에 검색해 결과를 프롬프트에 넣습니다. 도구 사용을 지원하지 않는 모델, 그리고 가드레일로 근거성(grounding)이나 관련성을 검사하는 봇입니다. 이 검사는 답변을 검색한 구절과 비교하기 때문입니다.

## 인용

봇 설정 **검색된 컨텍스트 인용**을 켜면 답변이 사용한 도구 결과를 인용합니다. 각 결과에 출처 ID(`<도구 사용 ID>@<순위>`)가 붙고, 모델은 본문에 `[^<출처 ID>]`로 인용하며, 앱은 인용마다 결과의 출처를 연결합니다. 끄면 결과를 ID 없이 모델에 넘기고 답변 본문에 인용을 넣지 않습니다.

AgentCore Web Search를 쓸 수 있는 답변은 설정과 관계없이 항상 인용합니다. 답변에 쓴 결과의 출처를 표시하는 것이 이용 약관의 조건이기 때문입니다. [게시된 API](./PUBLISH_API_ko-KR.md)의 클라이언트도 이 출처를 표시해야 하며, 출처는 답변의 `thinkingLog`에 있습니다.

봇 없는 대화는 `agentcore`를 쓸 때만 본문에 인용합니다. 다른 엔진에서는 검색 결과를 답변과 함께 보여 줍니다.

## 도구 직접 개발하기

도구는 Strands의 [`@tool` 데코레이터](https://strandsagents.com/latest/documentation/docs/user-guide/concepts/tools/python-tools/)를 붙인 Python 함수입니다. Strands는 함수 이름, docstring, 타입 힌트로 도구 명세를 만들고, 모델은 이를 읽고 도구를 언제 어떻게 호출할지 정합니다. 따라서 목적과 각 파라미터를 정확하게 설명하세요. docstring의 첫 줄은 봇 편집 화면에 보이는 설명으로도 쓰입니다.

도구에서 봇 설정을 쓰려면 봇을 캡처하는 팩토리에서 도구를 만듭니다.

```python
import logging

from app.repositories.models.custom_bot import BotModel
from strands import tool
from strands.types.tools import AgentTool as StrandsAgentTool

logger = logging.getLogger(__name__)


def create_bmi_tool(bot: BotModel | None) -> StrandsAgentTool:
    """Create the BMI tool for a bot (None when only the tool list is needed)."""

    @tool
    def calculate_bmi(height: float, weight: float) -> dict:
        """
        Calculate the Body Mass Index (BMI) from height and weight.

        Args:
            height: Height in centimeters, for example 170.0
            weight: Weight in kilograms, for example 70.0

        Returns:
            dict: The BMI and its category
        """
        if height <= 0 or weight <= 0:
            return {
                "status": "error",
                "content": [{"text": "Height and weight must be positive."}],
            }
        bmi = round(weight / (height / 100) ** 2, 1)
        return {"status": "success", "content": [{"json": {"bmi": bmi}}]}

    return calculate_bmi
```

도구는 `status`(`"success"` 또는 `"error"`)와 `content`(`{"text": ...}` 또는 `{"json": {...}}` 항목의 목록)를 가진 딕셔너리를 반환합니다. 도구 사용 ID는 Strands가 채웁니다. 항목 하나가 답변의 출처 하나가 됩니다. 인용할 결과는 기본 도구처럼 `content`(텍스트), `source_name`, `source_link`를 가진 JSON 항목으로 반환하세요. 예외 메시지에는 내부 리소스 이름이 들어갈 수 있으므로 오류는 고정된 문구로 반환합니다.

전체 예제는 [examples/agents/tools/bmi](../examples/agents/tools/bmi/)에 있습니다.

도구를 추가하는 순서는 다음과 같습니다.

1. 모듈을 [backend/app/strands_integration/tools/](../backend/app/strands_integration/tools/)에 둡니다.
2. [backend/app/strands_integration/utils.py](../backend/app/strands_integration/utils.py)의 `_tool_factories`에 도구 이름을 키로 팩토리를 추가합니다. 팩토리는 도구 목록을 만들 때 `None`으로, 도구를 켠 봇의 답변마다 그 봇으로 호출되므로 봇이 `None`일 때는 외부 서비스를 호출하지 마세요.
3. 도구가 다른 AWS 서비스를 호출하면 대화를 처리하는 역할, 즉 백엔드 API, WebSocket API, 게시된 API 핸들러의 역할에 권한을 추가합니다(`cdk/lib/utils/bedrock-policies.ts`의 `bedrockChatPolicyStatement`와 이를 쓰는 곳 참고).
4. 선택 사항: [frontend/src/i18n/en/index.ts](../frontend/src/i18n/en/index.ts)와 `frontend/src/i18n/`의 다른 언어 파일에서 `agent.tools.<도구 이름>` 아래에 사용자용 `name`과 `description`을 추가합니다. 없으면 편집 화면에 함수 이름과 docstring 첫 줄이 보입니다.
5. `npx cdk deploy --require-approval never --all`로 배포합니다. 게시된 API는 다시 게시하기 전까지 게시할 때의 코드를 그대로 씁니다([API 게시](./PUBLISH_API_ko-KR.md#게시된-api-업데이트)).
