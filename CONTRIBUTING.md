# Contributing

This repository is a fork, [bits-bytes-nn/bedrock-chat](https://github.com/bits-bytes-nn/bedrock-chat), of [aws-samples/bedrock-chat](https://github.com/aws-samples/bedrock-chat). This guide covers changes to the fork. A change that would help every user of the sample can also be proposed upstream, under upstream's own guidelines.

## Reporting problems

Issues are turned off on this fork. Describe the problem, with the steps that reproduce it, in the pull request that fixes it. Problems in upstream behaviour can be reported in the upstream issue tracker.

## Contributing via pull requests

1. Branch off the latest `origin/v3`. Name the branch `<type>/<short-description>` with a [Conventional Commits](https://www.conventionalcommits.org/) type, for example `fix/deploy-topic-lookup` or `feat/custom-instructions`. The types in use are `feat`, `fix`, `test`, `docs`, `chore`, `ci`, `perf`, `refactor` and `style`.
2. Keep a pull request to one change that can be reviewed and reverted on its own. Do not mix reformatting or unrelated refactoring into it.
3. Write commit messages and the pull request title in English as `<type>: <summary>`, for example `fix: keep the answer when the connection drops while it is written`. The body says why the change is needed and how it was verified.
4. Run the local checks below, and add or update tests and docs as described in [Tests](#tests) and [Documentation](#documentation).
5. Open the pull request against `v3`.

Every pull request to `v3` runs [.github/workflows/ci.yml](.github/workflows/ci.yml). It calls the reusable workflows `backend.yml`, `cdk.yml` and `frontend.yml`, and its `ci-ok` job succeeds only if all three succeeded. `ci-ok` is the required status check of `v3`, also for administrators, so a change reaches `v3` only through a pull request with a green `ci-ok`. Force pushes to `v3` and deleting it are not allowed. Pushes to `v3` run the same per-package workflows again, filtered by the paths in each workflow.

Merging does not deploy. `scripts/deploy.py` deploys only a commit that is `origin/v3` and whose checks, `ci-ok` among them, passed; see [Deploying](docs/ADMINISTRATOR.md#deploying) in the administrator guide and the end-to-end checks in [tools/e2e](tools/e2e/README.md).

## Local checks

Requirements: Python 3.13 with Poetry 2.2.1 (the version in the `backend/poetry.lock` header), Node.js 22 (`.nvmrc`), npm 11 for the frontend, and Docker for the CDK tests, which bundle Lambda code in containers.

Install the dependencies once:

```sh
(cd backend && poetry install)   # creates backend/.venv (poetry.toml sets in-project)
(cd frontend && npm ci)
(cd cdk && npm ci)
```

Then run the main CI checks from the repository root with [Lefthook](https://github.com/evilmartians/lefthook):

```sh
lefthook run check   # or: npx lefthook run check
```

It runs these commands, the same ones CI runs:

| Package | Directory | Commands |
|---|---|---|
| Backend | `backend/` | `poetry run black --check .`, `poetry run mypy --config-file mypy.ini .`, `poetry run pytest` |
| Frontend | `frontend/` | `npm run lint`, `npx vitest run`, `npm run build` |
| CDK | `cdk/` | `npx tsc --noEmit -p .`, `npm test` |

CI also runs these, which `lefthook run check` does not:

- Backend: starts the API with `poetry run uvicorn app.main:app --host 127.0.0.1 --port 8000` and requests `/health`, then builds `backend/Dockerfile` and `backend/lambda.Dockerfile`.
- CDK: `npx cdk synth --quiet`.

The backend unit tests run in CI with fake AWS credentials; `backend/tests/conftest.py` sets the same fake credentials locally whenever the `aws` tests are deselected, so a local profile is never used. Some backend tests read frontend and CDK files (the model list, error codes, attachment limits, stack names, alarm log terms; see the `paths` in [backend.yml](.github/workflows/backend.yml)), so a frontend or CDK change can fail a backend test.

`tools/e2e` is not part of CI. When you change its scoring rules or [fixtures/eval.json](tools/e2e/fixtures/eval.json), run `node --test lib/score.test.mjs` in `tools/e2e`.

`lefthook install` adds a pre-commit hook that runs `black` (and stages its fixes) and `mypy` on staged backend Python files, and `eslint --fix` on staged frontend `.ts`/`.tsx` files. Prettier is not run, because CI does not check it.

## Tests

- A bug fix comes with a regression test at the lowest layer that reproduces the bug: `pytest` in `backend/tests`, `vitest` next to the frontend code (`__tests__`), `jest` in `cdk/test`, or `node --test` for the e2e scoring rules.
- New behaviour comes with tests. Values shared across packages, such as the model catalog, error codes and alarm log terms, are kept in line by tests; extend them instead of copying a value.
- Backend unit tests must not reach AWS or the internet. Tests that only need DynamoDB use the in-memory tables of the `dynamodb_tables` fixture ([moto](https://github.com/getmoto/moto)). Mark a test `@pytest.mark.aws` only if it needs other real AWS services or internet access; these are deselected by default and run with `poetry run pytest -m aws` against a deployed stack (see [backend/README.md](backend/README.md#tests)). Markers are strict, so an unknown marker fails.
- UI text is added in English first; Japanese and Korean must have every English key (`frontend/src/i18n/__tests__/localeKeys.test.ts`).
- No flaky tests. Do not hide a failure with retries; remove the dependence on time, random values and ordering instead, and inject clocks and waits rather than sleeping. Do not assert the exact wording of a model answer; the e2e eval set scores rules that do not depend on wording, and its rules are not tuned to one model's answers.
- The checks in `tools/e2e` call Amazon Bedrock and write to a deployment, so they are run against a deployment after it is deployed, with the operator's approval, not in CI.

## Documentation

Update the docs in the same pull request as the change:

- [README.md](README.md): features, parameters, defaults and alarms; user-visible changes go to [CHANGELOG.md](CHANGELOG.md). The Korean translations of the README, [ADMINISTRATOR](docs/ADMINISTRATOR.md), [LOCAL_DEVELOPMENT](docs/LOCAL_DEVELOPMENT.md), [AGENT](docs/AGENT.md) and [PUBLISH_API](docs/PUBLISH_API.md) (`docs/*_ko-KR.md`) are maintained with them; the other translations describe upstream and are not updated.
- [docs/ADMINISTRATOR.md](docs/ADMINISTRATOR.md): operation, deploys, upgrades, recovery runbooks and monitoring.
- [CHANGELOG.md](CHANGELOG.md): one line for a change that users or operators notice, with its pull request number, under the month it was deployed.
- [docs/decisions.md](docs/decisions.md): a decision with its reason, such as a measured choice or an operator decision, so that it is not reopened without new evidence. Procedures belong in ADMINISTRATOR.md, not there.
- [backend/README.md](backend/README.md) and [tools/e2e/README.md](tools/e2e/README.md) when the backend structure, its environment variables, scripts or the e2e checks change.

## Code of Conduct

This project has adopted the [Amazon Open Source Code of Conduct](https://aws.github.io/code-of-conduct). For more information see the [Code of Conduct FAQ](https://aws.github.io/code-of-conduct-faq) or contact opensource-codeofconduct@amazon.com with any additional questions or comments.

## Security issue notifications

Do not report a potential security issue in a public pull request or issue. For the upstream code, notify AWS/Amazon Security through the [vulnerability reporting page](https://aws.amazon.com/security/vulnerability-reporting/).

## Licensing

See the [LICENSE](LICENSE) file for the project's licensing. You will be asked to confirm the licensing of your contribution.
