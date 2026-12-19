# End-to-end checks

Checks of a deployed bedrock-chat, run in a browser and over the APIs as a temporary Cognito user without groups. The user and its data (conversations, settings, large messages, related documents) are deleted when the check ends, also when it fails, as long as the AWS session is still valid (see [Cleanup](#cleanup)).

The checks call Amazon Bedrock and write to the deployment, so run them only against a deployment you may test, with the approval your rules require. They are not part of CI. A full `smoke` run sends two short turns to every offered model (about 30 models, well under 1 USD); `ux` and `history` send one, `instructions` three, `screens` one, and `eval` ten per model.

## Run

Prerequisites:

- Node.js 22 (`../../.nvmrc`).
- The AWS CLI, signed in with a profile for the deployment account that may create, read and delete users in its Cognito user pool, read the stack outputs, and delete the user's items in its tables and objects in its buckets. The session must stay valid until the run ends.
- `backend/.venv` with the backend dependencies (`poetry install` in `backend`), used to run `backend/scripts/delete_user_data.py`.
- Chromium for Playwright: `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM` to the path of a local Chromium executable.

```sh
cd tools/e2e
npm ci
npx playwright install chromium   # or: export PLAYWRIGHT_CHROMIUM=/path/to/chromium
node run.mjs smoke --profile <profile> --region <region> [model ...]
node run.mjs ux --profile <profile> --region <region>
node run.mjs instructions --profile <profile> --region <region>
node run.mjs history --profile <profile> --region <region>
node run.mjs recovery --profile <profile> --region <region>
node run.mjs eval --profile <profile> --region <region> [--judge-model <id>] [model ...]
node run.mjs search-off --profile <profile> --region <region>
SCREENS_DIR=<folder> node run.mjs screens --profile <profile> --region <region>
```

The single-model checks (`ux`, `instructions`, `history`, `recovery`, `screens`, and `eval` without models) use the deployment's default model; `--model <id>` picks another offered one. Before it creates the temporary user, a run checks that the cleanup's Python AWS session works, so that no user is left behind when a session has expired. The AWS CLI calls take the profile and Region from the options, not from the shell. The endpoints, user pool, tables and bucket come from the outputs of `BedrockChatStack` (`--stack <name>` for another stack name). A run prints `FAIL` lines and exits with 1 when a check fails; it exits with 2 for an unknown check or a missing `--profile` or `--region`.

| Check | What it verifies |
|---|---|
| `smoke` | Every model offered by `/config/global`, or each listed one, answers two turns over the WebSocket API with the right numbers (reasoning is requested), and the stored answer equals the streamed one. A listed model that the deployment does not offer is a failure. |
| `ux` | The model picker shows a saved model other than the default one (or `--model`), the reasoning toggle survives a reload, a presentation uploads to S3 through its presigned URL and its conversion starts (a failed conversion shows as a console error), a new chat gets its address and a reload shows its answer, with no console errors. |
| `instructions` | Custom instructions saved from the menu dialog are stored as typed and reach a new chat, that chat keeps them after they change, and a chat started after the change uses the new ones. |
| `history` | The history page's title filter finds a chat (ignoring case) and hides it for another title, and the chat's Markdown export holds its title, question and answer under the file name `<title>.md`. With the bot store's search on, the filter is not checked, only the export. |
| `recovery` | A connection lost while an answer streams (the check closes the page's WebSocket after the first text): the page waits for the saved answer and shows it, and the next message continues the conversation. It fails if the drop did not happen. |
| `eval` | The fixed eval set ([fixtures/eval.json](fixtures/eval.json), ten first turns) for each listed model (default: the deployment's default model, or `--model`): the cases passed by rules that do not depend on wording (facts, language, formats) and the median time to first text. A failed request, or a judge reply without a verdict, is a failure; a low score is a result. Compare models or prompt changes on the same set, and do not tune the rules to one model's answers. `EVAL_OUT=<file>` writes every answer and the rules it broke. The case about invented facts is a question of meaning, so a judge model (`--judge-model`, default the deployment's default model; a run says when a model judges itself) grades it by a fixed rubric and answers `{"pass": true|false}`, which the script parses strictly; the judge's call goes through the deployment like a chat. |
| `search-off` | With the bot store off, the page shows no Discover link or conversation search, the Discover page says the bot store is off, and no request fails. With search on, it fails with "nothing to check". |
| `screens` | Screenshots for a design review, into `SCREENS_DIR`: a conversation with a table, code, math and a list, the empty chat and the history page, at 1440 and 390 pixels wide, light and dark, plus the open model picker. It fails when `SCREENS_DIR` is not set or the conversation's answer fails. |

The scoring rules of `eval` are unit-tested without AWS:

```sh
node --test lib/score.test.mjs
```

## Cleanup

When the check ends, `lib/user.mjs` runs `backend/scripts/delete_user_data.py` for the user's `sub` with the same profile and Region, then deletes the user with `aws cognito-idp admin-delete-user`. Both need valid credentials; a failed user deletion prints `FAIL deleting the temporary user …` and sets exit code 1. If the session expired during the run (for example an SSO session), or the run was interrupted with Ctrl-C, the temporary user and its data are left behind. A failed data deletion prints `FAIL deleting the data of user <sub>` and sets exit code 1.

To remove leftover users, sign in again and find them; their email is `e2e-<timestamp>@example.com`:

```sh
aws cognito-idp list-users --user-pool-id <user-pool-id> --filter 'email ^= "e2e-"' \
  --query 'Users[].[Username, Attributes[?Name==`sub`].Value | [0]]' --output text \
  --profile <profile> --region <region>
```

For each user, delete its data from `backend` (drop `--yes` to only list what would be deleted), then the user:

```sh
cd backend
PYTHONPATH=. AWS_PROFILE=<profile> REGION=<region> \
  CONVERSATION_TABLE_NAME=<ConversationTableNameV3 output> BOT_TABLE_NAME=<BotTableNameV3 output> \
  LARGE_MESSAGE_BUCKET=<LargeMessageBucketName output> \
  .venv/bin/python scripts/delete_user_data.py <sub> --yes
aws cognito-idp admin-delete-user --user-pool-id <user-pool-id> --username <username> \
  --profile <profile> --region <region>
```

The user pool id and the table and bucket names are the `AuthUserPoolId...`, `ConversationTableNameV3...`, `BotTableNameV3...` and `LargeMessageBucketName...` outputs of `BedrockChatStack`.
