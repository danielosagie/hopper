# Hopper rename

Hopper is the CLI, npm package, and dashboard name. The Chromium extension is Hopper bridge. The npm package exports `createHopperClient` and `HopperError`. The README covers the compiler, browser adapters, safety controls, and measured results. GitHub has the new repo description. I moved 22 lane reports into `docs/reports/` and the hosted receipts into `evidence/f15/`. [README](../README.md) · [Reports](.) · [Evidence](evidence)

## Compatibility

- The `fc` executable delegates to `hopper` and prints a deprecation notice. It is available for one release.
- Hopper reads deprecated `FC_*` variables and prints a notice. The corresponding `HOPPER_*` value takes precedence. The tray launcher also accepts the deprecated `ANORHA_FC_ROOT` alias for `ANORHA_HOPPER_ROOT`.
- On first use, Hopper moves the old default state directory from `form-compiler` to `hopper` under `XDG_STATE_HOME` or `~/.local/state`. If both directories exist, Hopper uses `hopper`. The model loader can still read the existing weights under `~/.local/share/form-compiler-f1`.
- Existing imports of `createClient` and `FormCompilerError` resolve to the renamed SDK exports.

## Checks

- All 129 tests passed with `node --test --test-concurrency=1 test/*.test.mjs`. Earlier runs hit disk stalls, timeouts, and an intermittent file-proof assertion. The passing run used a temporary in-memory copy with the runtime cache fixtures.
- `hopper demo` completed offline extraction, navigation, a two-step fill, and cache replay with zero model calls on replay.
- `hopper --help` printed the new command names. The installed `fc` alias printed its deprecation notice and the same help.

## Push

I pushed `master` to `origin` and verified the remote SHA `d551edc2ed53c692b66113e6206e338e41047679`.
