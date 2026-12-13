import logging
import os

# Modules log through child loggers of "app", so the level is configured once here.
logging.getLogger(__name__).setLevel(os.environ.get("LOG_LEVEL", "INFO"))

if os.environ.get("AWS_LAMBDA_FUNCTION_NAME"):
    # OPS-1 JSON log records in Lambda (agent-config/ops-standard.md section 2),
    # with the run id of the answer being written.
    from app import ops_helper
    from app.metrics import OPS_PROJECT, OPS_STAGE, current_run_id

    class _RunId(logging.Filter):
        def filter(self, record: logging.LogRecord) -> bool:
            record.run_id = current_run_id.get()
            return True

    ops_helper.configure_logging(
        OPS_PROJECT,
        OPS_STAGE,
        component=os.environ["AWS_LAMBDA_FUNCTION_NAME"],
        level=os.environ.get("LOG_LEVEL", "INFO"),
    )
    for handler in logging.getLogger().handlers:
        handler.addFilter(_RunId())
