# Decisions

Measured results and operator decisions, newest first. The operating rules that
follow from them are in the code and in [ADMINISTRATOR.md](./ADMINISTRATOR.md);
this file records why, so that a settled question is not reopened without new
evidence.

## 2026-12-13: Operator decisions on budget, sign-in and memory

Do not propose these again without new evidence or the operator asking.

- No monthly budget, cost allocation tags or cost anomaly monitor for now; the
  daily chat cost alarm (10 USD in this deployment) watches the spending. This
  is an exception to OPS-1, which asks for a budget per product project.
- No MFA, and refresh tokens keep Cognito's default of 30 days.
- Custom instructions, as recommended: the user's own instructions for every
  new chat, taken into a conversation when it starts. No memory across
  conversations for now (wrong facts, injected "remember this" text, and a
  review UI, for little gain over the instructions).

## 2026-12-13: OPS-1 adoption and its exceptions

The operator's cross-project standard (OPS-1, kept outside this repository)
applies to this fork as a `product` stage project.

- Adopted: `Project`/`Stage`/`ManagedBy` tags on every stack (the old
  `CDKEnvironment` tag is gone; no cost allocation tag was active, so no cost
  history is split), a usage event and the `Ops/CostUSD` metric per paid call,
  JSON log records with a run id in Lambda, alarm names
  `bedrock-chat-<stage>-<condition>` with OK notifications, and
  `scripts/deploy.py` (clean tree, HEAD is the remote branch, CI passed, a
  confirmed alarm subscriber, then the release record in SSM).
- Exception, review by 2027-03-31: the alarm topic keeps its name. Renaming it
  creates a new topic whose email subscription must be confirmed again.
- Exception, review by 2027-03-31: an answer writes one usage event for all of
  its model calls. Strands reports the usage of an agent run, not of each call;
  `model_calls` in the answer metrics gives the count.

## 2026-12-13: The bot store is off

The OpenSearch Serverless collection and two ingestion pipelines cost about
$578 in 30 days while bot search and conversation search had no calls. With
`enableBotStore` false the page hides those searches. Turning it on again
rebuilds the index from DynamoDB.

## 2026-12-13: Tavily failures are an account limit

Tavily's HTTP 433 means the account's pay-as-you-go limit; every key of the
account shares it, so a separate key does not help. The operator raises the
limit; an AgentCore fallback is not built, because its terms require showing
the sources of every answer that uses it.

## 2026-11: Claude caches for an hour

A simulation over 30 days of real conversations: no cache $27.76, five-minute
cache $24.00, one-hour cache $21.31. `CLAUDE_CACHE_TTL` is `1h`; re-measure with
the answer metrics before changing it.

## 2026-11: No routing to a cheaper model

A blind comparison of 15 real first turns (Opus 5.5 8, Sonnet 5.5 7) did not
justify routing; the model stays the user's choice.
