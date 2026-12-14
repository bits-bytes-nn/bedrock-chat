import contextvars
import json
import logging
import os
from datetime import datetime
from typing import Literal

from app import ops_helper

logger = logging.getLogger(__name__)

# Set per environment by cdk/lib/utils/metrics.ts, which the alarms also use.
CHAT_METRICS_NAMESPACE = os.environ.get("METRICS_NAMESPACE", "BedrockChat")


def emit_metric(
    name: str, value: float, dimensions: dict[str, str] | None = None
) -> None:
    """Publish a metric value for the alarms.

    Lambda turns embedded metric format lines on stdout into CloudWatch metrics
    without an API call, so this goes to stdout rather than the logger.

    Args:
        name: The metric name.
        value: The value to add to the metric.
        dimensions: Dimension names and values. Without dimensions, every handler
            adds to one metric.
    """
    dimensions = dimensions or {}
    print(
        json.dumps(
            {
                "_aws": {
                    "Timestamp": int(datetime.now().timestamp() * 1000),
                    "CloudWatchMetrics": [
                        {
                            "Namespace": CHAT_METRICS_NAMESPACE,
                            "Dimensions": [list(dimensions)],
                            "Metrics": [{"Name": name, "Unit": "None"}],
                        }
                    ],
                },
                **dimensions,
                name: value,
            }
        ),
        flush=True,
    )


def emit_chat_cost(price: float) -> None:
    """Publish the price of a model call for the daily chat cost alarm."""
    emit_metric("ChatCost", price)


# Usage events and cost metrics (docs/ADMINISTRATOR.md, Monitoring): the
# project and stage come from CDK
# (cdk/lib/utils/ops-tags.ts); runs outside a deployment are "local".
OPS_PROJECT = os.environ.get("OPS_PROJECT", "bedrock-chat")
OPS_STAGE = os.environ.get("OPS_STAGE", "local")

# The answer being written: its paid calls, tools included, share one run id.
current_run_id: contextvars.ContextVar[str] = contextvars.ContextVar(
    "current_run_id", default=""
)


def record_usage(
    *,
    component: str,
    provider: str,
    model: str,
    kind: Literal["llm", "search"],
    usd: float | None,
    price_version: str,
    **counts: float | str,
) -> None:
    """Record one paid call: the usage event, its Ops/CostUSD metric and
    the ChatCost metric of the daily cost alarm.

    Args:
        component: The part of the app that paid, such as "answer" or "title".
        model: The provider's model or product ID, as in the usage events.
        usd: The price, or None when unknown; then the event says so and no cost
            is added, rather than counting the call as free.
        price_version: The date of the price table that priced the call.
        counts: Tokens or units of the call, and cache_ttl for cache writes.
    """
    event = ops_helper.usage_event(
        project=OPS_PROJECT,
        stage=OPS_STAGE,
        component=component,
        run_id=current_run_id.get(),
        provider=provider,
        model=model,
        kind=kind,
        usd=usd,
        price_version=price_version,
        # The helper documents cache_ttl among the counts.
        **counts,  # type: ignore[arg-type]
    )
    # Search plans (Tavily, Brave, Firecrawl) are billed by the provider's plan,
    # so only a model without a price is worth a warning.
    if usd is None and kind == "llm":
        logger.warning("No price for %s %s; its cost is not counted", provider, model)
    # stdout, like the metrics: one JSON line per call for log queries.
    print(json.dumps(event, separators=(",", ":")), flush=True)
    print(ops_helper.emf_line(event), flush=True)
    if usd is not None:
        emit_chat_cost(usd)
