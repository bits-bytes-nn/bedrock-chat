from unittest.mock import MagicMock, patch

from app.strands_integration.agent import factory
from app.strands_integration.agent.factory import create_strands_agent
from strands.agent import NullConversationManager


def test_context_overflow_is_not_hidden_by_dropping_messages():
    agent = create_strands_agent(
        bot=None, instructions=[], model_name="claude-v5.5-haiku"
    )
    assert isinstance(agent.conversation_manager, NullConversationManager)


def test_prompt_caching_follows_the_tools_that_the_agent_really_gets():
    # A bot with tools on a model without tool use gets no tools.
    bot = MagicMock()
    bot.is_agent_enabled.return_value = True
    with patch.object(
        factory, "get_system_prompt", wraps=factory.get_system_prompt
    ) as system_prompt, patch(
        "app.strands_integration.utils.is_tooluse_supported", return_value=False
    ):
        agent = factory.create_strands_agent(
            bot=bot, instructions=[], model_name="claude-v5.5-haiku"
        )

    assert agent.tool_names == []
    assert system_prompt.call_args.kwargs["has_tools"] is False


def test_a_bot_that_checks_grounding_gets_no_knowledge_tool():
    from app.repositories.models.custom_bot_guardrails import BedrockGuardrailsModel
    from app.strands_integration.utils import get_strands_tools
    from tests.test_repositories.utils.bot_factory import create_test_private_bot

    def guardrail(grounding: float) -> BedrockGuardrailsModel:
        return BedrockGuardrailsModel(
            is_guardrail_enabled=True,
            hate_threshold=0,
            insults_threshold=0,
            sexual_threshold=0,
            violence_threshold=0,
            misconduct_threshold=0,
            grounding_threshold=grounding,
            relevance_threshold=0,
            guardrail_arn="arn",
            guardrail_version="1",
        )

    for grounding, expected in [(0.0, ["knowledge_base_tool"]), (0.7, [])]:
        bot = create_test_private_bot(
            "b",
            False,
            "u",
            set_dummy_knowledge=True,
            bedrock_guardrails=guardrail(grounding),
        )
        assert bot.checks_grounding() is (grounding > 0)
        names = [t.tool_name for t in get_strands_tools(bot, "claude-v5.5-haiku")]
        assert names == expected
