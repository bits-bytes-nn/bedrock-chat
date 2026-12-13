import json
import logging
import os
from decimal import Decimal as decimal
from typing import Any

import boto3
from app.repositories.common import (
    REGION,
    RecordNotFoundError,
    ResourceConflictError,
    compose_conv_id,
    compose_related_document_source_id,
    decompose_conv_id,
    decompose_related_document_source_id,
    get_conversation_table_client,
)
from app.utils import delete_s3_prefix
from app.repositories.models.conversation import (
    ConversationMeta,
    ConversationModel,
    FeedbackModel,
    MessageModel,
    RelatedDocumentModel,
    TextToolResultModel,
    ToolResultModel,
    merge_conversations,
)
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError
from pydantic import TypeAdapter
from ulid import ULID

logger = logging.getLogger(__name__)

THRESHOLD_LARGE_MESSAGE = 300 * 1024  # 300KB
LARGE_MESSAGE_BUCKET = os.environ.get("LARGE_MESSAGE_BUCKET", "")

# The bucket is in the stack's region, which can differ from BEDROCK_REGION.
s3_client = boto3.client("s3", REGION)


# A DynamoDB item is limited to 400 KB, including the keys and the other attributes.
MAX_RELATED_DOCUMENT_BYTES = 350 * 1024
OMITTED_RELATED_DOCUMENT = "The content was omitted because it is too large to store."


# Concurrent writes to one conversation are rare, so a few merges are enough.
MAX_STORE_ATTEMPTS = 3


def _large_message_path(user_id: str, conversation_id: str) -> str:
    # Unique per write, so that concurrent writers never share an object.
    return f"{user_id}/{conversation_id}/message_map-{ULID()}.json"


def _delete_large_messages(user_id: str, conversation_id: str):
    """Delete every stored version of a large message map."""
    delete_s3_prefix(s3_client, LARGE_MESSAGE_BUCKET, f"{user_id}/{conversation_id}/")


def _put_conversation(user_id: str, conversation: ConversationModel, threshold: int):
    """Write the conversation if nobody else wrote it since it was read.

    Raises:
        ResourceConflictError: If the stored version changed.
    """
    table = get_conversation_table_client(user_id)
    version = conversation.version + 1

    item_params = {
        "PK": user_id,
        "SK": compose_conv_id(user_id, conversation.id),
        "Title": conversation.title,
        "CreateTime": decimal(conversation.create_time),
        # Convert to decimal via str to avoid error
        # Ref: https://stackoverflow.com/questions/63026648/errormessage-class-decimal-inexact-class-decimal-rounded-while
        "TotalPrice": decimal(str(conversation.total_price)),
        "LastMessageId": conversation.last_message_id,
        "ShouldContinue": conversation.should_continue,
        "Version": version,
    }

    if conversation.bot_id:
        item_params["BotId"] = conversation.bot_id
    if conversation.user_instructions:
        item_params["UserInstructions"] = conversation.user_instructions

    message_map = {
        k: v.model_dump(by_alias=True) for k, v in conversation.message_map.items()
    }
    message_map_size = len(json.dumps(message_map).encode("utf-8"))
    logger.info(f"Message map size: {message_map_size}")
    large_message_path = None
    if message_map_size > threshold:
        logger.info(
            f"Message map size {message_map_size} exceeds threshold {threshold}"
        )
        item_params["IsLargeMessage"] = True
        # Each write has its own object, so a write that loses the race does not
        # overwrite the stored messages.
        large_message_path = _large_message_path(user_id, conversation.id)
        item_params["LargeMessagePath"] = large_message_path
        s3_client.put_object(
            Bucket=LARGE_MESSAGE_BUCKET,
            Key=large_message_path,
            Body=json.dumps(message_map),
        )
        # Store only `system` attribute in DynamoDB
        item_params["MessageMap"] = json.dumps(
            {k: v for k, v in message_map.items() if k == "system"}
        )
    else:
        item_params["IsLargeMessage"] = False
        item_params["MessageMap"] = json.dumps(message_map)

    # Items written before versioning have no Version attribute.
    condition: dict[str, Any] = (
        {"ConditionExpression": "attribute_not_exists(Version)"}
        if conversation.version == 0
        else {
            "ConditionExpression": "Version = :version",
            "ExpressionAttributeValues": {":version": conversation.version},
        }
    )
    try:
        previous = table.put_item(
            Item=item_params,
            ReturnValues="ALL_OLD",
            ReturnValuesOnConditionCheckFailure="ALL_OLD",
            **condition,
        ).get("Attributes", {})
    except ClientError as e:
        conflict = e.response["Error"]["Code"] == "ConditionalCheckFailedException"
        if conflict and large_message_path:
            stored: dict = e.response.get("Item", {})  # type: ignore[assignment]
            if stored.get("LargeMessagePath") == {"S": large_message_path}:
                # A retry of a write that succeeded but whose response was lost: the
                # stored item already points at this object, so it must be kept. The
                # object of the previous write is unknown here and stays behind.
                logger.warning("Conversation %s was already written", conversation.id)
                conversation.version = version
                conversation.mark_stored()
                return
        if large_message_path:
            s3_client.delete_object(Bucket=LARGE_MESSAGE_BUCKET, Key=large_message_path)
        if conflict:
            raise ResourceConflictError(
                f"Conversation {conversation.id} was updated concurrently."
            ) from e
        raise

    previous_path = previous.get("LargeMessagePath")
    if previous_path and previous_path != large_message_path:
        # Readers that loaded the previous item retry once (see find_conversation_by_id).
        s3_client.delete_object(Bucket=LARGE_MESSAGE_BUCKET, Key=previous_path)
    conversation.version = version
    conversation.mark_stored()


