import json
import os
import threading
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

import boto3
from opensearchpy import OpenSearch, RequestsHttpConnection
from requests_aws4auth import AWS4Auth

DDB_ENDPOINT_URL = os.environ.get("DDB_ENDPOINT_URL")
CONVERSATION_TABLE_NAME = os.environ.get("CONVERSATION_TABLE_NAME", "")
BOT_TABLE_NAME = os.environ.get("BOT_TABLE_NAME", "")
ACCOUNT = os.environ.get("ACCOUNT", "")
REGION = os.environ.get("REGION", "ap-northeast-1")
TABLE_ACCESS_ROLE_ARN = os.environ.get("TABLE_ACCESS_ROLE_ARN", "")

OPENSEARCH_DOMAIN_ENDPOINT = os.environ.get(
    "OPENSEARCH_DOMAIN_ENDPOINT",
)

# DynamoDB batch read limit
# Ref: https://docs.aws.amazon.com/en_en/amazondynamodb/latest/developerguide/read-write-operations.html
TRANSACTION_BATCH_READ_SIZE = 100

# Resources with assumed-role credentials, reused until shortly before they expire.
# Bounded, because each user of the conversation table and each thread has its own
# entry.
_RESOURCE_CACHE: "OrderedDict[tuple, tuple[Any, datetime]]" = OrderedDict()
_RESOURCE_CACHE_LOCK = threading.Lock()
RESOURCE_CACHE_SIZE = 32
CREDENTIALS_REFRESH_MARGIN = timedelta(minutes=5)

type_table = Literal["conversation", "bot"]
_table_name_map = {"conversation": CONVERSATION_TABLE_NAME, "bot": BOT_TABLE_NAME}


class RecordNotFoundError(Exception):
    """A record that does not exist (404).

    `code` lets clients show a translated message instead of the English one.
    """

    def __init__(self, message: str = "", code: str | None = None):
        super().__init__(message)
        self.code = code


class RecordAccessNotAllowedError(Exception):
    pass


class ResourceConflictError(Exception):
    """A request that conflicts with the current state (409).

    `code` lets clients show a translated message instead of the English one.
    """

    def __init__(self, message: str = "", code: str | None = None):
        super().__init__(message)
        self.code = code


class SearchDisabledError(Exception):
    """The deployment has no search collection (enableBotStore is false)."""


def is_search_enabled() -> bool:
    """Whether bots and conversations can be searched in this deployment."""
    return bool(OPENSEARCH_DOMAIN_ENDPOINT)


class LimitExceededError(ValueError):
    """A request that would exceed a configured limit (400)."""

    def __init__(self, message: str, code: str, **params: int | str):
        super().__init__(message)
        self.code = code
        self.params = params


def compose_conv_id(user_id: str, conversation_id: str):
    # Add user_id prefix for row level security to match with `LeadingKeys` condition
    return f"{user_id}#CONV#{conversation_id}"


def decompose_conv_id(conv_id: str):
    return conv_id.split("#")[-1]


def compose_related_document_source_id(
    user_id: str,
    conversation_id: str,
    source_id: str,
):
    # Add user_id prefix for row level security to match with `LeadingKeys` condition
    return f"{user_id}#RELATED_DOCUMENT#{conversation_id}#{source_id}"


def decompose_related_document_source_id(composed_id: str):
    return composed_id.split("#")[-1]


def compose_item_type(user_id: str, item_type: Literal["bot", "alias"]):
    if item_type == "bot":
        return f"{user_id}#BOT"
    elif item_type == "alias":
        return f"{user_id}#ALIAS"


def compose_sk(bot_id: str, item_type: Literal["bot", "alias"]):
    if item_type == "bot":
        return f"BOT#{bot_id}"
    elif item_type == "alias":
        return f"ALIAS#{bot_id}"


def decompose_sk(sk: str):
    """Decompose sort key to get bot_id."""
    return sk.split("#")[-1]


