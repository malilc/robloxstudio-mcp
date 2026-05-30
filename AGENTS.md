# AGENTS.md

Guidance for AI coding agents working in this repository.

## Project Overview

This is a monorepo for Roblox Studio MCP:

- `packages/core`: shared MCP server, HTTP bridge, tool definitions, routing, tests.
- `packages/robloxstudio-mcp`: write-capable MCP package entrypoint.
- `packages/robloxstudio-mcp-inspector`: read-only inspector package entrypoint.
- `studio-plugin`: Roblox Studio plugin source written with roblox-ts.
- `scripts/build-plugin.mjs`: packages compiled plugin output into `.rbxmx` files and installs them into the local Roblox Plugins folder.

The write package exposes all tools. The inspector package must only expose read-only tools.

## Working Rules

- Prefer editing source files, not generated output.
- Do not manually edit `studio-plugin/MCPPlugin.rbxmx` or `studio-plugin/MCPInspectorPlugin.rbxmx`; regenerate them with the build scripts.
- Do not manually edit compiled `studio-plugin/out` output unless diagnosing generated code. Change `studio-plugin/src` and run `npm --prefix studio-plugin run build`.
- Keep tool definitions, tool handlers, Studio plugin handlers, README counts, and tests in sync when adding or removing tools.
- Treat `packages/core/src/tools/definitions.ts` as the source of truth for tool category and schema.
- Read-only tools must be categorized as `read`; mutating tools must be categorized as `write`.
- Avoid committing local Roblox place/test artifacts.
- Do not commit secrets, cookies, API keys, or local `.env` files.

## Common Commands

Install dependencies:

```bash
npm install
```

Run core tests:

```bash
npm test -w packages/core -- --runInBand
```

Run a targeted core test:

```bash
npm test -w packages/core -- animation-tools
```

Typecheck core:

```bash
npm run typecheck
```

Build packages:

```bash
npm run build
```

Build roblox-ts plugin output:

```bash
npm --prefix studio-plugin run build
```

Regenerate and install plugin artifacts:

```bash
npm run build:plugin
npm run build:plugin:inspector
```

On Windows PowerShell versions that do not support `&&`, run chained commands separately.

## Verification Expectations

For changes under `packages/core`, run at least:

```bash
npm test -w packages/core -- --runInBand
npm run typecheck
```

For package entrypoint or shared build changes, also run:

```bash
npm run build
```

For `studio-plugin/src` changes, run:

```bash
npm --prefix studio-plugin run build
npm run build:plugin
npm run build:plugin:inspector
```

If generated artifacts change, inspect and commit them intentionally.

## Tool Addition Checklist

When adding a new MCP tool:

1. Add the schema/category in `packages/core/src/tools/definitions.ts`.
2. Add the method in `packages/core/src/tools/index.ts`.
3. Add routing in `packages/core/src/http-server.ts`.
4. Add or update the Studio plugin route in `studio-plugin/src/modules/Communication.ts`.
5. Add plugin handler implementation under `studio-plugin/src/modules/handlers` when needed.
6. Add focused tests in `packages/core/src/__tests__`.
7. Update README tool counts and relevant docs.
8. Run core tests, typecheck, package build, roblox-ts build, and plugin artifact builds.

For inspector-safe functionality, verify `getReadOnlyTools()` includes only non-mutating tools.

## Roblox Studio MCP Testing

Default local server:

```text
http://localhost:58741
```

Useful endpoints:

- `GET /health`
- `GET /status`
- `GET /instances`
- `POST /mcp` for Streamable HTTP MCP clients

Before live Studio testing:

- Build and install the plugin artifacts.
- Restart Roblox Studio after installing a new `.rbxmx`; Studio can keep old plugin code in memory.
- Enable HTTP requests in Experience Settings > Security.
- Before live Studio smoke tests, check `/health` for duplicate warnings and plugin capabilities. If multiple main edit instances are connected, disconnect duplicate plugins before running write-tool smoke.
- Connect only one write-capable `MCP Server` plugin when testing write tools.
- Do not connect an old backup plugin at the same time. Extra `.rbxmx` files in the Roblox Plugins folder can load duplicate plugin instances and cause requests to be handled by stale code.
- Use `get_connected_instances` to confirm expected roles before targeted playtest calls.

Animation playtest previews require a connected playtest target such as `server` or `client-1`. Edit-mode previews use the `edit` plugin context.

## Generated Plugin Artifacts

The plugin build script installs artifacts into the local Roblox Plugins folder on Windows:

```text
%LOCALAPPDATA%\Roblox\Plugins
```

If Studio reports `Unknown endpoint` for a newly added route while the server exposes the new tool, suspect that Studio loaded an old plugin artifact or a duplicate backup plugin.

## Documentation

Keep README examples short and user-facing. Put deeper design notes or implementation plans under `docs/`.

The root README version line and inspector tool list must match the current tool definitions.
