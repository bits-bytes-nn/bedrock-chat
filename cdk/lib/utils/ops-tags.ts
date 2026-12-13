import { IConstruct } from "constructs";
import { Aspects, IAspect, Tags } from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";

/** The project name of the OPS-1 tags (agent-config/ops-standard.md section 5). */
export const OPS_PROJECT = "bedrock-chat";

/** The OPS-1 stage of an environment: the default one is the live deployment. */
export const opsStage = (envName: string): string =>
  // An environment named "prod" (as in the README's examples) shares the
  // stage: deploy it and the default one to different accounts or Regions
  // (alarm names are per Region; the dashboard name carries the Region).
  envName === "default" ? "prod" : envName;

/** ChatErrors to chat-errors. */
const kebabCase = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

/**
 * OPS-1 alarm name: <project>-<stage>-<condition>, such as
 * bedrock-chat-prod-chat-errors; a part such as one published API goes
 * before the condition.
 */
export const opsAlarmName = (
  envName: string,
  condition: string,
  part?: string
): string =>
  [OPS_PROJECT, opsStage(envName), part?.toLowerCase(), kebabCase(condition)]
    .filter(Boolean)
    .join("-");

/**
 * Tag every resource with Project, Stage and ManagedBy (OPS-1), so that costs
 * can be grouped by project across accounts.
 */
export const applyOpsTags = (scope: IConstruct, envName: string): void => {
  Tags.of(scope).add("Project", OPS_PROJECT);
  Tags.of(scope).add("Stage", opsStage(envName));
  Tags.of(scope).add("ManagedBy", "cdk");
  Aspects.of(scope).add(new OpsEnvironment(envName));
};

/**
 * Give every Lambda function the project and stage of its OPS-1 usage events
 * and log records.
 */
export class OpsEnvironment implements IAspect {
  constructor(private readonly envName: string) {}

  visit(node: IConstruct): void {
    if (node instanceof lambda.Function) {
      node.addEnvironment("OPS_PROJECT", OPS_PROJECT);
      node.addEnvironment("OPS_STAGE", opsStage(this.envName));
    }
  }
}