def _get_aws_resource(service_name, table_name: str, user_id: str | None = None):
    """Get AWS resource with optional row-level access control for DynamoDB.
    Ref: https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_examples_dynamodb_items.html
    """
    if "AWS_EXECUTION_ENV" not in os.environ:
        if DDB_ENDPOINT_URL:
            return boto3.resource(
                service_name,
                endpoint_url=DDB_ENDPOINT_URL,
                aws_access_key_id="key",
                aws_secret_access_key="key",
                region_name=REGION,
            )  # type: ignore[call-overload]
        else:
            return boto3.resource(service_name, region_name=REGION)  # type: ignore[call-overload]

    # boto3 resources must not be shared between threads.
    key = (service_name, table_name, user_id, threading.get_ident())
    with _RESOURCE_CACHE_LOCK:
        cached = _RESOURCE_CACHE.get(key)
        if cached and cached[1] - CREDENTIALS_REFRESH_MARGIN > datetime.now(
            timezone.utc
        ):
            _RESOURCE_CACHE.move_to_end(key)
            return cached[0]

    partition = boto3.Session().get_partition_for_region(REGION)
    policy_document: dict[str, list[dict]] = {
        "Statement": [
            {
                "Effect": "Allow",
                "Action": [
                    "dynamodb:BatchGetItem",
                    "dynamodb:BatchWriteItem",
                    "dynamodb:ConditionCheckItem",
                    "dynamodb:DeleteItem",
                    "dynamodb:DescribeTable",
                    "dynamodb:GetItem",
                    "dynamodb:GetRecords",
                    "dynamodb:PutItem",
                    "dynamodb:Query",
                    "dynamodb:Scan",
                    "dynamodb:UpdateItem",
                ],
                "Resource": [
                    f"arn:{partition}:dynamodb:{REGION}:{ACCOUNT}:table/{table_name}",
                    f"arn:{partition}:dynamodb:{REGION}:{ACCOUNT}:table/{table_name}/index/*",
                ],
            }
        ]
    }

    if user_id:
        policy_document["Statement"][0]["Condition"] = {  # type: ignore[assignment]
            # Allow access to items with the same partition key as the user id
            "ForAllValues:StringLike": {"dynamodb:LeadingKeys": [f"{user_id}*"]}
        }

    sts_client = boto3.client("sts")
    assumed_role_object = sts_client.assume_role(
        RoleArn=TABLE_ACCESS_ROLE_ARN,
        RoleSessionName="DynamoDBSession",
        Policy=json.dumps(policy_document),
    )
    credentials = assumed_role_object["Credentials"]
    session = boto3.Session(
        aws_access_key_id=credentials["AccessKeyId"],
        aws_secret_access_key=credentials["SecretAccessKey"],
        aws_session_token=credentials["SessionToken"],
    )
    resource = session.resource(service_name, region_name=REGION)  # type: ignore[call-overload]
    with _RESOURCE_CACHE_LOCK:
        _RESOURCE_CACHE[key] = (resource, credentials["Expiration"])
        _RESOURCE_CACHE.move_to_end(key)
        while len(_RESOURCE_CACHE) > RESOURCE_CACHE_SIZE:
            _RESOURCE_CACHE.popitem(last=False)
    return resource


def get_dynamodb_client(user_id=None, table_type: type_table = "conversation"):
    """Get a DynamoDB client, optionally with row-level access control."""
    return _get_aws_resource(
        "dynamodb", user_id=user_id, table_name=_table_name_map[table_type]
    ).meta.client


def get_conversation_table_client(user_id: str):
    """Get a DynamoDB table client for conversation table."""
    return _get_aws_resource(
        "dynamodb", user_id=user_id, table_name=CONVERSATION_TABLE_NAME
    ).Table(CONVERSATION_TABLE_NAME)


def get_bot_table_client():
    """Get a DynamoDB table client for bot table.
    Note: Bot table does not have row-level access control.
    """
    return _get_aws_resource("dynamodb", table_name=BOT_TABLE_NAME).Table(
        BOT_TABLE_NAME
    )


def get_opensearch_client() -> OpenSearch:
    """Get an OpenSearch client for the collection that indexes bots and conversations."""
    endpoint = OPENSEARCH_DOMAIN_ENDPOINT
    if not endpoint:
        raise SearchDisabledError("Search is turned off in this deployment.")

    # Get credentials from boto3
    credentials = boto3.Session().get_credentials()
    assert credentials is not None, "Credentials are not available"
    aws_auth = AWS4Auth(
        credentials.access_key,
        credentials.secret_key,
        REGION,
        "aoss",
        session_token=credentials.token,
    )

    # Omit https
    host = endpoint.replace("https://", "")

    client = OpenSearch(
        hosts=[{"host": host, "port": 443}],
        http_auth=aws_auth,
        use_ssl=True,
        verify_certs=True,
        connection_class=RequestsHttpConnection,
        timeout=30,
    )

    return client
