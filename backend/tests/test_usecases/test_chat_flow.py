import unittest
from unittest.mock import MagicMock, patch

import pytest
from app import metrics
from app.repositories.conversation import find_conversation_by_id
from app.repositories.models.conversation import (
    MessageModel,
    SimpleMessageModel,
    TextContentModel,
)
from app.routes.schemas.conversation import ChatInput
from app.stream import OnStopInput
from app.prompt import CONTINUE_PROMPT, KNOWLEDGE_BASE_PROMPT
from app.usecases import chat as chat_usecase
from app.user import User

USER = User(id="user", name="user", email="user@example.com", groups=[])
MODEL = "claude-v5.5-haiku"


def answer(
    text: str,
    stop_reason: str = "end_turn",
    model: str = MODEL,
    thinking_log: list[SimpleMessageModel] | None = None,
) -> OnStopInput:
    return {
        "message": MessageModel(
            role="assistant",
            content=[TextContentModel(content_type="text", body=text)] if text else [],
            model=model,
            children=[],
            parent=None,
            create_time=0,
            feedback=None,
            used_chunks=None,
            thinking_log=thinking_log,
        ),
        "stop_reason": stop_reason,
        "input_token_count": 10,
        "output_token_count": 5,
        "cache_read_input_count": 0,
        "cache_write_input_count": 0,
        "price": 0.5,
    }


def chat_input(conversation_id: str, parent: str | None, text: str) -> ChatInput:
    return ChatInput.model_validate(
        {
            "conversation_id": conversation_id,
            "message": {
                "role": "user",
                "content": [{"content_type": "text", "body": text}],
                "model": MODEL,
                "parent_message_id": parent,
            },
        }
    )


