import { IConstruct } from "constructs";
import { IAspect, Tags } from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";

/** The project name of the OPS-1 tags (agent-config/ops-standard.md section 5). */
export const OPS_PROJECT = "bedrock-chat";

/** The OPS-1 stage of an environment: the default one is the live deployment. */
export const opsStage = (envName: string): string =>
  envName === "default" ? "prod" : envName;

/**
 * Tag every resource with Project, Stage and ManagedBy (OPS-1), so that costs
 * can be grouped by project across accounts.
 */
export const applyOpsTags = (scope: IConstruct, envName: string): void => {
  Tags.of(scope).add("Project", OPS_PROJECT);
  Tags.of(scope).add("Stage", opsStage(envName));
  Tags.of(scope).add("ManagedBy", "cdk");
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
