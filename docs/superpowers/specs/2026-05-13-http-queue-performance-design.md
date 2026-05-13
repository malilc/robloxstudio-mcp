# HTTP, Queue, and Performance Hardening Design

**Date:** 2026-05-13  
**Scope:** First hardening phase for `robloxstudio-mcp` focused on HTTP daemon usability, request queue stability, and traversal/output performance limits.

## Context

`robloxstudio-mcp` currently works for stdio clients such as Claude Code and Codex because the MCP client spawns the package process. The same process also starts an HTTP bridge for the Roblox Studio plugin and exposes a streamable HTTP `/mcp` endpoint.

That mixed lifecycle is awkward for HTTP clients. When Codex, Claude, or Hermes connect over HTTP, the server needs to run as a long-lived daemon. Today the server still creates a stdio transport and registers shutdown handlers on stdin close, so a process launched only to serve HTTP can exit when stdin closes.

The bridge also has no explicit backpressure. Tool calls are queued in memory until the Studio plugin polls `/poll`, and a slow plugin or a burst of LLM tool calls can grow pending requests without a clear failure mode. The plugin can also receive the same pending request repeatedly if it polls again before it finishes and posts `/response`.

Several Studio-side tools recurse across large parts of the DataModel and serialize large JSON responses. On large places this can cause Studio stalls, 30s MCP timeouts, or responses too large for the LLM to use.

## Goals

1. Add an explicit HTTP daemon mode that can serve Codex HTTP, Claude HTTP, and LAN clients such as Hermes without depending on stdio lifecycle.
2. Add request queue limits and observability so overload fails quickly and clearly.
3. Add traversal and output budgets to high-risk tools without blocking large-place workflows.
4. Preserve existing stdio setup behavior for current users.

## Non-Goals

- No WebSocket rewrite between the plugin and Node server.
- No replacement of the existing `/poll`, `/ready`, `/response`, or `/proxy` protocol.
- No authentication token system in this phase. Host/port defaults and clear LAN warnings are included; bearer-token protection can be a follow-up.
- No broad refactor of all tool definitions or the full `RobloxStudioTools` class beyond changes needed for this phase.

## Design 1: HTTP Daemon Mode

Add explicit run modes to the package CLI:

```bash
robloxstudio-mcp                 # existing behavior, equivalent to --stdio
robloxstudio-mcp --stdio         # stdio-owned lifecycle: stdio MCP plus plugin HTTP bridge; keep current /mcp exposure for compatibility
robloxstudio-mcp --http          # streamable HTTP MCP transport plus plugin HTTP bridge; no stdio lifecycle
robloxstudio-mcp --both          # stdio and streamable HTTP transports for debugging/migration
```

Add options:

```bash
--host <host>
--port <port>
--no-legacy-port
```

Environment variables continue to work:

```text
ROBLOX_STUDIO_HOST
ROBLOX_STUDIO_PORT
```

`--http` mode starts the same Express app and streamable HTTP `/mcp` endpoint, marks MCP active, and keeps running until `SIGINT` or `SIGTERM`. It does not connect `StdioServerTransport` and does not listen for `process.stdin` close/end.

The default command keeps current behavior to avoid breaking Claude Code and Codex stdio users. For LAN use, docs should show:

```bash
robloxstudio-mcp --http --host 0.0.0.0 --port 58741
```

For local HTTP-only Codex testing, docs should show:

```bash
robloxstudio-mcp --http --host 127.0.0.1 --port 58741
```

When binding to `0.0.0.0`, the server should print a clear warning that write-capable MCP tools are exposed to the local network if the firewall allows inbound traffic.

### Implementation Shape

Split `RobloxStudioMCPServer.run()` into smaller lifecycle helpers:

- `startPrimaryOrProxyHttpBridge(options)`
- `startLegacyBridgeIfNeeded(options)`
- `startStdioTransport()`
- `startMaintenanceTimers()`
- `shutdown()`

The existing `createHttpServer()` can continue to provide both plugin bridge routes and streamable HTTP MCP routes when `serverConfig` is supplied.

## Design 2: Queue and Backpressure

Extend `BridgeService` with queue options:

```ts
interface BridgeServiceOptions {
  requestTimeoutMs?: number;
  maxPendingRequests?: number;
  maxPendingRequestsPerTarget?: number;
  requestRedeliveryMs?: number;
}
```

Initial defaults:

```text
requestTimeoutMs = 30000
maxPendingRequests = 50
maxPendingRequestsPerTarget = 25
requestRedeliveryMs = 0
```

`requestRedeliveryMs = 0` means a delivered request is not returned from `/poll` again before it times out. This avoids duplicate execution of write operations. If a response is lost, the request times out and the LLM can retry explicitly.

Track pending request state:

```ts
interface PendingRequest {
  id: string;
  endpoint: string;
  data: unknown;
  target: string;
  timestamp: number;
  deliveredAt?: number;
  deliveryCount: number;
}
```

Before enqueuing, `sendRequest()` checks total and per-target queue limits. If the queue is full, it rejects immediately with a clear overload error:

