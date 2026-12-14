# Decisions

The decisions in force for this fork, newest first: design decisions that apply to every deployment, and the maintainer's choices for the fork's own deployment (marked "maintainer's deployment"), which another deployment may decide differently through its parameters. Each has its reason, date and status, so that a settled question is not reopened without new evidence. How to operate the result is in the code, the [README](../README.md) and [ADMINISTRATOR.md](./ADMINISTRATOR.md). Superseded decisions are removed.

## 2026-12-14: Error alarms fire on one failure

- Decision: the error alarms fire on one failure in their period instead of five. The daily chat cost alarm stays a parameter.
- Reason: in the maintainer's deployment, in the 30 days to 2026-12-13, no alarm fired and the APIs answered no 5xx, so one failure is an answer a user did not get, not noise. The peak day cost 4.01 USD.
- Status: accepted (#110).

## 2026-12-14: bin.sh deploys the repository it was cloned from

- Decision: `bin.sh --repo-url` defaults to the clone's `origin` (as HTTPS), falling back to upstream aws-samples; the fork has no `CODEOWNERS` (upstream's named upstream maintainers).
- Reason: a fork's user who runs `bin.sh` from their clone expects their own code; the old default deployed upstream silently. This replaces the earlier choice to keep the upstream default.
- Status: accepted.

## 2026-12-14: Grok does not get earlier reasoning back

- Decision: stored reasoning is not sent back to Grok 4.7 (`replays_reasoning` in `backend/app/model_registry.py`), also not that of an answer being continued; answers and tool steps still are.
- Reason: through the app, Grok follow-ups failed with `internalServerException` in 3 of 6 runs even after retries; without the reasoning, 10 of 10 passed. Direct probes pointed the same way (3 of 36 failed with it, 0 of 20 without), though too few to decide alone. Bedrock does not need reasoning across turns.
- Status: accepted (#120).

## 2026-12-14: Retry a Bedrock stream's server error before its first content

- Decision: a stream that reports `internalServerException` or `serviceUnavailableException` before its first content is sent again, up to twice with growing, jittered waits; after content has reached the user, the error fails the answer.
- Reason: Grok 4.7 follow-ups met it in about one of six runs (2026-12-14), while direct Converse calls of the same turns succeeded 24 of 24, so it is transient; before any content a new request repeats nothing. This replaces the decision of #114 not to retry, taken when it had been seen once. A stop during the wait sends no new request. Bedrock reports no usage for a failed attempt, so its cost, if any, is not recorded.
- Status: accepted (#119).

## 2026-12-13: Budget, sign-in and memory

Do not propose these again without new evidence or the maintainer asking.

- Decision (maintainer's deployment): no monthly budget, cost allocation tags or cost anomaly monitor for now; the daily chat cost alarm (`dailyChatCostAlarmUsd`, 10 USD there) watches the spending.
  - Reason: the maintainer's choice.
- Decision: the app sets up no MFA, and refresh tokens keep Cognito's default of 30 days; a deployment can add MFA in its user pool or identity provider.
  - Reason: the maintainer's choice.
- Decision: custom instructions instead of memory. The user's own instructions apply to every new chat and are taken into a conversation when it starts; there is no memory across conversations for now.
  - Reason: memory brings wrong facts, injected "remember this" text and a review UI, for little gain over the instructions.
- Status: accepted. Custom instructions are built (#97).

## 2026-12-13: Operations conventions

- Decision: the fork follows the maintainer's cross-project operations conventions (described for this repository in [ADMINISTRATOR.md](./ADMINISTRATOR.md)): `Project`/`Stage`/`ManagedBy` tags on every stack, a usage event and the `Ops/CostUSD` metric per paid call, JSON logs with a run id in Lambda, alarm names `bedrock-chat-<stage>-<condition>` with OK notifications, and deploys through `scripts/deploy.py` with a release record in SSM.
- Reason: one convention for cost, logs, audit, alarms and tags across projects. `backend/app/ops_helper.py` is a vendored copy of the shared helper, kept identical to it. Replacing the old `CDKEnvironment` tag split no cost history, because no cost allocation tag was active.
- Status: accepted (#95), with these exceptions:
  - The alarm topic keeps its name; renaming it creates a new topic whose email subscription must be confirmed again. Review by 2027-03-31.
  - An answer writes one usage event for all of its model calls, because Strands reports the usage of an agent run, not of each call; `model_calls` in the answer metrics gives the count. Review by 2027-03-31.

## 2026-12-13: The bot store is off in the maintainer's deployment

- Decision (maintainer's deployment): `enableBotStore` is false there, which hides bot search and conversation search; the parameter's default stays `true`.
- Reason: the OpenSearch Serverless collection and two ingestion pipelines cost about $578 in 30 days while bot search and conversation search had no calls.
- Status: accepted. Turning it on again rebuilds the index from DynamoDB.

## 2026-12-13: Tavily failures are an account limit

- Decision: when Tavily's account limit is reached, the operator raises it; the app adds no second key and no AgentCore fallback.
- Reason: Tavily's HTTP 433 means the account's pay-as-you-go limit, which every key of the account shares, so a separate key does not help. AgentCore Web Search's terms require showing the sources of every answer that uses it, so it is not a silent fallback.
- Status: accepted.

## 2026-11: Claude caches for an hour

- Decision: Claude prompt cache points live for an hour (`CLAUDE_CACHE_TTL` is `1h` in `backend/app/model_registry.py`).
- Reason: a simulation over 30 days of real conversations: no cache $27.76, five-minute cache $24.00, one-hour cache $21.31.
- Status: accepted (#82). Re-measure with the answer metrics before changing it.

## 2026-11: No routing to a cheaper model

- Decision: answers are not routed to a cheaper model; the model stays the user's choice.
- Reason: a blind comparison of 15 real first turns (Opus 5.5 8, Sonnet 5.5 7) did not justify routing.
- Status: accepted.
