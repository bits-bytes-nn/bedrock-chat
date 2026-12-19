# Changelog

Changes of this fork (bits-bytes-nn/bedrock-chat) that users and operators notice, by the month they were deployed. Pull request numbers refer to the fork; decisions and their reasons are in [docs/decisions.md](docs/decisions.md).

## 2026-12

### Users

- After a lost connection, the recovered answer replaces the streamed text and the chat goes on (it could leave unsaved messages that broke the next send) (#123).
- Grok 4.7 follow-ups no longer fail now and then: earlier reasoning is not sent back to it (#120).
- Custom instructions in the menu, used by every new chat (#97).
- Chat history: filter by title, export a chat as Markdown (#104, #106).
- Answers read better: Korean-first fonts, tables with a header and stripes, one frame for code with its language, display math, citations that skip code and math (#91, #96, #101).
- An answer survives a dropped connection: the page waits for the saved answer and says so (#92, #103, #108).
- Regenerate is in the last answer's action row; the input lines up with the messages; the model picker opens centred (#108).
- A new chat keeps its address and the reasoning choice across reloads (#86).
- Old conversations on retired models name the model and can be read but not continued (#109, #112, #113).
- Models: one catalog served by the backend, Grok 4.7, Claude Haiku 5.5 for knowledge base parsing, requests capped at each model's output limit (#86, #90, #93).
- The contextual grounding check of bot guardrails works (#89).

### Operators

- `bin.sh` deploys the repository it was cloned from (`--repo-url` defaults to its `origin`) and says which one; the upstream `CODEOWNERS` is removed (#122).
- A Bedrock stream's server error before its first content is retried up to twice (#119).
- No ties to one deployment: `scripts/deploy.py --ci none` and `--allow-unwatched`, first deployments with it; default and title models fall back to models the deployment offers; the e2e checks use the deployment's default model or `--model` (#118).
- `scripts/deploy.py`: deploys a commit of the remote branch whose CI passed, after `cdk diff`, and writes a release record to SSM (#95, #98, #99, #102, #105, #106).
- Operations conventions: usage events and `Ops/CostUSD` by component, JSON logs with a run id, Project/Stage/ManagedBy tags, alarms named `bedrock-chat-<stage>-*` that also report recovery (#95, #102).
- A CloudWatch dashboard `bedrock-chat-<stage>-<region>`; error alarms fire on one failure (#110, #112).
- A content security policy for the web app (#94, #102).
- The large message bucket keeps earlier versions for 30 days, with a restore runbook (#107, #112).
- `tools/e2e`: smoke, ux, instructions, history, recovery, eval, search-off and screens checks against a deployment (#94, #100, #107, #111, #123).
- No idle cost for an unused bot store or for IP allow lists that allow every address (#87); deployment values live in the git-ignored `cdk/cdk.context.json` (#88).

## 2026-11

### Users

- Stop button that ends the Bedrock stream (#82, #83).
- Continue cut-off answers on every model (#80).
- AgentCore Web Search as an internet search engine; GPT-6.2 (#81); GPT-6.1 Terra (#72).
- Agent answers stop after 20 model calls; shared knowledge base documents are removed with their bot; keyboard access (#79).
- Models not offered in the Region are hidden; DeepSeek-R1 and Llama 3.3 70B retired (#76, #77).
- Pasting from Office apps pastes the text instead of a picture of it; pasted images are drawn on white (#75).

### Operators

- 1-hour Claude prompt cache; answer metrics in the logs (#82, #84).
- Pull requests need the single required check `ci-ok` (#74).
- The app client no longer allows plain password sign-in (`USER_PASSWORD_AUTH`) (#77).
- Upstream changes through aws-samples/bedrock-chat #1190 (#78).
