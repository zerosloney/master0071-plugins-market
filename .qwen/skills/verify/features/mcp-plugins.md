# MCP plugins

`systemone-decision` ships a real MCP server with 2 tools (scenario dispatch + custom question) over 15 built-in decision scenarios. A host calls it over stdio, so the proof must speak JSON-RPC to the shipped `server.mjs`, not call the internal modules.

## Sub-features

- `systemone-decision`: tool listing and calls, scenario resolution, custom scenario override via `SYSTEMONE_SCENARIOS` / `SYSTEMONE_SCENARIOS_FILE`, answer templates per question type, batch budget, cache and quota files, plus two hooks (requirement-precheck and shell risk gate) that stay silent without `SYSTEMONE_API_KEY`.
- `systemone-decision`: stdio framing, protocol version, server identity, and scenario configuration.

## How to get to it (user POV)

The user installs the plugin into a host, the host spawns `mcp/server.mjs` over stdio, and the tools appear in the host's tool list. Decisions and their dispositions arrive through that channel.

## Driving it with run.mjs

```bash
node .qwen/skills/verify/run.mjs --only systemone
```

- `systemone`: `smoke.mjs`, `hook.smoke.mjs`, `contract.smoke.mjs`. The smoke suite starts a local `node:http` mock of the SystemOne endpoint and spawns the real server, so no API key or network is needed.

Evidence is the per-assertion `✓ <label>` lines in the step log, not the exit code alone.

## Gotchas

- `systemone-decision` clears the whole `SYSTEMONE_*` / `PLUGIN_DATA` variable family before each case. If you export those in your shell to test a real endpoint, the suite still passes against its mock — do not read that as proof your endpoint works.
- The suite normalizes the fixture path with `realpath` because Windows `TEMP` can be an 8.3 short name while git reports the long name. If you add assertions, compare normalized paths, not raw strings.
