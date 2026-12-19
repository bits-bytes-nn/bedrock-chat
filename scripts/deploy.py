#!/usr/bin/env python3
"""Deploy bedrock-chat from a commit that passed CI, and record the release.

Checks before deploying:
  - the working tree is clean and HEAD is the remote branch (default origin/v3),
  - with --ci github (default): every GitHub check of HEAD and of the pull
    request merged as HEAD passed, ci-ok among them (the workflow in
    .github/workflows/ci.yml); with --ci none the operator vouches for CI,
  - the alarm topic has at least one confirmed subscriber (--allow-unwatched
    skips this; a first deployment, before the topic exists, skips it too).
Then it shows `cdk diff`, deploys after a confirmation and writes the release
record to SSM (/ops/bedrock-chat/<stage>/release), whose version history is the
release log.

    scripts/deploy.py --profile <profile> --region <region> [--branch v3] [--ci github|none]
        [--allow-unwatched] [--yes]

Deployment values (bedrockRegion, enableBotStore, ...) come from the
git-ignored cdk/cdk.context.json.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import NoReturn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "app"))
import ops_helper  # noqa: E402  (backend/app/ops_helper.py)

PROJECT = "bedrock-chat"


# Seconds for a gh, git or aws call; CDK commands run without a limit.
CALL_TIMEOUT = 300


def run(
    *args: str, cwd: Path = ROOT, capture: bool = True, timeout: float | None = CALL_TIMEOUT
) -> str:
    result = subprocess.run(
        args, cwd=cwd, check=True, text=True, capture_output=capture, timeout=timeout
    )
    return result.stdout.strip() if capture else ""


def fail(message: str) -> NoReturn:
    print(f"deploy: {message}", file=sys.stderr)
    sys.exit(1)


def check_runs(sha: str) -> list[dict]:
    """Every check run of a commit, across pages."""
    lines = run(
        "gh", "api", "--paginate", f"repos/{{owner}}/{{repo}}/commits/{sha}/check-runs",
        "--jq", ".check_runs[] | {name, status, conclusion, html_url}",
    )
    return [json.loads(line) for line in lines.splitlines() if line]


def merged_pull_request(sha: str) -> dict | None:
    """The pull request whose merge created this commit, if any."""
    pulls = json.loads(run("gh", "api", f"repos/{{owner}}/{{repo}}/commits/{sha}/pulls"))
    return next((p for p in pulls if p.get("merge_commit_sha") == sha), None)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--profile", required=True)
    parser.add_argument("--region", required=True)
    parser.add_argument("--branch", default="v3")
    parser.add_argument(
        "--env-name", default="default", help="the CDK envName; default is prod"
    )
    parser.add_argument(
        "--ci",
        choices=("github", "none"),
        default="github",
        help="how to check CI: GitHub check runs of the commit (needs gh), or not",
    )
    parser.add_argument(
        "--allow-unwatched",
        action="store_true",
        help="deploy although no one confirmed the alarm topic's subscription",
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

    ci_run = None
    if options.ci == "github":
        # ci-ok runs on pull requests; a merge commit runs only the push workflows
        # of the packages it changes (none for scripts/ or docs/). So the checks are
        # those of HEAD and of the pull request merged as HEAD, and ci-ok must be
        # among them.
        runs = check_runs(sha)
        pull = merged_pull_request(sha)
        if pull is not None:
            runs += check_runs(pull["head"]["sha"])
        ci_ok = next((r for r in runs if r["name"] == "ci-ok"), None)
        if ci_ok is None:
            fail(f"no ci-ok check for {sha[:12]} or a pull request merged as it")
        if ci_ok["conclusion"] != "success":
            fail(f"ci-ok of {sha[:12]} is {ci_ok['conclusion'] or ci_ok['status']}")
        unfinished = [r["name"] for r in runs if r["status"] != "completed"]
        failed = [
            r["name"] for r in runs
            if r["status"] == "completed"
            and r["conclusion"] not in ("success", "skipped", "neutral")
        ]
        if unfinished or failed:
            fail(f"CI of {sha[:12]}: unfinished {unfinished}, failed {failed}")
        ci_run = ci_ok.get("html_url")

    cdk = ROOT / "cdk"
    context = ["-c", f"envName={options.env_name}"] if options.env_name != "default" else []
    env_args = ["env", f"AWS_PROFILE={options.profile}", f"AWS_REGION={options.region}",
                f"AWS_DEFAULT_REGION={options.region}"]
    # The stacks of this environment and their Regions, as the app defines them.
    app_stacks = [
        (stack["name"], stack["environment"]["region"])
        for stack in json.loads(
            run(*env_args, "npx", "cdk", "ls", "--long", "--json", *context, cwd=cdk,
                timeout=None)
        )
    ]
    chat_stack = next((n for n, _ in app_stacks if n.endswith("BedrockChatStack")), None)
    if chat_stack is None:
        fail(f"no chat stack among {[n for n, _ in app_stacks]}")

    chat_region = next(r for n, r in app_stacks if n == chat_stack)
    try:
        run("aws", "cloudformation", "describe-stacks", "--stack-name", chat_stack,
            "--profile", options.profile, "--region", chat_region)
        first_deploy = False
    except subprocess.CalledProcessError as error:
        if "does not exist" not in (error.stderr or ""):
            fail(f"cannot read {chat_stack} in {chat_region}: {error.stderr}")
        first_deploy = True
    if first_deploy:
        # The alarm topic comes with the first deployment; confirm its email then.
        print(f"deploy: first deployment of {chat_stack}; the alarm topic check is skipped")
    else:
        # JSON output: the CLI applies a text query to each page of the listing.
        topics = json.loads(
            run(
                "aws", "cloudformation", "list-stack-resources", "--stack-name", chat_stack,
                "--query", "StackResourceSummaries[?ResourceType=='AWS::SNS::Topic'].PhysicalResourceId",
                "--output", "json", "--profile", options.profile, "--region", chat_region,
            )
        )
        confirmed = "0"
        if len(topics) == 1:
            confirmed = run(
                "aws", "sns", "get-topic-attributes", "--topic-arn", topics[0],
                "--query", "Attributes.SubscriptionsConfirmed", "--output", "text",
                "--profile", options.profile, "--region", chat_region,
            )
        elif not options.allow_unwatched:
            # For example a failed first deployment that was rolled back.
            fail(f"expected one alarm topic in {chat_stack}, found {len(topics)}")
        if (int(confirmed) if confirmed.isdigit() else 0) < 1 and not options.allow_unwatched:
            fail(
                "the alarm topic has no confirmed subscriber (set alarmEmail and confirm "
                "the email, or pass --allow-unwatched)"
            )

    run(*env_args, "npx", "cdk", "diff", "--all", *context, cwd=cdk, capture=False,
        timeout=None)
    if not options.yes:
        try:
            answer = input("Deploy these changes? [y/N] ")
        except EOFError:
            answer = ""
        if answer.strip().lower() != "y":
            fail("not deployed")

    def stack_status(name: str, region: str) -> str | None:
        try:
            return run("aws", "cloudformation", "describe-stacks", "--stack-name", name,
                       "--query", "Stacks[0].StackStatus", "--output", "text",
                       "--profile", options.profile, "--region", region)
        except subprocess.TimeoutExpired:
            fail(f"reading the status of {name} in {region} timed out")
        except subprocess.CalledProcessError as error:
            # Not deployed (CDK skips a stack without resources); any other
            # failure (an expired session, throttling) stops the record.
            if "does not exist" in (error.stderr or ""):
                return None
            fail(f"cannot read the status of {name} in {region}: {error.stderr}")

    try:
        run(*env_args, "npx", "cdk", "deploy", "--all", "--require-approval", "never",
            *context, cwd=cdk, capture=False, timeout=None)
    except subprocess.CalledProcessError:
        statuses = {name: stack_status(name, region) for name, region in app_stacks}
        fail(f"cdk deploy failed; no release recorded. Stack statuses: {statuses}")

    stacks = [
        name for name, region in app_stacks
        if stack_status(name, region) in ("CREATE_COMPLETE", "UPDATE_COMPLETE")
    ]
    record = ops_helper.release_record(
        project=PROJECT,
        stage=stage,
        git_sha=sha,
        dirty=False,
        # CDK builds the functions (zip and container images) from the commit;
        # the image digests are in the deployed templates, so not repeated here.
        image_digests={},
        deployer_arn=run("aws", "sts", "get-caller-identity", "--query", "Arn",
                         "--output", "text", *aws),
        ci_run=ci_run,
        stacks=stacks,
    )
    run("aws", "ssm", "put-parameter", "--name", f"/ops/{PROJECT}/{stage}/release",
        "--type", "String", "--overwrite", "--value", json.dumps(record), *aws)
    print(f"deploy: {sha[:12]} deployed; release record /ops/{PROJECT}/{stage}/release")


if __name__ == "__main__":
    main()
