// The AWS CLI with an explicit profile and Region; nothing is taken from the shell.
import { execFileSync } from 'node:child_process';

export const awsCli = ({ profile, region }) => (args, { json = true } = {}) => {
  const out = execFileSync(
    'aws',
    [...args, '--profile', profile, '--region', region, ...(json ? ['--output', 'json'] : [])],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  return json && out.trim() ? JSON.parse(out) : out;
};

/** The endpoints of the deployed stack, from its outputs. */
export const stackEndpoints = (aws, stackName = 'BedrockChatStack') => {
  const [stack] = aws(['cloudformation', 'describe-stacks', '--stack-name', stackName]).Stacks;
  const output = (prefix) => {
    const found = stack.Outputs.find((o) => o.OutputKey.startsWith(prefix));
    if (!found) throw new Error(`Stack output ${prefix}* not found`);
    return found.OutputValue;
  };
  return {
    appUrl: output('FrontendURL'),
    apiUrl: output('BackendApiBackendApiUrl'),
    wsUrl: output('WebSocketWebSocketEndpoint'),
    userPoolId: output('AuthUserPoolId'),
    tables: {
      conversation: output('ConversationTableNameV3'),
      bot: output('BotTableNameV3'),
      largeMessageBucket: output('LargeMessageBucketName'),
    },
  };
};
