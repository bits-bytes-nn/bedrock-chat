import re
import sys
import unittest
from pathlib import Path
from typing import get_args

sys.path.insert(0, ".")

from app.bedrock import calculate_price, generation_params_to_converse_configuration
from app.model_registry import MODEL_NAMES, MODELS, RETIRED_MODELS, type_model_name
from app.repositories.models.custom_bot import GenerationParamsModel
from pydantic import TypeAdapter, ValidationError

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src"


def generation_params(**overrides) -> GenerationParamsModel:
    params = dict(
        max_tokens=2000,
        top_k=250,
        top_p=0.999,
        temperature=1.0,
        stop_sequences=["STOP"],
        reasoning_params={"budget_tokens": 1024},
    )
    params.update(overrides)
    return GenerationParamsModel.model_validate(params)


class TestRegistryConsistency(unittest.TestCase):
    def test_model_names_accept_known_and_retired_models_only(self):
        adapter = TypeAdapter(type_model_name)

        self.assertEqual(
            adapter.validate_python("claude-v5.5-opus"), "claude-v5.5-opus"
        )
        self.assertEqual(adapter.validate_python("claude-v3-opus"), "claude-v3-opus")
        with self.assertRaises(ValidationError):
            adapter.validate_python("claude-v9-opus")
        self.assertEqual(adapter.json_schema()["enum"], list(MODEL_NAMES))
        self.assertFalse(set(MODELS) & RETIRED_MODELS)

    def test_frontend_names_no_model(self):
        # The page reads the models from /config/global; a model in its code
        # would be a second list to keep in sync.
        sources = [
            path
            for path in FRONTEND.rglob("*.ts*")
            # Tests and stories may use model names as sample data.
            if not {"__tests__", "i18n"} & set(path.parts)
            and ".stories." not in path.name
        ]
        named = {
            str(path.relative_to(FRONTEND)): model
            for path in sources
            for model in MODELS
            if f"'{model}'" in path.read_text()
        }
        self.assertEqual(named, {})

    def test_model_descriptions_are_for_known_models(self):
        # Descriptions are optional, so a stale one would never be noticed.
        for locale in (FRONTEND / "i18n").iterdir():
            index = locale / "index.ts"
            if not index.exists():
                continue
            block = re.search(
                r"\n    model: \{\n(.*?)\n    \},\n", index.read_text(), re.S
            )
            described = (
                set(re.findall(r"^      '([^']+)': \{", block.group(1), re.M))
                if block
                else set()
            )
            with self.subTest(locale=locale.name):
                # The locales that describe models must keep being parsed.
                if locale.name in ("en", "ko", "ja"):
                    self.assertTrue(described)
                self.assertEqual(described - set(MODEL_NAMES), set())

    def test_frontend_offers_every_search_engine(self):
        from app.routes.schemas.bot import type_search_engine

        tools = (
            FRONTEND / "features" / "agent" / "components" / "AvailableTools.tsx"
        ).read_text()
        block = re.search(r"SEARCH_ENGINES: SearchEngine\[\] = \[(.*?)\]", tools, re.S)
        assert block is not None
        offered = re.findall(r"'([^']+)'", block.group(1))
        self.assertEqual(sorted(offered), sorted(get_args(type_search_engine)))


