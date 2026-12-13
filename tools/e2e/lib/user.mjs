// A temporary Cognito user without groups, removed with its data afterwards.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../backend');

export const withTemporaryUser = async ({ aws, cli, userPoolId, tables }, use) => {
  const email = `e2e-${Date.now()}@example.com`;
  const password = `E2e!${randomBytes(12).toString('hex')}A`;
  let sub;
  try {
    aws(['cognito-idp', 'admin-create-user', '--user-pool-id', userPoolId, '--username', email,
      '--user-attributes', `Name=email,Value=${email}`, 'Name=email_verified,Value=true',
      '--message-action', 'SUPPRESS']);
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
        env: {
          ...process.env,
          PYTHONPATH: '.',
          AWS_PROFILE: cli.profile,
          AWS_REGION: cli.region,
          REGION: cli.region,
          CONVERSATION_TABLE_NAME: tables.conversation,
          BOT_TABLE_NAME: tables.bot,
          LARGE_MESSAGE_BUCKET: tables.largeMessageBucket,
        },
        });
      } catch (error) {
        // The user goes anyway; its data can be deleted later by its id.
        cleanupError = error;
        console.error(`FAIL deleting the data of user ${sub}: ${error.message}`);
      }
    }
    try {
      aws(['cognito-idp', 'admin-delete-user', '--user-pool-id', userPoolId, '--username', email], { json: false });
    } catch {
      // Not created.
    }
    if (cleanupError) process.exitCode = 1;
  }
};
