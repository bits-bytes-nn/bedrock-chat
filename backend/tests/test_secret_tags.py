from unittest.mock import MagicMock, patch

from botocore.exceptions import ClientError

from app import utils


def test_a_new_search_key_secret_has_the_ops_tags():
    client = MagicMock()
    client.update_secret.side_effect = ClientError(
        {"Error": {"Code": "ResourceNotFoundException"}}, "UpdateSecret"
    )
    client.create_secret.return_value = {"ARN": "arn"}
    with patch.object(utils.boto3, "client", return_value=client):
        utils.store_api_key_to_secret_manager("user", "bot", "tavily", "key")

    tags = {t["Key"]: t["Value"] for t in client.create_secret.call_args.kwargs["Tags"]}
    assert tags == {
        "Project": "bedrock-chat",
        "Stage": utils.OPS_STAGE,
        "ManagedBy": "app",
    }