class TestGenerationParamsToConverseConfiguration(unittest.TestCase):
    def test_modern_claude_omits_sampling_parameters(self):
        config = generation_params_to_converse_configuration(
            "claude-v5.5-sonnet", generation_params()
        )

        self.assertEqual(
            config["inferenceConfig"], {"maxTokens": 2000, "stopSequences": ["STOP"]}
        )
        self.assertNotIn("additionalModelRequestFields", config)

    def test_modern_claude_uses_adaptive_thinking(self):
        config = generation_params_to_converse_configuration(
            "claude-v5.5-opus", generation_params(), enable_reasoning=True
        )

        self.assertEqual(
            config["additionalModelRequestFields"], {"thinking": {"type": "adaptive"}}
        )

    def test_budget_thinking_raises_max_tokens_above_budget(self):
        config = generation_params_to_converse_configuration(
            "claude-v4.5-sonnet",
            generation_params(max_tokens=1000),
            enable_reasoning=True,
        )

        self.assertEqual(config["inferenceConfig"]["maxTokens"], 2048)
        self.assertEqual(config["inferenceConfig"]["temperature"], 1.0)
        self.assertEqual(
            config["additionalModelRequestFields"],
            {"thinking": {"type": "enabled", "budget_tokens": 1024}},
        )

    def test_claude_sends_only_one_of_temperature_and_top_p(self):
        config = generation_params_to_converse_configuration(
            "claude-v4.5-haiku", generation_params(temperature=0.3)
        )

        self.assertEqual(config["inferenceConfig"]["temperature"], 0.3)
        self.assertNotIn("topP", config["inferenceConfig"])
        self.assertEqual(config["additionalModelRequestFields"], {"top_k": 250})

    def test_gpt_sends_only_max_tokens(self):
        config = generation_params_to_converse_configuration(
            "gpt-6-sol", generation_params()
        )

        self.assertEqual(config["inferenceConfig"], {"maxTokens": 2000})

    def test_grok_sends_only_max_tokens(self):
        config = generation_params_to_converse_configuration(
            "grok-4.7", generation_params()
        )

        self.assertEqual(config["inferenceConfig"], {"maxTokens": 2000})
        self.assertNotIn("additionalModelRequestFields", config)

    def test_max_tokens_stay_within_the_model_limit(self):
        config = generation_params_to_converse_configuration(
            "amazon-nova-pro", generation_params(max_tokens=64000)
        )

        self.assertEqual(config["inferenceConfig"]["maxTokens"], 10000)

    def test_thinking_budget_stays_below_the_capped_output_limit(self):
        limit = MODELS["claude-v4.5-sonnet"].max_output_tokens
        assert limit is not None
        config = generation_params_to_converse_configuration(
            "claude-v4.5-sonnet",
            generation_params(
                max_tokens=limit, reasoning_params={"budget_tokens": limit}
            ),
            enable_reasoning=True,
        )

        max_tokens = config["inferenceConfig"]["maxTokens"]
        budget = config["additionalModelRequestFields"]["thinking"]["budget_tokens"]
        self.assertEqual(max_tokens, limit)
        self.assertLessEqual(budget, max_tokens - 1024)

    def test_output_limits_name_registry_models(self):
        from app import model_registry

        self.assertLessEqual(set(model_registry._MAX_OUTPUT_TOKENS), set(MODELS))
        for spec in MODELS.values():
            if spec.max_output_tokens is not None:
                self.assertLessEqual(spec.default_max_tokens, spec.max_output_tokens)

    def test_nova_caps_top_k(self):
        config = generation_params_to_converse_configuration(
            "amazon-nova-pro", generation_params(top_k=500)
        )

        self.assertEqual(
            config["additionalModelRequestFields"], {"inferenceConfig": {"topK": 128}}
        )

    def test_falls_back_to_default_stop_sequences(self):
        config = generation_params_to_converse_configuration(
            "mistral-large", generation_params(stop_sequences=[])
        )

        self.assertEqual(
            config["inferenceConfig"]["stopSequences"], ["[INST]", "[/INST]"]
        )
        self.assertNotIn("additionalModelRequestFields", config)

    def test_uses_model_default_max_tokens_without_params(self):
        config = generation_params_to_converse_configuration("claude-v5.5-haiku")

        self.assertEqual(
            config["inferenceConfig"]["maxTokens"],
            MODELS["claude-v5.5-haiku"].default_max_tokens,
        )


class TestCalculatePrice(unittest.TestCase):
    def test_calculates_price_per_thousand_tokens(self):
        price = calculate_price("claude-v5.5-sonnet", 1000, 1000, 1000, 1000)

        # Claude caches for an hour, whose writes cost twice the input price.
        self.assertAlmostEqual(price, 0.002 + 0.01 + 0.0001 + 0.004)

    def test_claude_cache_writes_follow_the_cache_ttl(self):
        from app import model_registry

        spec = MODELS["claude-v5.5-sonnet"]
        factor = model_registry._CACHE_WRITE_PRICE_FACTOR[
            model_registry.CLAUDE_CACHE_TTL
        ]
        self.assertAlmostEqual(spec.price.cache_write_input, spec.price.input * factor)

    def test_nova_cache_writes_are_free(self):
        price = calculate_price("amazon-nova-pro", 0, 0, 0, 1000)

        self.assertEqual(price, 0.0)

    def test_uses_input_price_when_cache_prices_are_missing(self):
        price = calculate_price("gpt-oss-120b", 1000, 1000, 1000, 1000)

        self.assertAlmostEqual(price, 0.0003 + 0.0006 + 0.0003 + 0.0003)


if __name__ == "__main__":
    unittest.main()
