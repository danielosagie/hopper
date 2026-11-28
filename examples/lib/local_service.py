from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess


@contextmanager
def connection(live: bool):
    if live or "HOPPER_TOKEN_FILE" in os.environ:
        base = os.environ.get("HOPPER_URL", "http://127.0.0.1:4747")
        state = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local" / "state")) / "hopper"
        token = Path(os.environ.get("HOPPER_TOKEN_FILE", Path(os.environ.get("HOPPER_HOME", state)) / "token"))
        yield base, token.read_text().strip()
        return

    cli = Path(__file__).resolve().parents[2] / "cli" / "hopper.mjs"
    with TemporaryDirectory(prefix="hopper-python-example-") as state:
        with subprocess.Popen(
            ["node", cli, "serve", "--offline", "--no-model", "--port", "0"],
            stdout=subprocess.PIPE, text=True, env={**os.environ, "HOPPER_HOME": state},
        ) as child:
            try:
                for line in child.stdout:
                    if line.startswith("Hopper is listening at "):
                        token = (Path(state) / "token").read_text().strip()
                        yield line.split()[-1], token
                        break
                else:
                    raise RuntimeError("Hopper did not start.")
            finally:
                child.terminate()
                try:
                    child.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