@pytest.mark.usefixtures("dynamodb_tables")
class TestChatFlow(unittest.TestCase):
    """Runs chat() against DynamoDB with the model call stubbed."""

    def send(self, conversation_id: str, parent: str | None, text: str):
        with patch.object(
            chat_usecase, "converse_with_strands", return_value=answer(f"re: {text}")
        ) as converse:
            conversation, message = chat_usecase.chat(
                USER, chat_input(conversation_id, parent, text)
            )
        return conversation, message, converse.call_args.kwargs["messages"]

    def test_first_and_continued_messages(self):
        _, _, sent = self.send("c1", None, "hello")
        self.assertEqual([m.role for m in sent], ["system", "user"])

        stored = find_conversation_by_id(USER.id, "c1")
        first_answer = stored.last_message_id
        self.assertEqual(stored.total_price, 0.5)
        user_msg_id = stored.message_map[first_answer].parent
        self.assertEqual(stored.message_map[user_msg_id].parent, "system")
        self.assertEqual(stored.message_map["system"].children, [user_msg_id])

        _, _, sent = self.send("c1", first_answer, "again")
        # The model sees the whole branch, not only the new message.
        self.assertEqual(
            [m.role for m in sent], ["system", "user", "assistant", "user"]
        )

        stored = find_conversation_by_id(USER.id, "c1")
        self.assertEqual(stored.total_price, 1.0)
        second_user = stored.message_map[stored.last_message_id].parent
        self.assertEqual(stored.message_map[second_user].parent, first_answer)

    def test_regenerate_adds_a_sibling_branch(self):
        self.send("c2", None, "hello")

        # Regenerating resends the user turn under the same parent.
        _, _, sent = self.send("c2", "system", "hello")
        self.assertEqual([m.role for m in sent], ["system", "user"])

        stored = find_conversation_by_id(USER.id, "c2")
        self.assertEqual(len(stored.message_map["system"].children), 2)

    def test_every_chat_gets_the_date_and_the_rendering_rules(self):
        request = chat_input("c22", None, "What day is it?")
        with patch.object(
            chat_usecase, "converse_with_strands", return_value=answer("Sunday")
        ) as converse:
            chat_usecase.chat(USER, request)

        first = converse.call_args.kwargs["instructions"][0]
        self.assertRegex(first, r"Today's date is \d{4}-\d{2}-\d{2}")
        self.assertIn("$$", first)

    def test_custom_instructions_hold_for_the_conversation(self):
        # Taken when the conversation starts, so a later change does not alter
        # the prompt of a conversation (and its cache).
        from app.repositories.user_settings import UserSettingsModel

        with (
            patch.object(
                chat_usecase,
                "find_user_settings",
                return_value=UserSettingsModel(custom_instructions="Be brief."),
            ),
            patch.object(
                chat_usecase, "converse_with_strands", return_value=answer("Hi")
            ) as converse,
        ):
            chat_usecase.chat(USER, chat_input("c23", None, "Hello"))
        self.assertIn(
            "The user's own instructions for every chat:\nBe brief.",
            converse.call_args.kwargs["instructions"],
        )

        stored = find_conversation_by_id(USER.id, "c23")
        with (
            patch.object(
                chat_usecase,
                "find_user_settings",
                return_value=UserSettingsModel(custom_instructions="Be long."),
            ),
            patch.object(
                chat_usecase, "converse_with_strands", return_value=answer("Again")
            ) as converse,
        ):
            chat_usecase.chat(USER, chat_input("c23", stored.last_message_id, "More"))
        self.assertTrue(
            any("Be brief." in i for i in converse.call_args.kwargs["instructions"])
        )
        self.assertFalse(
            any("Be long." in i for i in converse.call_args.kwargs["instructions"])
        )

    def test_tells_the_model_to_search_the_knowledge_base(self):
        bot = MagicMock(
            id="bot",
            instruction="",
            display_retrieved_chunks=False,
            generation_params=None,
            bedrock_guardrails=None,
        )
        bot.is_agent_enabled.return_value = True
        bot.has_knowledge.return_value = True
        bot.checks_grounding.return_value = False
        request = chat_input("c3", None, "What is the project code name?")
        request.bot_id = "bot"
        with (
            patch.object(chat_usecase, "fetch_bot", return_value=(True, bot)),
            patch.object(chat_usecase, "validate_model_is_available"),
            patch.object(chat_usecase, "modify_bot_last_used_time"),
            patch.object(chat_usecase, "modify_bot_stats"),
            patch.object(
                chat_usecase, "converse_with_strands", return_value=answer("BLUEFIN-42")
            ) as converse,
        ):
            chat_usecase.chat(USER, request)

        self.assertIn(KNOWLEDGE_BASE_PROMPT, converse.call_args.kwargs["instructions"])

    def test_a_grounding_check_retrieves_before_answering(self):
        # Bedrock's contextual grounding check needs the passages next to the
        # question; results of the knowledge tool would come too late.
        bot = MagicMock(
            id="bot",
            instruction="",
            display_retrieved_chunks=False,
            generation_params=None,
            bedrock_guardrails=None,
        )
        bot.is_agent_enabled.return_value = True
        bot.has_knowledge.return_value = True
        bot.checks_grounding.return_value = True
        passage = {
            "bot_id": "bot",
            "content": "BLUEFIN-42",
            "source_name": "doc.txt",
            "source_link": "",
            "rank": 0,
            "metadata": {},
            "page_number": None,
        }
        request = chat_input("c21", None, "What is the project code name?")
        request.bot_id = "bot"
        with (
            patch.object(chat_usecase, "fetch_bot", return_value=(True, bot)),
            patch.object(chat_usecase, "validate_model_is_available"),
            patch.object(chat_usecase, "modify_bot_last_used_time"),
            patch.object(chat_usecase, "modify_bot_stats"),
            patch.object(
                chat_usecase, "search_related_docs", return_value=[passage]
            ) as search,
            patch.object(
                chat_usecase, "converse_with_strands", return_value=answer("BLUEFIN-42")
            ) as converse,
        ):
            chat_usecase.chat(USER, request)

        search.assert_called_once()
        kwargs = converse.call_args.kwargs
        self.assertEqual(kwargs["search_results"], [passage])
        self.assertNotIn(KNOWLEDGE_BASE_PROMPT, kwargs["instructions"])

    def test_answers_cite_search_results_whose_terms_require_it(self):
        def instructions(engine: str | None) -> list[str]:
            with (
                patch.object(
                    chat_usecase, "get_default_chat_search_engine", return_value=engine
                ),
                patch.object(
                    chat_usecase, "converse_with_strands", return_value=answer("hi")
                ) as converse,
            ):
                chat_usecase.chat(USER, chat_input(f"cite-{engine}", None, "news?"))
            return converse.call_args.kwargs["instructions"]

        cite = chat_usecase.get_prompt_to_cite_tool_results(model=MODEL)
        # AgentCore Web Search results must be shown with the answer.
        self.assertIn(cite, instructions("agentcore"))
        self.assertNotIn(cite, instructions("tavily"))
        self.assertNotIn(cite, instructions(None))

    def test_leaves_the_cost_to_the_model_call(self):
        # converse_with_strands records the usage of every answer, also of one
        # whose storing fails, so chat() must not count it again.
        with patch.object(metrics, "emit_chat_cost") as emit:
            self.send("c4", None, "hello")
        emit.assert_not_called()

    def test_stored_answer_survives_failed_bot_bookkeeping(self):
        bot = MagicMock(
            id="bot",
            instruction="",
            display_retrieved_chunks=False,
            generation_params=None,
            bedrock_guardrails=None,
        )
        bot.is_agent_enabled.return_value = False
        bot.has_knowledge.return_value = False
        request = chat_input("c5", None, "hello")
        request.bot_id = "bot"
        on_stop = MagicMock()
        with (
            patch.object(chat_usecase, "fetch_bot", return_value=(True, bot)),
            patch.object(chat_usecase, "validate_model_is_available"),
            patch.object(
                chat_usecase,
                "modify_bot_last_used_time",
                side_effect=RuntimeError("throttled"),
            ),
            patch.object(chat_usecase, "modify_bot_stats"),
            patch.object(
                chat_usecase, "converse_with_strands", return_value=answer("hi")
            ),
            self.assertLogs(chat_usecase.logger, "ERROR"),
            patch.object(chat_usecase, "emit_metric") as emit,
        ):
            _, message = chat_usecase.chat(USER, request, on_stop=on_stop)

        emit.assert_called_once_with("BotUsageUpdateFailures", 1)
        on_stop.assert_called_once()
        stored = find_conversation_by_id(USER.id, "c5")
        self.assertEqual(
            stored.message_map[stored.last_message_id].content, message.content
        )

    def cut_off(
        self,
        conversation_id: str,
        model: str = MODEL,
        thinking_log: list[SimpleMessageModel] | None = None,
    ) -> str:
        request = chat_input(conversation_id, None, "write a long essay")
        request.message.model = model
        with patch.object(
            chat_usecase,
            "converse_with_strands",
            return_value=answer("The first half", "max_tokens", model, thinking_log),
        ):
            chat_usecase.chat(USER, request)
        stored = find_conversation_by_id(USER.id, conversation_id)
        self.assertTrue(stored.should_continue)
        return stored.last_message_id

    def continue_request(self, conversation_id: str, parent: str) -> ChatInput:
        return ChatInput.model_validate(
            {
                "conversation_id": conversation_id,
                "message": {
                    "role": "user",
                    "content": [],
                    # The page may send the model of the conversation's first answer.
                    "model": "claude-v5.5-opus",
                    "parent_message_id": parent,
                },
                "continue_generate": True,
            }
        )

    def continue_answer(
        self,
        conversation_id: str,
        parent: str,
        text: str = "half, continued",
        thinking_log: list[SimpleMessageModel] | None = None,
    ):
        request = self.continue_request(conversation_id, parent)
        with patch.object(
            chat_usecase,
            "converse_with_strands",
            return_value=answer(text, thinking_log=thinking_log),
        ) as converse:
            chat_usecase.chat(USER, request)
        return converse.call_args.kwargs

    def joined_answer(self, conversation_id: str) -> MessageModel:
        stored = find_conversation_by_id(USER.id, conversation_id)
        self.assertFalse(stored.should_continue)
        last = stored.message_map[stored.last_message_id]
        self.assertEqual(
            last.content,
            [TextContentModel(content_type="text", body="The first half, continued")],
        )
        # The continuation replaces the cut-off answer instead of adding a turn.
        self.assertEqual(
            stored.message_map[last.parent].children, [stored.last_message_id]
        )
        return last

    def test_continues_by_asking_for_the_rest(self):
        answer_id = self.cut_off("c6")
        call = self.continue_answer("c6", answer_id)
        sent = call["messages"]
        self.assertEqual(
            [m.role for m in sent], ["system", "user", "assistant", "user"]
        )
        # The word the limit may have cut is written again.
        self.assertEqual(sent[-2].content[0].body, "The first ")
        self.assertEqual(sent[-1].content[0].body, CONTINUE_PROMPT)
        # The model that wrote the answer continues it.
        self.assertEqual(call["chat_input"].message.model, MODEL)
        self.joined_answer("c6")

    def test_failed_continuation_keeps_the_cut_off_answer(self):
        answer_id = self.cut_off("c7")
        with (
            patch.object(
                chat_usecase,
                "converse_with_strands",
                side_effect=RuntimeError("throttled"),
            ),
            self.assertRaises(RuntimeError),
        ):
            chat_usecase.chat(USER, self.continue_request("c7", answer_id))
        stored = find_conversation_by_id(USER.id, "c7")
        self.assertTrue(stored.should_continue)
        self.assertEqual(
            stored.message_map[answer_id].content,
            [TextContentModel(content_type="text", body="The first half")],
        )

    def test_continuation_cut_off_again_can_be_continued(self):
        # A model that always reasons may spend the tokens on reasoning only.
        answer_id = self.cut_off("c12")
        with patch.object(
            chat_usecase,
            "converse_with_strands",
            return_value=answer(" ", "max_tokens"),
        ):
            chat_usecase.chat(USER, self.continue_request("c12", answer_id))
        stored = find_conversation_by_id(USER.id, "c12")
        self.assertTrue(stored.should_continue)
        # Without new text, the word that was to be written again is kept.
        self.assertEqual(
            stored.message_map[answer_id].content,
            [TextContentModel(content_type="text", body="The first half")],
        )

    def test_nova_continuation_cut_off_while_reasoning_adds_no_tags(self):
        # Nova keeps a reasoning-only answer as its tagged text.
        answer_id = self.cut_off("c20", model="amazon-nova-pro")
        with patch.object(
            chat_usecase,
            "converse_with_strands",
            return_value=answer(
                "<thinking>more", "max_tokens", model="amazon-nova-pro"
            ),
        ):
            chat_usecase.chat(USER, self.continue_request("c20", answer_id))
        stored = find_conversation_by_id(USER.id, "c20")
        self.assertEqual(
            stored.message_map[answer_id].content,
            [TextContentModel(content_type="text", body="The first half")],
        )

    def test_reasoning_goes_back_only_to_the_model_that_wrote_it(self):
        from app.repositories.models.conversation import ReasoningContentModel

        def with_reasoning(model: str) -> MessageModel:
            return MessageModel(
                role="assistant",
                content=[
                    ReasoningContentModel(
                        content_type="reasoning",
                        text="why",
                        signature="sig",
                        redacted_content=b"",
                    ),
                    TextContentModel(content_type="text", body="answer"),
                ],
                model=model,
                children=[],
                parent="u",
                create_time=0,
                feedback=None,
                used_chunks=None,
                thinking_log=None,
            )

        user = MessageModel(
            role="user",
            content=[TextContentModel(content_type="text", body="q")],
            model=MODEL,
            children=["a"],
            parent=None,
            create_time=0,
            feedback=None,
            used_chunks=None,
            thinking_log=None,
        )
        for writer, model, kinds in [
            ("claude-v5.5-opus", "claude-v5.5-opus", ["reasoning", "text"]),
            ("claude-v5.5-opus", "gpt-6.2-sol", ["text"]),
            # Grok does not get even its own reasoning back.
            ("grok-4.7", "grok-4.7", ["text"]),
        ]:
            messages = chat_usecase.trace_to_root(
                "a", {"u": user, "a": with_reasoning(writer)}, for_model=model
            )
            with self.subTest(writer=writer, model=model):
                self.assertEqual([c.content_type for c in messages[-1].content], kinds)

        # A tool step keeps its tool use but loses its reasoning for Grok.
        from app.repositories.models.conversation import ToolUseContentModel

        step = SimpleMessageModel(
            role="assistant",
            content=[
                ReasoningContentModel(
                    content_type="reasoning",
                    text="search first",
                    signature="",
                    redacted_content=b"",
                ),
                ToolUseContentModel.model_validate(
                    {
                        "content_type": "toolUse",
                        "body": {
                            "tool_use_id": "t1",
                            "name": "internet_search",
                            "input": {},
                        },
                    }
                ),
            ],
        )
        answer = with_reasoning("grok-4.7").model_copy(update={"thinking_log": [step]})
        messages = chat_usecase.trace_to_root(
            "a", {"u": user, "a": answer}, for_model="grok-4.7"
        )
        tool_steps = [
            m for m in messages if any(c.content_type == "toolUse" for c in m.content)
        ]
        self.assertEqual([c.content_type for c in tool_steps[0].content], ["toolUse"])

    def test_continued_agent_answer_keeps_its_tool_steps(self):
        def step(body: str) -> SimpleMessageModel:
            return SimpleMessageModel(
                role="assistant",
                content=[TextContentModel(content_type="text", body=body)],
            )

        answer_id = self.cut_off("c8", thinking_log=[step("searched")])
        self.continue_answer("c8", answer_id, thinking_log=[step("searched again")])
        last = self.joined_answer("c8")
        self.assertEqual(
            [log.content[0].body for log in last.thinking_log or []],
            ["searched", "searched again"],
        )
        # The answer keeps its id, so its related documents still match.
        self.assertEqual(
            find_conversation_by_id(USER.id, "c8").last_message_id, answer_id
        )

    def test_rejects_continuing_anything_but_the_cut_off_answer(self):
        answer_id = self.cut_off("c9")
        stored = find_conversation_by_id(USER.id, "c9")
        user_msg_id = stored.message_map[answer_id].parent
        for parent in (user_msg_id, "system", "other"):
            with self.subTest(parent=parent), self.assertRaises(ValueError):
                self.continue_answer("c9", parent)

        self.continue_answer("c9", answer_id)
        # A finished answer cannot be continued again.
        with self.assertRaises(ValueError):
            self.continue_answer("c9", answer_id)

    def test_rejects_continuing_a_new_conversation(self):
        with self.assertRaises(ValueError):
            self.continue_answer("c10", "answer")

    def test_answer_without_text_cannot_be_continued(self):
        request = chat_input("c11", None, "think hard")
        with patch.object(
            chat_usecase,
            "converse_with_strands",
            return_value=answer("", "max_tokens"),
        ):
            chat_usecase.chat(USER, request)
        self.assertFalse(find_conversation_by_id(USER.id, "c11").should_continue)


if __name__ == "__main__":
    unittest.main()
