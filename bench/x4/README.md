# X4 browser benchmark

X4 compares three browser tool arms on the same offline tasks. [Protocol](PROTOCOL.md)

| App | Browser controls |
| --- | --- |
| Exhibit intake | Mantine modal wizard, selects and searchable multi-select with chips |
| Broadcast settings | Chakra tabs and a Lexical rich-text editor |
| Dispatch register | Fluent UI v9 dropdowns and an AG Grid Community grid |
| Print preflight | [shadcn/ui Base UI Select](https://ui.shadcn.com/docs/components/base/select), Command, react-day-picker and react-dropzone |
| Invoice review | Infinite scrolling queue and a payment preview editor on a separate loopback origin |

The production build contains the app code and the synthetic proof file. The task instructions and check data stay outside the served build. The original and revised URLs use different deterministic records. Both versions have the same task intent.

## Build and verify

Use Node 22, a Chrome build with extension support, and Playwriter 0.13.0 with its bundled extension. Use the package path immediately inside its install's `node_modules`.

```sh
npm ci --no-audit --no-fund
pnpm --dir bench/x4/fixtures install --frozen-lockfile
pnpm --dir bench/x4/fixtures build
node bench/x4/build-lock.mjs
node --test bench/x4/check.test.mjs
HOPPER_CHROMIUM=/path/to/chrome unshare -Urn sh -c \
  'ip link set lo up && exec node --test bench/x4/fixture.test.mjs'
```

The browser checks exercise both app versions through their controls. The fixture server listens separately on 127.0.0.1:8765 and 127.0.0.2:8766 inside the private network. Each server rejects writes and records any bytes it receives. The benchmark mounts the synthetic upload in the worker at `/tmp/proof.txt` and in Hopper's fixture directory.

## Run

```sh
bench/x4/campaign.sh playwriter w3-shared /path/to/chrome /path/to/node_modules/playwriter
bench/x4/campaign.sh after-pin w3-shared /path/to/chrome /path/to/node_modules/playwriter
bench/x4/campaign.sh report w3-shared /path/to/chrome /path/to/node_modules/playwriter
```

The lane scheduler invokes the first command at 16:00 Eastern, the second at 01:30, and the final report at 05:45. After a restart, it resumes the active phase within its scheduled window. After the campaign closes at 07:00, complete coverage authorizes a separate serial verification on the rebased code. A passing candidate can advance master. The runner checks the freeze and fixture build before any scored trial. It resumes from the per-slot receipts and retains both attempts for infrastructure retries. Use a separate output directory with `run.mjs --smoke` to test the model and browser gateway on the calibration page.

Scored receipts live under `w3-shared/receipts`. The author and helper receipts record hashes of their prompts and raw responses. The raw responses, calibration receipts, worker logs and environment checks stay in `w3-shared`. `REPORT-W3.md` reports the comparison and `w3-shared/coverage.json` lists missing slots and terminal infrastructure errors.