def store_conversation(
    user_id: str, conversation: ConversationModel, threshold=THRESHOLD_LARGE_MESSAGE
):
    """Store the conversation, merging it with concurrent writes.

    On a conflict, the changes made to this copy since it was read are applied to
    the latest stored conversation. The merged result is written back into
    `conversation`.

    Raises:
        ResourceConflictError: If the conversation keeps changing concurrently.
    """
    logger.info("Storing conversation: %s", conversation.id)
    for attempt in range(MAX_STORE_ATTEMPTS):
        try:
            _put_conversation(user_id, conversation, threshold)
            return
        except ResourceConflictError:
            if attempt == MAX_STORE_ATTEMPTS - 1:
                raise
            logger.warning(
                "Conversation %s changed concurrently. Merging.", conversation.id
            )
            latest = find_conversation_by_id(user_id, conversation.id)
            merged = merge_conversations(conversation._stored, conversation, latest)
            for field in ConversationModel.model_fields:
                setattr(conversation, field, getattr(merged, field))
            conversation._stored = latest._stored


def _failed_message_key(user_id: str, conversation_id: str, message_id: str) -> dict:
    # Under the conversation's key prefix, so deleting all conversations of the user
    # deletes it too; without CreateTime, it stays out of the conversation list.
    return {
        "PK": user_id,
        "SK": f"{compose_conv_id(user_id, conversation_id)}#FAILED#{message_id}",
    }


def store_failed_message(
    user_id: str, conversation_id: str, message_id: str, reason: str
) -> None:
    """Record that no answer will come for a message (published APIs poll for it)."""
    get_conversation_table_client(user_id).put_item(
        Item={
            **_failed_message_key(user_id, conversation_id, message_id),
            "Reason": reason,
        }
    )


def find_failed_message(
    user_id: str, conversation_id: str, message_id: str
) -> str | None:
    """Return why answering the message failed, if it did."""
    item = (
        get_conversation_table_client(user_id)
        .get_item(Key=_failed_message_key(user_id, conversation_id, message_id))
        .get("Item")
    )
    return item["Reason"] if item else None


def find_conversation_by_user_id(user_id: str) -> list[ConversationMeta]:
    logger.info(f"Finding conversations for user: {user_id}")
    table = get_conversation_table_client(user_id)

    query_params = {
        # Holds only conversations, without their messages (cdk/lib/constructs/database.ts).
        "IndexName": "ConversationListIndex",
        "KeyConditionExpression": Key("PK").eq(user_id),
        "ScanIndexForward": False,
    }

    conversations: list[ConversationMeta] = []
    pages = 0
    while True:
        response = table.query(**query_params)
        pages += 1
        conversations.extend(
            ConversationMeta(
                id=decompose_conv_id(item["SK"]),
                create_time=float(item["CreateTime"]),
                title=item["Title"],
                bot_id=item.get("BotId"),
            )
            for item in response["Items"]
        )
        if "LastEvaluatedKey" not in response:
            break
        query_params["ExclusiveStartKey"] = response["LastEvaluatedKey"]

    logger.info("Read %d pages of conversations", pages)
    logger.info("Found %d conversations", len(conversations))
    return conversations


