"""Apply the pinned Farama binary reward processor to trusted episode state."""

import json
import runpy
import sys

reward = runpy.run_path(sys.argv[1])["get_binary_reward"]
print(reward(json.loads(sys.argv[2])))
