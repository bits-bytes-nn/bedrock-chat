# OPS-1 helper — copied from agent-config/ops v1 (2026-12-13); do not edit in place, re-copy.
"""Stdlib-only helpers for the OPS-1 standard: usage events in integer USD micros, the CloudWatch EMF line,
a JSON log formatter with redaction, and the release record."""

from __future__ import annotations

import datetime as _dt
import json
import logging
import re
import sys
from typing import Any

OPS_VERSION = "1"
EMF_NAMESPACE = "Ops"
_SECRET_KEY = re.compile(r"(token|secret|password|passwd|api[_-]?key|authorization|cookie|session)", re.I)
_SECRET_VALUE = re.compile(r"(Bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?<![A-Za-z0-9])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9]))")
REDACTED = "[redacted]"
QUIET_LOGGERS = ("botocore", "boto3", "urllib3", "httpx", "httpcore", "s3transfer")


def _now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def usd_to_micros(usd: float | None) -> int | None:
    return None if usd is None else int(round(usd * 1_000_000))


def llm_usd(
    price: dict[str, Any],
    *,
    input: int = 0,
    output: int = 0,
    cache_read: int = 0,
    cache_write: int = 0,
    cache_ttl: str | None = None,
) -> float | None:
    """USD for one LLM call from a prices.json entry. `input` is the UNCACHED input tokens; cache writes are
    priced at the TTL the call used (`cache_write_5m` or `cache_write_1h`). Any rate the call needs that is
    unknown (null) makes the whole call unpriced (None), never partly priced."""
    rates = {"input": input, "output": output, "cache_read": cache_read}
    if cache_write:
        if cache_ttl not in ("5m", "1h"):
            return None
        rates[f"cache_write_{cache_ttl}"] = cache_write
    total = 0.0
    for key, tokens in rates.items():
        if not tokens:
            continue
        rate = price.get(key)
        if rate is None:
            return None
        total += tokens * rate
    return total / 1_000_000


def usage_event(
    *,
    project: str,
    stage: str,
    component: str,
    run_id: str,
    provider: str,
    model: str,
    kind: str,
    usd: float | None,
    price_version: str,
    **counts: float,
) -> dict[str, Any]:
    """One event per paid call. `usd` None means unpriced: it is kept as null, never as 0. For Claude calls
    that wrote cache points, pass `cache_ttl` in counts and compute `usd` with llm_usd(..., cache_ttl=...)."""
    return {
        "event": "usage",
        "ts": _now(),
        "project": project,
        "stage": stage,
        "component": component,
        "run_id": run_id,
        "provider": provider,
        "model": model,
        "kind": kind,
        **counts,
        "usd_micros": usd_to_micros(usd),
        "price_version": price_version,
    }


def emf_line(event: dict[str, Any]) -> str:
    """The CloudWatch EMF record for a usage event: metric CostUSD (and Units when present), dimensions
    [Project, Stage] and [Project, Stage, Component]; the model stays a property, never a dimension."""
    metrics = []
    body: dict[str, Any] = {
        "Project": event["project"],
        "Stage": event["stage"],
        "Component": event["component"],
        "model": event["model"],
        "run_id": event["run_id"],
    }
    if event.get("usd_micros") is not None:
        metrics.append({"Name": "CostUSD", "Unit": "None"})
        body["CostUSD"] = event["usd_micros"] / 1_000_000
    if event.get("units") is not None:
        metrics.append({"Name": "Units", "Unit": "Count"})
        body["Units"] = event["units"]
    body["_aws"] = {
        "Timestamp": int(_dt.datetime.now(_dt.timezone.utc).timestamp() * 1000),
        "CloudWatchMetrics": [
            {"Namespace": EMF_NAMESPACE, "Dimensions": [["Project", "Stage"], ["Project", "Stage", "Component"]], "Metrics": metrics}
        ],
    }
    return json.dumps(body, separators=(",", ":"))


def redact(value: Any, key: str = "") -> Any:
    if key and _SECRET_KEY.search(key):
        return REDACTED
    if isinstance(value, dict):
        return {k: redact(v, str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact(v) for v in value]
    if isinstance(value, str):
        return _SECRET_VALUE.sub(REDACTED, value)
    return value


class JsonFormatter(logging.Formatter):
    """OPS-1 log record: ts, level, logger, msg, project, stage, component, run_id, correlation_id."""

    def __init__(self, project: str, stage: str, component: str = "") -> None:
        super().__init__()
        self.base = {"project": project, "stage": stage, "component": component}

    def format(self, record: logging.LogRecord) -> str:
        out: dict[str, Any] = {
            "ts": _dt.datetime.fromtimestamp(record.created, _dt.timezone.utc).isoformat(timespec="milliseconds").replace(
                "+00:00", "Z"
            ),
            "level": record.levelname,
            "logger": record.name,
            "msg": redact(record.getMessage()),
            **self.base,
        }
        for field in ("component", "run_id", "correlation_id"):
            if getattr(record, field, None):
                out[field] = getattr(record, field)
        if record.exc_info:
            out["exception"] = redact(self.formatException(record.exc_info))
        return json.dumps(out, ensure_ascii=False)


def configure_logging(project: str, stage: str, component: str = "", level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter(project, stage, component))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    for name in QUIET_LOGGERS:
        logging.getLogger(name).setLevel(logging.WARNING)


def release_record(
    *,
    project: str,
    stage: str,
    git_sha: str,
    dirty: bool,
    image_digests: dict[str, str],
    deployer_arn: str,
    ci_run: str | None = None,
    stacks: list[str] | None = None,
) -> dict[str, Any]:
    """The deploy record; write it with `aws ssm put-parameter --name /ops/<project>/<stage>/release
    --type String --overwrite --value "$(...)"` so SSM's version history is the release log."""
    return {
        "ts": _now(),
        "project": project,
        "stage": stage,
        "git_sha": git_sha,
        "dirty": dirty,
        "image_digests": image_digests,
        "ci_run": ci_run,
        "deployer_arn": deployer_arn,
        "stacks": stacks or [],
    }


def alert_subject(project: str, stage: str, severity: str, event: str, status: str) -> str:
    """`[<project>/<stage>] <SEV> <event> — <STATUS>`, cut under SNS's 100-character limit."""
    subject = f"[{project}/{stage}] {severity} {event} — {status}"
    return subject if len(subject) < 100 else subject[:99]
