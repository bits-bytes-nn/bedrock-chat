from unittest.mock import MagicMock, patch

from app.metrics import current_run_id
from app.usecases import chat as chat_module


def test_each_answer_gets_a_new_run_id():
    seen: list[str] = []

    def prepare(*args, **kwargs):
        seen.append(current_run_id.get())
        raise RuntimeError("stop here")

    with patch.object(chat_module, "prepare_conversation", side_effect=prepare):
        for _ in range(2):
            try:
                chat_module.chat(MagicMock(), MagicMock())
            except RuntimeError:
                pass

    assert all(seen) and seen[0] != seen[1]
    # Still set for the caller's error log of the failed answer.
    assert current_run_id.get() == seen[1]
