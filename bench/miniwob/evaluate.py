"""Apply the pinned Farama binary reward processor to trusted episode state."""

import json
import runpy
import sys

reward = runpy.run_path(sys.argv[1])["get_binary_reward"]
for line in sys.stdin:
    request = json.loads(line)
    print(json.dumps({"id": request["id"], "reward": reward(request["metadata"])}), flush=True)
