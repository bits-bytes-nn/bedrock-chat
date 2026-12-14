# Decisions

The decisions in force for this fork, newest first, each with its reason, date and status, so that a settled question is not reopened without new evidence. How to operate the result is in the code, the [README](../README.md) and [ADMINISTRATOR.md](./ADMINISTRATOR.md). Superseded decisions are removed.

## 2026-12-14: Error alarms fire on one failure

- Decision: the error alarms fire on one failure in their period instead of five. The daily chat cost alarm keeps the deployment's value.
- Reason: in the 30 days to 2026-12-13 no alarm fired and the APIs answered no 5xx, so one failure is an answer a user did not get, not noise. The peak day cost 4.01 USD.
- Status: accepted (#110).

## 2026-12-14: No extra retry for Bedrock server errors

- Decision: no retry layer is added beyond botocore's retries before a stream starts; an `internalServerException` that reaches an answer fails it, and the e2e checks report it instead of retrying.
- Reason: it occurred once in 30 days of logs, and three reruns of the failed e2e check passed.
- Status: accepted (#114); revisit if the logs show it more often.

## 2026-12-13: Operator decisions on budget, sign-in and memory

Do not propose these again without new evidence or the operator asking.

- Decision: no monthly budget, cost allocation tags or cost anomaly monitor for now; the daily chat cost alarm (10 USD in this deployment) watches the spending.
  - Reason: the operator's choice. It is an exception to OPS-1, which asks for a budget per product project.
- Decision: no MFA, and refresh tokens keep Cognito's default of 30 days.
  - Reason: the operator's choice.
- Decision: custom instructions instead of memory. The user's own instructions apply to every new chat and are taken into a conversation when it starts; there is no memory across conversations for now.
  - Reason: memory brings wrong facts, injected "remember this" text and a review UI, for little gain over the instructions.
- Status: accepted. Custom instructions are built (#97).

## 2026-12-13: OPS-1 adoption and its exceptions

- Decision: the operator's cross-project standard (OPS-1, kept outside this repository) applies to this fork as a `product` stage project: `Project`/`Stage`/`ManagedBy` tags on every stack, a usage event and the `Ops/CostUSD` metric per paid call, JSON logs with a run id in Lambda, alarm names `bedrock-chat-<stage>-<condition>` with OK notifications, and deploys through `scripts/deploy.py` with a release record in SSM.
- Reason: one standard for cost, logs, audit, alarms and tags across the operator's projects. Replacing the old `CDKEnvironment` tag split no cost history, because no cost allocation tag was active.
- Status: accepted (#95), with these exceptions:
  - The alarm topic keeps its name; renaming it creates a new topic whose email subscription must be confirmed again. Review by 2027-03-31.
  - An answer writes one usage event for all of its model calls, because Strands reports the usage of an agent run, not of each call; `model_calls` in the answer metrics gives the count. Review by 2027-03-31.

## 2026-12-13: The bot store is off

- Decision: `enableBotStore` is false in this deployment, which hides bot search and conversation search.
- Reason: the OpenSearch Serverless collection and two ingestion pipelines cost about $578 in 30 days while bot search and conversation search had no calls.
- Status: accepted. Turning it on again rebuilds the index from DynamoDB.

## 2026-12-13: Tavily failures are an account limit

- Decision: the operator raises Tavily's account limit when it is reached; no second key and no AgentCore fallback.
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