```text
Studio request queue is full for target "edit" (25/25 pending). Wait for Studio to finish current work or retry with a narrower request.
```

Expose queue metrics:

```json
{
  "pendingRequests": 4,
  "queue": {
    "maxPendingRequests": 50,
    "oldestAgeMs": 1200,
    "byTarget": {
      "edit": {
        "pending": 3,
        "delivered": 1,
        "oldestAgeMs": 1200
      }
    }
  }
}
```

Add metrics to `/health` and `/status`, keeping existing fields for compatibility.

### Duplicate Delivery Behavior

`getPendingRequest(callerRole)` returns the oldest undelivered request for that role. It marks the request delivered before returning it. Repeated plugin polls do not receive the same request while the first delivery is still pending.

This is intentionally conservative. It prevents duplicate edits, object creation, or deletes. Retry/redelivery for idempotent reads can be added later with per-tool metadata if needed.

## Design 3: Traversal and Output Budgets

Add budget controls to high-risk tools. Budgets should return partial results with a continuation hint instead of silently hanging or timing out.

### Response Contract

Tools that can truncate should include:

```json
{
  "truncated": true,
  "reason": "max_nodes",
  "nextHint": "Call get_project_structure with path='game.Workspace.FolderA' or lower maxDepth.",
  "stats": {
    "scanned": 2500,
    "returned": 200
  }
}
```

If not truncated, either omit `truncated` or set it to `false`.

### First-Pass Tool Coverage

Apply budgets to:

- `get_file_tree`
- `search_files`
- `search_objects`
- `get_project_structure`
- `get_descendants`
- `grep_scripts`
- `get_instance_properties` for script source payloads

Suggested defaults:

```text
maxDepth default remains existing per tool
maxNodes default = 500 for tree-style responses
maxResults default = existing default where present, otherwise 100
maxScriptsScanned default = 500 for content search
maxSourceBytes default = 50000 for source embedded in property responses
```

`get_script_source` should remain the preferred way to read large scripts. It already supports `startLine` and `endLine`; this design keeps that workflow and ensures responses clearly point users there when source is omitted or truncated elsewhere.

### Not a Stopper for Large Files

Limits should not prevent reading large files. They should force chunked access:

1. Use `grep_scripts` or a tree/search tool to find the relevant script path.
2. Use `get_script_source` with `startLine` and `endLine` to read the needed range.
3. Repeat with another range if needed.

The LLM still gets a path forward and avoids receiving unusable mega-responses.

### Budget Helper Shape

Create a small shared helper on the plugin side, for example:

```ts
interface TraversalBudget {
  maxNodes: number;
  visited: number;
  returned: number;
  truncated: boolean;
  reason?: string;
}
```

Handlers should call the helper before descending or appending results. This keeps behavior consistent without rewriting the entire plugin.

For script/source byte budgets, use string length checks before attaching large `Source` fields to generic property responses.

## Error Handling

Errors should remain actionable:

- Queue full errors should explain target, current queue size, and retry guidance.
- Truncated responses should not be errors.
- HTTP daemon startup failures should identify the port range and suggest stopping stale processes or choosing another port.
- LAN binding warnings should be visible on stderr.

## Compatibility

Existing stdio client setup remains valid:

```bash
claude mcp add robloxstudio -- npx -y robloxstudio-mcp@latest
codex mcp add robloxstudio -- npx -y robloxstudio-mcp@latest
```

HTTP setup becomes explicit:

```bash
robloxstudio-mcp --http --host 0.0.0.0 --port 58741
codex mcp add robloxstudio --url http://localhost:58741/mcp
```

For another LAN machine:

```text
http://<studio-machine-lan-ip>:58741/mcp
```

## Testing Plan

Tests should be written before implementation.

Core tests:

- `BridgeService` rejects when total queue limit is exceeded.
- `BridgeService` rejects when per-target queue limit is exceeded.
- `getPendingRequest()` marks a request delivered and does not return it again.
- Queue stats report pending, delivered, by-target counts, and oldest age.
- `/health` and `/status` include queue metrics.

Server lifecycle tests:

- HTTP mode can start without connecting stdio.
- HTTP mode does not register stdin close/end shutdown behavior.
- Stdio mode keeps current behavior.
- CLI parsing maps flags and env vars to the expected run options.

Performance tests:

- Tree/search handlers truncate at node/result budgets and include `nextHint`.
- `grep_scripts` respects existing `maxResults` and new scan budgets.
- `get_instance_properties` does not embed source beyond `maxSourceBytes` and points to `get_script_source`.
- `get_script_source(startLine, endLine)` remains capable of reading a large script in chunks.

## Rollout

Implement in this order:

1. Add lifecycle/run-mode tests and HTTP mode.
2. Add queue/backpressure tests and `BridgeService` metrics.
3. Add budget helper and apply it to one traversal tool.
4. Apply budgets to remaining high-risk tools.
5. Update README for stdio, local HTTP, and LAN HTTP usage.
6. Run full test, typecheck, build, and local HTTP smoke test.
