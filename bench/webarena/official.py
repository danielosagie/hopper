"""Call the upstream evaluator on the actual Hopper browser page."""
import faulthandler
import json
import os
import runpy
import sys
from pathlib import Path

if sys.argv[1] == "account":
    config = runpy.run_path("browser_env/env_config.py")
    print(json.dumps(config["ACCOUNTS"][sys.argv[2]]))
    sys.exit(0)

faulthandler.dump_traceback_later(120)
from browser_env.actions import create_stop_action
from evaluation_harness import evaluator_router
from playwright.sync_api import sync_playwright

config_path, endpoint, expected_url = sys.argv[2:]
config = json.loads(Path(config_path).read_text())
answer = json.load(sys.stdin)
trajectory = [{"observation": {}, "info": {}}, create_stop_action(answer)]

with sync_playwright() as playwright:
    browser = playwright.chromium.connect_over_cdp(endpoint, timeout=8000)
    pages = [page for context in browser.contexts for page in context.pages if page.url == expected_url]
    if not pages:
        raise RuntimeError(f"No live Hopper page at {expected_url}")
    page = pages[-1]
    if os.environ["DATASET"] == "visualwebarena":
        caption = None
        if any(query.get("eval_vqa") for query in config["eval"].get("page_image_query", [])):
            from evaluation_harness.image_utils import get_captioning_fn
            import torch

            caption = get_captioning_fn("cpu", torch.float32, "Salesforce/blip2-flan-t5-xl")
        verdict = evaluator_router(config_path, captioning_fn=caption)(trajectory, config_path, page)
    else:
        cdp = page.context.new_cdp_session(page)
        verdict = evaluator_router(config_path)(trajectory, config_path, page, cdp)
    print(json.dumps({"score": verdict}))
