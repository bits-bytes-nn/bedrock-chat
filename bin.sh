#!/bin/bash
echo ""
echo "==========================================================================="
echo "  ⚠️  Heads Up: A Brand-New Era Begins with v3.x!                              "
echo "---------------------------------------------------------------------------"
echo "  🚨 v3.x is NOT compatible with v2.x or any earlier versions.              "
echo "     Carefully read the migration guide before proceeding:                 "
echo "     https://github.com/aws-samples/bedrock-chat/blob/v3/docs/migration/V2_TO_V3.md"
echo ""
echo "  ❗ This upgrade is significant. To prevent DATA LOSS (especially custom bots),"
echo "     follow the steps outlined in the guide step-by-step.                 "
echo ""
echo "  ✅ This script is safe ONLY IF you're:                                    "
echo "     - A new user starting with v3.x                                       "
echo "     - Or already upgraded to v3.x                                         "
echo ""
echo "  📌 Otherwise, STOP now and read the migration guide above first!         "
echo "---------------------------------------------------------------------------"
echo "  🌟 Let's begin your v3.x journey — the future awaits!                    "
echo "==========================================================================="
echo ""

while true; do
    read -p "Are you ready to explore the world of v3.x? (y/N): " answer
    case ${answer:0:1} in
        y|Y )
            echo "Buckle up! Starting deployment for v3.x..."
            break
            ;;
        n|N )
            echo "Whoa, hold on! This script is only for v3.x users. Please refer to the migration guide if you're coming from an older version."
            exit 1
            ;;
        * )
            echo "Let's keep it simple. Please enter y or n."
            ;;
    esac
done


# Default parameters
ALLOW_SELF_REGISTER="false"
ENABLE_LAMBDA_SNAPSTART="false"
IPV4_RANGES=""
IPV6_RANGES=""
DISABLE_IPV6="false"
ALLOWED_SIGN_UP_EMAIL_DOMAINS=""
BEDROCK_REGION="us-east-1"
CDK_JSON_OVERRIDE="{}"
# The repository that CodeBuild clones: by default the one this script was
# cloned from (its origin, as an HTTPS URL), so that a fork deploys its own code.
REPO_URL="https://github.com/aws-samples/bedrock-chat.git"
ORIGIN_URL="$(git -C "$(dirname "$0")" remote get-url origin 2>/dev/null || true)"
# Never pass credentials of the remote (https://user:token@host/...) to CodeBuild.
ORIGIN_URL="$(printf '%s' "$ORIGIN_URL" | sed -E 's#^(https?://)[^@/]+@#\1#')"
case "$ORIGIN_URL" in
    git@*:*) ORIGIN_URL="https://$(printf '%s' "${ORIGIN_URL#git@}" | sed 's#:#/#')" ;;
    ssh://git@*) ORIGIN_URL="https://$(printf '%s' "${ORIGIN_URL#ssh://git@}" | sed -E 's#^([^/:]+):[0-9]+/#\1/#')" ;;
esac
ORIGIN_URL="${ORIGIN_URL%/}"
case "$ORIGIN_URL" in
    https://*) REPO_URL="${ORIGIN_URL%.git}.git" ;;
    "") ;;
    *) echo "Ignoring the origin remote, which is not an HTTPS or SSH URL; using $REPO_URL" ;;
esac
VERSION="v3"

# Parse command-line arguments for customization
while [[ "$#" -gt 0 ]]; do
    case $1 in
        --enable-self-register) ALLOW_SELF_REGISTER="true" ;;
        # Kept for compatibility: self sign-up is disabled by default.
        --disable-self-register) ALLOW_SELF_REGISTER="false" ;;
        --enable-lambda-snapstart) ENABLE_LAMBDA_SNAPSTART="true" ;;
        --disable-ipv6) DISABLE_IPV6="true" ;;
        --ipv4-ranges) IPV4_RANGES="$2"; shift ;;
        --ipv6-ranges) IPV6_RANGES="$2"; shift ;;
        --bedrock-region) BEDROCK_REGION="$2"; shift ;;
        --allowed-signup-email-domains) ALLOWED_SIGN_UP_EMAIL_DOMAINS="$2"; shift ;;
        --cdk-json-override) CDK_JSON_OVERRIDE="$2"; shift ;;
        --repo-url) REPO_URL="$2"; shift ;;
        --version) VERSION="$2"; shift ;;
        *) echo "Unknown parameter: $1"; exit 1 ;;
    esac
    shift
done

echo "Deploying $REPO_URL ($VERSION); pass --repo-url and --version for another repository or branch."

# Validate the template
# Shows the cause, such as expired credentials or a wrong Region.
if ! aws cloudformation validate-template --template-body file://deploy.yml > /dev/null; then
    echo "Template validation failed"
    exit 1
fi

StackName="CodeBuildForDeploy"

