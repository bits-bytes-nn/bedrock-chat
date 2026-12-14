// A temporary Cognito user without groups, removed with its data afterwards.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../backend');

/** Run the cleanup script's Python with the deployment's credentials. */
const cleanupEnv = (cli, tables) => ({
  // Not the shell's static keys or a local DynamoDB endpoint, which boto3 would
  // prefer to the profile and so clean up elsewhere.
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'DDB_ENDPOINT_URL', 'AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_DYNAMODB', 'AWS_ENDPOINT_URL_S3'].includes(name)
    )
  ),
  PYTHONPATH: '.',
  AWS_PROFILE: cli.profile,
  AWS_REGION: cli.region,
  REGION: cli.region,
  CONVERSATION_TABLE_NAME: tables.conversation,
  BOT_TABLE_NAME: tables.bot,
  LARGE_MESSAGE_BUCKET: tables.largeMessageBucket,
});

export const withTemporaryUser = async ({ aws, cli, userPoolId, tables }, use) => {
  // The cleanup uses the AWS SDK for Python, whose session can expire while the
  // CLI's cached credentials still work; check it before creating anything, so
  // that no user is left behind.
  try {
    execFileSync(
      path.join(backend, '.venv/bin/python'),
      ['-c', 'import boto3; boto3.client("sts").get_caller_identity()'],
      { cwd: backend, stdio: 'ignore', env: cleanupEnv(cli, tables) }
    );
  } catch {
    throw new Error(
      `the AWS session of profile ${cli.profile} cannot clean up; sign in again (aws sso login --profile ${cli.profile})`
    );
  }
  const email = `e2e-${Date.now()}@example.com`;
  const password = `E2e!${randomBytes(12).toString('hex')}A`;
  let sub;
  let created = false;
  try {
    aws(['cognito-idp', 'admin-create-user', '--user-pool-id', userPoolId, '--username', email,
      '--user-attributes', `Name=email,Value=${email}`, 'Name=email_verified,Value=true',
      '--message-action', 'SUPPRESS']);
    created = true;
    aws(['cognito-idp', 'admin-set-user-password', '--user-pool-id', userPoolId, '--username', email,
      '--password', password, '--permanent'], { json: false });
    sub = aws(['cognito-idp', 'admin-get-user', '--user-pool-id', userPoolId, '--username', email])
      .UserAttributes.find((a) => a.Name === 'sub').Value;
    return await use({ email, password });
  } finally {
    let cleanupError;
    if (sub) {
      // Conversations, large messages and related documents of the user.
      try {
        execFileSync(path.join(backend, '.venv/bin/python'), ['scripts/delete_user_data.py', sub, '--yes'], {
        cwd: backend,
        stdio: ['ignore', 'ignore', 'inherit'],
        env: cleanupEnv(cli, tables),
        });
      } catch (error) {
        // The user is still deleted below; its data can be deleted later by
        // its id (README, Cleanup).
        cleanupError = error;
        console.error(`FAIL deleting the data of user ${sub}: ${error.message}`);
      }
    }
    try {
      aws(['cognito-idp', 'admin-delete-user', '--user-pool-id', userPoolId, '--username', email], { json: false });
    } catch (error) {
      // Before the user was created there is nothing to delete.
      if (created) {
        cleanupError = error;
        console.error(`FAIL deleting the temporary user ${email}: ${error.message}`);
      }
    }
    if (cleanupError) process.exitCode = 1;
  }
};
