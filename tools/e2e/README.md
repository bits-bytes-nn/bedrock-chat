# End-to-end checks

Checks of a deployed bedrock-chat, run as a temporary Cognito user that has no
groups. The user and all of its data (conversations, large messages, related
documents) are deleted afterwards, also when a check fails.

They call Amazon Bedrock and write to the deployment, so run them only for a
deployment you may test and with the approval your rules require. A full
`smoke` run sends two short turns to every offered model (about 30 models,
well under 1 USD); `ux` sends one and `instructions` three.

## Run

Prerequisites: Node.js, the AWS CLI signed in to the deployment account, rights
to create and delete users in its Cognito user pool, and `backend/.venv` (used
for `backend/scripts/delete_user_data.py`).

```sh
cd tools/e2e
npm ci
npx playwright install chromium   # or set PLAYWRIGHT_CHROMIUM to a local Chromium
node run.mjs smoke --profile <profile> --region <region> [model ...]
node run.mjs ux --profile <profile> --region <region>
node run.mjs instructions --profile <profile> --region <region>
node run.mjs history --profile <profile> --region <region>
node run.mjs eval --profile <profile> --region <region> [model ...]
node run.mjs search-off --profile <profile> --region <region>
```

The endpoints come from the outputs of `BedrockChatStack` (`--stack` for
another name). A run exits with 1 and prints `FAIL` lines when a check fails.

| Check | What it verifies |
|---|---|
| `smoke` | Every offered model (or the listed ones) answers two turns through the WebSocket API with the right numbers, and the stored answer equals the streamed one. |
| `ux` | The model picker shows the saved model, the reasoning toggle survives a reload, a new chat gets its address and a reload shows it, with no console errors. |
| `instructions` | Custom instructions saved from the menu reach a new chat, that chat keeps them after they change, and a later chat uses the new ones. |
| `history` | The history page's title filter finds a chat (ignoring case) and hides it for another title, and the chat's Markdown export holds its title, question and answer. |
| `eval` | The fixed eval set ([fixtures/eval.json](fixtures/eval.json)) for each listed model (default Claude 5.5 Haiku): cases passed by rules that do not depend on wording (facts, language, formats), and the time to first text. Compare models or prompt changes on the same set; `EVAL_OUT=<file>` keeps the details. The rules are unit-tested with `node --test lib/score.test.mjs`. |
| `search-off` | With the bot store off, the page shows no search entry points and makes no failing requests. |