def find_conversation_by_id(user_id: str, conversation_id: str) -> ConversationModel:
    logger.info(f"Finding conversation: {conversation_id}")
    table = get_conversation_table_client(user_id)
    for attempt in range(2):
        # A consistent read returns the latest version for optimistic locking.
        item = table.get_item(
            Key={"PK": user_id, "SK": compose_conv_id(user_id, conversation_id)},
            ConsistentRead=True,
        ).get("Item")
        if item is None:
            raise RecordNotFoundError(
                f"No conversation found with id: {conversation_id}"
            )
        if not item.get("IsLargeMessage", False):
            message_map = json.loads(item["MessageMap"])
            break
        try:
            response = s3_client.get_object(
                Bucket=LARGE_MESSAGE_BUCKET, Key=item["LargeMessagePath"]
            )
        except s3_client.exceptions.NoSuchKey:
            # A concurrent write replaced the object after the item was read.
            if attempt == 1:
                raise
            continue
        message_map = json.loads(response["Body"].read().decode("utf-8"))
        break

    conv = ConversationModel(
        id=decompose_conv_id(item["SK"]),
        create_time=float(item["CreateTime"]),
        title=item["Title"],
        total_price=item.get("TotalPrice", 0),
        message_map={k: MessageModel.model_validate(v) for k, v in message_map.items()},
        last_message_id=item["LastMessageId"],
        bot_id=item["BotId"] if "BotId" in item else None,
        should_continue=item.get("ShouldContinue", False),
        user_instructions=item.get("UserInstructions", ""),
        version=int(item.get("Version", 0)),
    )
    conv.mark_stored()
    logger.info("Found conversation: %s", conv.id)
    return conv


def delete_conversation_by_id(user_id: str, conversation_id: str):
    logger.info(f"Deleting conversation: {conversation_id}")
    table = get_conversation_table_client(user_id)

    try:
        # Check if the conversation has a large message map
        response = table.get_item(
            Key={"PK": user_id, "SK": compose_conv_id(user_id, conversation_id)},
            ProjectionExpression="IsLargeMessage, LargeMessagePath",
        )

        item = response.get("Item")
        if item and item.get("IsLargeMessage", False):
            _delete_large_messages(user_id, conversation_id)

        # Delete the conversation from DynamoDB
        response = table.delete_item(
            Key={"PK": user_id, "SK": compose_conv_id(user_id, conversation_id)},
            ConditionExpression="attribute_exists(PK) AND attribute_exists(SK)",
        )
        delete_related_documents(
            user_id=user_id,
            conversation_id=conversation_id,
        )

    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise RecordNotFoundError(
                f"Conversation with id {conversation_id} not found"
            )
        else:
            raise e

    return response


def delete_conversation_by_user_id(user_id: str):
    logger.info(f"Deleting ALL conversations for user: {user_id}")
    table = get_conversation_table_client(user_id)

    query_params = {
        "KeyConditionExpression": Key("PK").eq(user_id)
        # NOTE: Need SK to fetch only conversations
        & Key("SK").begins_with(f"{user_id}#CONV#"),
        "ProjectionExpression": "SK, IsLargeMessage, LargeMessagePath",
    }

    # The batch writer sends batches of the size that DynamoDB allows.
    with table.batch_writer() as writer:
        while True:
            response = table.query(**query_params)
            for item in response.get("Items", []):
                if item.get("IsLargeMessage", False):
                    _delete_large_messages(user_id, decompose_conv_id(item["SK"]))
                writer.delete_item(Key={"PK": user_id, "SK": item["SK"]})

            if "LastEvaluatedKey" not in response:
                break
            query_params["ExclusiveStartKey"] = response["LastEvaluatedKey"]

    delete_related_documents(user_id=user_id)


def change_conversation_title(user_id: str, conversation_id: str, new_title: str):
    logger.info("Updating the title of conversation %s", conversation_id)
    table = get_conversation_table_client(user_id)

    try:
        response = table.update_item(
            Key={
                "PK": user_id,
                "SK": compose_conv_id(user_id, conversation_id),
            },
            # Bump the version so that a concurrent write keeps the new title.
            UpdateExpression="SET Title = :t ADD Version :one",
            ExpressionAttributeValues={":t": new_title, ":one": 1},
            ReturnValues="UPDATED_NEW",
            ConditionExpression="attribute_exists(PK) AND attribute_exists(SK)",
        )
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise RecordNotFoundError(
                f"Conversation with id {conversation_id} not found"
            )
        else:
            raise e

    return response


