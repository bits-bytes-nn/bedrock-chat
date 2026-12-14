// node run.mjs <smoke|ux|instructions|history|recovery|eval|search-off|screens> --profile <p> --region <r> [model ...]
import { parseArgs } from 'node:util';
import { awsCli, stackEndpoints } from './lib/aws.mjs';
import { withTemporaryUser } from './lib/user.mjs';
import { signIn } from './lib/browser.mjs';
import * as checks from './checks.mjs';

const { values, positionals } = parseArgs({
  options: {
    profile: { type: 'string' },
    region: { type: 'string' },
    stack: { type: 'string' },
    // The model of the single-model checks; default: the deployment's default model.
    model: { type: 'string' },
    // The judge of the eval cases about meaning; default: the deployment's default model.
    'judge-model': { type: 'string' },
  },
  allowPositionals: true,
});
const [name, ...models] = positionals;
const check = {
  smoke: checks.smoke,
  ux: checks.ux,
  instructions: checks.instructions,
  eval: checks.evaluate,
  history: checks.history,
  recovery: checks.recovery,
  'search-off': checks.searchOff,
  screens: checks.screens,
}[name];
if (!check || !values.profile || !values.region) {
  console.error('usage: node run.mjs <smoke|ux|instructions|history|recovery|eval|search-off|screens> --profile <p> --region <r> [--model <id>] [--judge-model <id>] [model ...]');
  process.exit(2);
}
// A stray rejection (a browser wait that outlived its check) would end the
// process before the temporary user is deleted; record it as a failure.
process.on('unhandledRejection', (error) => {
  console.error(`FAIL unhandled: ${error?.message ?? error}`);
  process.exitCode = 1;
});
const cli = { profile: values.profile, region: values.region };
const aws = awsCli(cli);
const endpoints = stackEndpoints(aws, values.stack);

const failures = await withTemporaryUser(
  { aws, cli, userPoolId: endpoints.userPoolId, tables: endpoints.tables },
  async (user) => {
    const session = await signIn(endpoints.appUrl, user);
    try {
      return await check({ endpoints, session, models, model: values.model, judgeModel: values['judge-model'] });
    } finally {
      await session.browser.close();
    }
  }
);
for (const failure of failures) console.error(`FAIL ${failure}`);
console.log(failures.length ? `${name}: ${failures.length} failure(s)` : `${name}: passed`);
// A failed cleanup sets process.exitCode; an explicit 0 would hide it.
process.exit(failures.length ? 1 : (process.exitCode ?? 0));
