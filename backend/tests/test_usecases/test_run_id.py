from unittest.mock import MagicMock, patch

from app.metrics import current_run_id
from app.usecases import chat as chat_module


def test_each_answer_has_its_own_run_id_that_ends_with_it():
    seen: list[str] = []

    def record(*args, **kwargs):
        seen.append(current_run_id.get())
        return MagicMock(), MagicMock()

    with patch.object(chat_module, "_chat", side_effect=record):
        chat_module.chat(MagicMock(), MagicMock())
        chat_module.chat(MagicMock(), MagicMock())

    assert all(seen) and seen[0] != seen[1]
    # A warm Lambda's next invocation does not log under the last answer's id.
    assert current_run_id.get() == ""


def test_the_run_id_ends_also_when_the_answer_fails():
    with patch.object(chat_module, "_chat", side_effect=RuntimeError("boom")):
        try:
            chat_module.chat(MagicMock(), MagicMock())
        except RuntimeError:
            pass

    assert current_run_id.get() == ""
