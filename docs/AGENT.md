# Agents and tools

## How the agent works

A bot with tools answers as an agent: the model decides which tools to call, reads their results and repeats until it can answer (the [ReAct](https://www.promptingguide.ai/techniques/react) pattern). The agent is built with [Strands Agents](https://strandsagents.com/) on Amazon Bedrock, in [backend/app/strands_integration](../backend/app/strands_integration/):

- `agent/factory.py` creates a Strands `Agent` with a Bedrock model, the bot's tools, its instructions and its generation parameters and guardrail.
- `chat_strands.py` runs the agent for one answer and streams its text, reasoning, tool calls and tool results to the client.
- `utils.py` decides which tools an answer gets.

Behavior that applies to every answer:

- **Tool use support.** Tools are given only to models that support tool use (`supports_tool_use` in `backend/app/model_registry.py`). With other models a bot answers without tools; if it has knowledge, the backend retrieves from it before answering and puts the results in the prompt.
- **Model call limit.** One answer makes at most 20 model calls (`MAX_MODEL_CALLS_PER_ANSWER` in `handlers/model_call_limit.py`). Each tool round trip sends the whole context again, so the limit bounds the cost of a model that keeps calling tools. When it is reached, the answer ends with a note asking for a narrower question and the backend emits the `ModelCallLimitReached` metric.
- **Retries.** The Strands retry is off. The Bedrock client retries throttling and transient errors before the stream starts (botocore standard mode, 3 attempts), and a stream that reports `internalServerException` or `serviceUnavailableException` before its first content is sent again up to twice (`StoppableBedrockModel` in `backend/app/strands_integration/agent/factory.py`). A stream cut off after content reached the user is not sent again.
- **Context.** Older messages are not dropped when the conversation exceeds the model's context window; the answer fails with the error code `input_too_long` instead.

## Tools of a bot

The bot owner turns tools on in the **Agent** section of the bot editor. A new bot has no tools. The tool list comes from `GET /bot/{bot_id}/agent/available-tools`.

![](./imgs/agent_tools.png)

| Tool (name the model sees) | How it is turned on | Settings |
|---|---|---|
| Internet Search (`internet_search`) | Toggle in the Agent section | Search engine; for engines with an API key, the key and the maximum number of results |
| Bedrock Agent (`bedrock_agent`) | Toggle in the Agent section | Agent ID and alias ID of an existing [Amazon Bedrock agent](https://aws.amazon.com/bedrock/agents/) |
| Retrieve Knowledge (`knowledge_base_tool`) | Added automatically when the bot has knowledge | None |

### Internet Search

The model passes `query`, `locale` (`{language}-{country}`, default `en-us`) and `time_limit` (`d`, `w`, `m` or `y`; empty for all results, including pages without a date). Search results are returned as JSON items with `content`, `source_name` and `source_link`; links other than `http` and `https` are dropped.

| Engine | Value | API key | Results per search | Notes |
|---|---|---|---|---|
| DuckDuckGo | `duckduckgo` | No | 20 | Result snippets. Low rate limits; meant for trials. |
| [AgentCore Web Search](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html) | `agentcore` | No (IAM) | 10 | A text extract of each page. Billed to the AWS account per query. Runs in the deployment's `webSearchRegion`, which defaults to `bedrockRegion`. Queries are limited to 200 characters, the locale is ignored, and a time limit drops pages without a publication date. Answers always cite the sources (see [Citations](#citations)). |
| [Tavily](https://www.tavily.com/) | `tavily` | Yes | 1-20 (default 10) | Page content relevant to the query. |
| [Brave Search](https://brave.com/search/api/) | `brave` | Yes | 1-20 (default 10) | Result snippets. The country of the locale is passed to Brave. |
| [Firecrawl](https://www.firecrawl.dev/) | `firecrawl` | Yes | 1-100 (default 10) | Scrapes each result page and summarizes it with the title model (`TITLE_MODEL`), which adds model calls to each search. |

Calls to the Tavily, Brave and Firecrawl APIs are made up to 3 times on HTTP 429 and 5xx, waiting for `Retry-After` when it is at most 5 seconds; timeouts are not retried. A failed search returns an error to the model that names only the engine and the status, so the model can tell the user why, and counts toward the `InternetSearchFailures` metric. Its alarm goes off at the first failure in an hour (`cdk/lib/constructs/monitoring.ts`); queries that AgentCore Web Search rejects as invalid do not count.

**API keys.** The key of the bot owner is stored in AWS Secrets Manager as `<engine>/<user id>/<bot id>`; the bot keeps only the secret's ARN. Each engine has its own secret, so switching the engine asks for the key of the new engine, and the old engine's secret is deleted after the bot is saved. Deleting the bot deletes its secrets.

**Chats without a bot** have no tools, unless the deployment sets `defaultChatSearchEngine`: then they get the internet search tool with that engine and the key in the secret named by the stack output `DefaultChatSearchApiKeySecretName` ([configuration](../README.md#internet-search-in-chats-without-a-bot)).

![](./imgs/agent1.png)
![](./imgs/agent2.png)

### Bedrock Agent

The tool sends the model's query to an Amazon Bedrock agent with a new session for each call and returns the agent's answer and trace. Create the agent in Amazon Bedrock first. Its description in Bedrock becomes the tool description, which the model uses to decide when to call it.

Only administrators (the `Admin` group) can add a Bedrock agent to a bot or point it at another agent ID, because the agent is invoked with the application's role. Other owners keep the agent that a bot already has.

![](./imgs/bedrock_agent_tool.png)

### Retrieve Knowledge

A bot with knowledge (uploaded files, URLs, sitemaps, S3 data sources or an existing knowledge base) gets `knowledge_base_tool`, which searches its knowledge base, and an instruction to search it before answering questions that its documents may cover. Two cases retrieve before answering instead and put the results in the prompt: models without tool use, and bots whose guardrail checks grounding or relevance, because that check compares the answer with the retrieved passages.

## Citations

The bot setting **Retrieved Context Citation** makes answers cite the tool results they use. Each result then gets a source ID (`<tool use id>@<rank>`), the model is told to cite it inline as `[^<source id>]`, and the app links each citation to the result's source. Without it, the results are given to the model without IDs and the answer does not cite them inline.

Answers that can use AgentCore Web Search always cite, whatever the setting, because its terms require showing the sources of results used in an answer. Clients of a [published API](./PUBLISH_API.md) must show these sources too; they are in the `thinkingLog` of the answer.

Chats without a bot cite inline only with `agentcore`; with other engines the search results are shown with the answer.

## How to develop your own tools

A tool is a Python function with the Strands [`@tool` decorator](https://strandsagents.com/latest/documentation/docs/user-guide/concepts/tools/python-tools/). Strands builds the tool specification from the function name, the docstring and the type hints, and the model reads them to decide when and how to call the tool, so describe the purpose and each parameter precisely. The first line of the docstring is also the description shown in the bot editor.

To give the tool the bot's settings, create it in a factory that captures the bot:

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

A tool returns a dictionary with `status` (`"success"` or `"error"`) and `content`, a list of `{"text": ...}` or `{"json": {...}}` items; Strands adds the tool use ID. Each item becomes one source of the answer. For results that should be cited, return JSON items with `content` (text), `source_name` and `source_link`, like the built-in tools. Return a fixed error text instead of exception messages, which can name internal resources.

[examples/agents/tools/bmi](../examples/agents/tools/bmi/) has a complete example.

To add the tool:

1. Put the module in [backend/app/strands_integration/tools/](../backend/app/strands_integration/tools/).
2. Add its factory to `_tool_factories` in [backend/app/strands_integration/utils.py](../backend/app/strands_integration/utils.py), keyed by the tool name. The factory is called with `None` to list the available tools, and with the bot for each answer of a bot that turned the tool on, so do not call external services when the bot is `None`.
3. If the tool calls other AWS services, grant the permissions to the roles that run chats: the backend API, the WebSocket API and published API handlers (see `bedrockChatPolicyStatement` in `cdk/lib/utils/bedrock-policies.ts` and where it is used).
4. Optional: add a user-friendly `name` and `description` under `agent.tools.<tool name>` in [frontend/src/i18n/en/index.ts](../frontend/src/i18n/en/index.ts) and the other languages in `frontend/src/i18n/`. Without them, the editor shows the function name and the first line of its docstring.
5. Deploy with `npx cdk deploy --require-approval never --all`. Published APIs keep the code they were published with until they are published again ([API publication](./PUBLISH_API.md#updating-a-published-api)).