def update_feedback(
    user_id: str, conversation_id: str, message_id: str, feedback: FeedbackModel
):
    logger.info(f"Updating feedback for conversation: {conversation_id}")
    conv = find_conversation_by_id(user_id, conversation_id)
    if message_id not in conv.message_map:
        raise RecordNotFoundError(f"Message with id {message_id} not found")
    conv.message_map[message_id].feedback = feedback
    # Store the whole conversation so that large message maps stay in S3.
    store_conversation(user_id, conv)


def store_related_documents(
    user_id: str,
    conversation_id: str,
    related_documents: list[RelatedDocumentModel],
):
    table = get_conversation_table_client(user_id)
    with table.batch_writer() as writer:
        for related_document in related_documents:
            content = related_document.content
            if (
                len(related_document.model_dump_json().encode("utf-8"))
                > MAX_RELATED_DOCUMENT_BYTES
            ):
                logger.warning(
                    "Omitting the content of related document %s that is too large",
                    related_document.source_id,
                )
                content = TextToolResultModel(text=OMITTED_RELATED_DOCUMENT)
            item_params = {
                "PK": user_id,
                "SK": compose_related_document_source_id(
                    user_id=user_id,
                    conversation_id=conversation_id,
                    source_id=related_document.source_id,
                ),
                "SourceName": related_document.source_name,
                "SourceLink": related_document.source_link,
                "Content": content.model_dump(by_alias=True),
            }
            if related_document.page_number is not None:
                item_params["PageNumber"] = related_document.page_number
            writer.put_item(Item=item_params)


def find_related_documents_by_conversation_id(
    user_id: str,
    conversation_id: str,
) -> list[RelatedDocumentModel]:
    table = get_conversation_table_client(user_id)
    related_documents: list[RelatedDocumentModel] = []

    last_evaluated_key = None
    while True:
        response = table.query(
            KeyConditionExpression=(
                Key("PK").eq(user_id)
                & Key("SK").begins_with(
                    f"{user_id}#RELATED_DOCUMENT#{conversation_id}#"
                )
            ),
            ScanIndexForward=False,
            **(
                {
                    "ExclusiveStartKey": last_evaluated_key,
                }
                if last_evaluated_key is not None
                else {}
            ),
        )
        related_documents.extend(
            RelatedDocumentModel(
                content=TypeAdapter(ToolResultModel).validate_python(item["Content"]),
                source_id=decompose_related_document_source_id(composed_id=item["SK"]),
                source_name=item["SourceName"],
                source_link=item["SourceLink"],
                page_number=item.get("PageNumber"),
            )
            for item in response.get("Items") or []
        )

        last_evaluated_key = response.get("LastEvaluatedKey")
        if last_evaluated_key is None:
            break

    return related_documents


def find_related_document_by_id(
    user_id: str,
    conversation_id: str,
    source_id: str,
) -> RelatedDocumentModel:
    table = get_conversation_table_client(user_id)
    item = table.get_item(
        Key={
            "PK": user_id,
            "SK": compose_related_document_source_id(
                user_id=user_id,
                conversation_id=conversation_id,
                source_id=source_id,
            ),
        }
    ).get("Item")
    if item is None:
        raise RecordNotFoundError(
            f"No related document found with id: {conversation_id}#{source_id}"
        )

    return RelatedDocumentModel(
        content=TypeAdapter(ToolResultModel).validate_python(item["Content"]),
        source_id=source_id,
        source_name=item["SourceName"],
        source_link=item["SourceLink"],
        page_number=item.get("PageNumber"),
    )


def delete_related_documents(user_id: str, conversation_id: str | None = None):
    table = get_conversation_table_client(user_id)
    sort_keys: list[str] = []

    last_evaluated_key = None
    while True:
        response = table.query(
            KeyConditionExpression=(
                Key("PK").eq(user_id)
                & Key("SK").begins_with(
                    f"{user_id}#RELATED_DOCUMENT#{conversation_id}#"
                    if conversation_id
                    else f"{user_id}#RELATED_DOCUMENT#"
                )
            ),
            ProjectionExpression="SK",
            ScanIndexForward=False,
            **(
                {
                    "ExclusiveStartKey": last_evaluated_key,
                }
                if last_evaluated_key is not None
                else {}
            ),
        )
        sort_keys.extend(item["SK"] for item in response.get("Items") or [])

        last_evaluated_key = response.get("LastEvaluatedKey")
        if last_evaluated_key is None:
            break

    with table.batch_writer() as writer:
        for sort_key in sort_keys:
            writer.delete_item(
                Key={
                    "PK": user_id,
                    "SK": sort_key,
                },
            )
