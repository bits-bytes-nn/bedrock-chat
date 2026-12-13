#!/usr/bin/env python3
"""Deploy bedrock-chat the OPS-1 way (agent-config/ops-standard.md section 3).

Checks before deploying:
  - the working tree is clean and HEAD is the remote branch (default origin/v3),
  - every CI check of HEAD passed,
  - the alarm topic has at least one confirmed subscriber.
Then it shows `cdk diff`, deploys after a confirmation and writes the release
record to SSM (/ops/bedrock-chat/<stage>/release), whose version history is the
release log.

    scripts/deploy.py --profile <profile> --region <region> [--branch v3] [--yes]

Deployment values (bedrockRegion, enableBotStore, ...) come from the
git-ignored cdk/cdk.context.json.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "app"))
import ops_helper  # noqa: E402  (copied from agent-config/ops)

PROJECT = "bedrock-chat"
CHAT_STACK = "BedrockChatStack"


def run(*args: str, cwd: Path = ROOT, capture: bool = True) -> str:
    result = subprocess.run(
        args, cwd=cwd, check=True, text=True, capture_output=capture
    )
    return result.stdout.strip() if capture else ""


def fail(message: str) -> None:
    print(f"deploy: {message}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--profile", required=True)
    parser.add_argument("--region", required=True)
    parser.add_argument("--branch", default="v3")
    parser.add_argument(
        "--env-name", default="default", help="the CDK envName; default is prod"
    )
    parser.add_argument("--yes", action="store_true", help="deploy without asking")
    options = parser.parse_args()
    aws = ["--profile", options.profile, "--region", options.region]
    stage = "prod" if options.env_name == "default" else options.env_name

    if run("git", "status", "--porcelain"):
        fail("the working tree has changes; commit or stash them first")
    run("git", "fetch", "--quiet", "origin", options.branch)
    sha = run("git", "rev-parse", "HEAD")
    if sha != run("git", "rev-parse", f"origin/{options.branch}"):
        fail(f"HEAD is not origin/{options.branch}")

    # A merge commit on the branch runs the push workflows of the packages it
    # changes (ci-ok runs on pull requests), so every check of HEAD must pass.
    runs = json.loads(
        run(
            "gh", "api", f"repos/{{owner}}/{{repo}}/commits/{sha}/check-runs",
            "--jq", "[.check_runs[] | {name, status, conclusion, html_url}]",
        )
    )
    if not runs:
        fail(f"no CI checks for {sha[:12]}")
    unfinished = [r["name"] for r in runs if r["status"] != "completed"]
    failed = [
        r["name"] for r in runs
        if r["status"] == "completed"
        and r["conclusion"] not in ("success", "skipped", "neutral")
    ]
    if unfinished or failed:
        fail(f"CI of {sha[:12]}: unfinished {unfinished}, failed {failed}")
    passed = runs

    # JSON output: the CLI applies a text query to each page of the listing.
    topics = json.loads(
        run(
            "aws", "cloudformation", "list-stack-resources", "--stack-name", CHAT_STACK,
            "--query", "StackResourceSummaries[?ResourceType=='AWS::SNS::Topic'].PhysicalResourceId",
            "--output", "json", *aws,
        )
    )
    if len(topics) != 1:
        fail(f"expected one alarm topic in {CHAT_STACK}, found {len(topics)}")
    topic = topics[0]
    confirmed = run(
        "aws", "sns", "get-topic-attributes", "--topic-arn", topic,
        "--query", "Attributes.SubscriptionsConfirmed", "--output", "text", *aws,
    )
    if int(confirmed or 0) < 1:
        fail("the alarm topic has no confirmed subscriber; confirm the email first")

    cdk = ROOT / "cdk"
    context = ["-c", f"envName={options.env_name}"] if options.env_name != "default" else []
    env_args = ["env", f"AWS_PROFILE={options.profile}", f"AWS_REGION={options.region}",
                f"AWS_DEFAULT_REGION={options.region}"]
    run(*env_args, "npx", "cdk", "diff", "--all", *context, cwd=cdk, capture=False)
    if not options.yes and input("Deploy these changes? [y/N] ").strip().lower() != "y":
        fail("not deployed")
    run(*env_args, "npx", "cdk", "deploy", "--all", "--require-approval", "never",
        *context, cwd=cdk, capture=False)

    stacks = json.loads(
        run("aws", "cloudformation", "list-stacks", "--stack-status-filter",
            "CREATE_COMPLETE", "UPDATE_COMPLETE",
            "--query", "StackSummaries[?starts_with(StackName, 'BedrockChatStack') || starts_with(StackName, 'BedrockRegionResourcesStack')].StackName",
            "--output", "json", *aws)
    )
    record = ops_helper.release_record(
        project=PROJECT,
        stage=stage,
        git_sha=sha,
        dirty=False,
        # The functions are zip packages built from the commit; no images.
        image_digests={},
        deployer_arn=run("aws", "sts", "get-caller-identity", "--query", "Arn",
                         "--output", "text", *aws),
        ci_run=passed[0].get("html_url"),
        stacks=stacks,
    )
    run("aws", "ssm", "put-parameter", "--name", f"/ops/{PROJECT}/{stage}/release",
        "--type", "String", "--overwrite", "--value", json.dumps(record), *aws)
    print(f"deploy: {sha[:12]} deployed; release record /ops/{PROJECT}/{stage}/release")


if __name__ == "__main__":
    main()
