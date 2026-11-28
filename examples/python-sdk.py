# Extract a listing price and print its proof with the typed Python client.
import argparse
import json

from hopper_sdk import Hopper
from lib.local_service import connection

parser = argparse.ArgumentParser()
parser.add_argument("--live", metavar="URL")
args = parser.parse_args()
schema = {"type": "object", "properties": {"price": {"type": "number"}}, "required": ["price"]}

with connection(bool(args.live)) as (base_url, token):
    hopper = Hopper(token, base_url)
    result = hopper.extract(args.live or "https://fixture.invalid/item/100", schema)
    if not result["ok"]:
        error = result["error"]
        raise SystemExit(f"{error['message']} {error['fix']}")
    print(json.dumps({"data": result["data"], "proof": result["proof"]}, indent=2))