# The deploy project has administrator access: delete its stack on every exit,
# also after a failure or Ctrl-C.
# But not while its build still runs: that would cut the deployment off.
buildId=""
buildFinished="false"
cleanup() {
    if [[ -n "$buildId" && "$buildFinished" != "true" ]]; then
        echo "Build $buildId may still be running. When it has ended, delete the $StackName stack, which has administrator access:"
        echo "  aws cloudformation delete-stack --stack-name $StackName"
        return
    fi
    echo "Deleting the $StackName stack..."
    aws cloudformation delete-stack --stack-name "$StackName" || \
        echo "Could not delete the $StackName stack; delete it yourself, it has administrator access."
}
trap cleanup EXIT

# Deploy the CloudFormation stack
if ! aws cloudformation deploy \
  --stack-name $StackName \
  --template-file deploy.yml \
  --capabilities CAPABILITY_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    AllowSelfRegister=$ALLOW_SELF_REGISTER \
    EnableLambdaSnapStart=$ENABLE_LAMBDA_SNAPSTART \
    DisableIpv6=$DISABLE_IPV6 \
    Ipv4Ranges="$IPV4_RANGES" \
    Ipv6Ranges="$IPV6_RANGES" \
    AllowedSignUpEmailDomains="$ALLOWED_SIGN_UP_EMAIL_DOMAINS" \
    BedrockRegion="$BEDROCK_REGION" \
    CdkJsonOverride="$CDK_JSON_OVERRIDE" \
    RepoUrl="$REPO_URL" \
    Version="$VERSION"; then
    echo "Deploying the $StackName stack failed"
    exit 1
fi

echo "Waiting for the stack creation to complete..."
echo "NOTE: this stack contains CodeBuild project which will be used for cdk deploy."
spin='-\|/'
i=0
while true; do
    status=$(aws cloudformation describe-stacks --stack-name $StackName --query 'Stacks[0].StackStatus' --output text 2>/dev/null)
    if [[ "$status" == "CREATE_COMPLETE" || "$status" == "UPDATE_COMPLETE" || "$status" == "DELETE_COMPLETE" ]]; then
        break
    elif [[ "$status" == *FAILED || "$status" == *ROLLBACK_COMPLETE ]]; then
        echo "Stack creation failed with status: $status"
        exit 1
    fi
    printf "\r${spin:i++%${#spin}:1}"
    sleep 1
done
echo -e "\nDone.\n"

outputs=$(aws cloudformation describe-stacks --stack-name $StackName --query 'Stacks[0].Outputs')
projectName=$(echo $outputs | jq -r '.[] | select(.OutputKey=="ProjectName").OutputValue')

if [[ -z "$projectName" ]]; then
    echo "Failed to retrieve the CodeBuild project name"
    exit 1
fi

echo "Starting CodeBuild project: $projectName..."
buildId=$(aws codebuild start-build --project-name $projectName --query 'build.id' --output text)

if [[ -z "$buildId" ]]; then
    echo "Failed to start CodeBuild project"
    exit 1
fi

echo "Waiting for the CodeBuild project to complete..."
failedChecks=0
while true; do
    buildStatus=$(aws codebuild batch-get-builds --ids $buildId --query 'builds[0].buildStatus' --output text 2>/dev/null)
    if [[ -z "$buildStatus" ]]; then
        # For example an expired session; the build goes on in AWS.
        failedChecks=$((failedChecks + 1))
        if (( failedChecks >= 6 )); then
            echo "Cannot read the build status; see build $buildId in the CodeBuild console."
            exit 1
        fi
    elif [[ "$buildStatus" =~ ^(SUCCEEDED|FAILED|FAULT|STOPPED|TIMED_OUT)$ ]]; then
        buildFinished="true"
        break
    elif [[ "$buildStatus" == "IN_PROGRESS" ]]; then
        failedChecks=0
    else
        # For example "None" when the build is not found: not a final state.
        failedChecks=$((failedChecks + 1))
        if (( failedChecks >= 6 )); then
            echo "Unexpected build status $buildStatus; see build $buildId in the CodeBuild console."
            exit 1
        fi
    fi
    sleep 10
done
echo "CodeBuild project completed with status: $buildStatus"

buildDetail=$(aws codebuild batch-get-builds --ids $buildId --query 'builds[0].logs.{groupName: groupName, streamName: streamName}' --output json)

logGroupName=$(echo $buildDetail | jq -r '.groupName')
logStreamName=$(echo $buildDetail | jq -r '.streamName')

echo "Build Log Group Name: $logGroupName"
echo "Build Log Stream Name: $logStreamName"

echo "Fetch CDK deployment logs..."
logs=$(aws logs get-log-events --log-group-name $logGroupName --log-stream-name $logStreamName)
frontendUrl=$(echo "$logs" | grep -o 'FrontendURL = [^ ]*' | cut -d' ' -f3 | tr -d '\n,')

echo "Frontend URL: $frontendUrl"

if [[ "$buildStatus" != "SUCCEEDED" ]]; then
    echo "The deployment failed: see the log group and stream above."
    exit 1
fi
