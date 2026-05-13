# HTTP Queue Performance Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add stable HTTP daemon mode, request queue backpressure, and traversal/output budgets without breaking existing stdio users.

**Architecture:** Introduce a small run-options parser so package entrypoints can choose stdio, HTTP-only, or both. Harden `BridgeService` as the single queue owner, expose queue metrics through HTTP status endpoints, and add Studio plugin budget helpers used by high-risk traversal/search handlers. Keep protocol routes unchanged.

**Tech Stack:** TypeScript ESM, Jest/ts-jest, Express, `@modelcontextprotocol/sdk`, roblox-ts plugin build.

---

## Scope Check

This plan implements the approved spec at `docs/superpowers/specs/2026-05-13-http-queue-performance-design.md`.

The spec has three tightly related subsystems:

- HTTP daemon mode
- Queue/backpressure
- Performance limits

They are kept in one plan because HTTP daemon mode exposes long-lived remote clients, queue hardening protects that daemon, and performance budgets prevent large tool calls from starving the same queue.

## File Structure

Create:

- `packages/core/src/run-options.ts` - parse CLI/env options and normalize server run mode.
- `packages/core/src/__tests__/run-options.test.ts` - TDD coverage for run mode parsing.
- `studio-plugin/src/modules/Budget.ts` - pure roblox-ts helper for traversal and output budgets.

Modify:

- `packages/core/src/server.ts` - consume run options and split stdio vs HTTP lifecycle.
- `packages/core/src/index.ts` - export run option types/helpers for package entrypoints.
- `packages/robloxstudio-mcp/src/index.ts` - parse CLI flags before calling `server.run()`.
- `packages/robloxstudio-mcp-inspector/src/index.ts` - parse CLI flags before calling `server.run()`.
- `packages/core/src/bridge-service.ts` - add queue options, duplicate delivery guard, and queue stats.
- `packages/core/src/http-server.ts` - include queue stats in `/health` and `/status`.
- `packages/core/src/__tests__/bridge-service.test.ts` - backpressure and delivery tests.
- `packages/core/src/__tests__/http-server.test.ts` - queue metrics on status endpoints.
- `packages/core/src/__tests__/integration.test.ts` - update request/response flow for delivered request behavior.
- `studio-plugin/src/modules/handlers/QueryHandlers.ts` - apply budgets to tree/search/descendant/grep handlers.
- `studio-plugin/src/modules/handlers/ScriptHandlers.ts` - ensure chunked script read remains the preferred large-file path.
- `README.md` - document stdio, local HTTP, and LAN HTTP modes.

Do not restructure `packages/core/src/tools/index.ts` or `definitions.ts` in this phase.

---

### Task 1: Add Run Option Parser

**Files:**
- Create: `packages/core/src/run-options.ts`
- Create: `packages/core/src/__tests__/run-options.test.ts`
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: Write the failing parser tests**

Create `packages/core/src/__tests__/run-options.test.ts`:

```ts
import {
  parseRunOptions,
  shouldAttachStdinShutdown,
  shouldStartHttp,
  shouldStartStdio,
} from '../run-options.js';

describe('parseRunOptions', () => {
  test('defaults to existing stdio-owned behavior', () => {
    expect(parseRunOptions([], {})).toEqual({
      mode: 'stdio',
      host: '0.0.0.0',
      port: 58741,
      legacyPort: true,
    });
  });

  test('parses explicit http mode with host and port', () => {
    expect(parseRunOptions(['--http', '--host', '127.0.0.1', '--port', '6000'], {})).toEqual({
      mode: 'http',
      host: '127.0.0.1',
      port: 6000,
      legacyPort: true,
    });
  });

  test('parses both mode and disables legacy port', () => {
    expect(parseRunOptions(['--both', '--no-legacy-port'], {})).toEqual({
      mode: 'both',
      host: '0.0.0.0',
      port: 58741,
      legacyPort: false,
    });
  });

  test('environment variables override defaults but flags win over env', () => {
    expect(parseRunOptions(['--port', '6200'], {
      ROBLOX_STUDIO_HOST: '127.0.0.1',
      ROBLOX_STUDIO_PORT: '6100',
    })).toEqual({
      mode: 'stdio',
      host: '127.0.0.1',
      port: 6200,
      legacyPort: true,
    });
  });

  test('rejects invalid mode combinations', () => {
    expect(() => parseRunOptions(['--http', '--stdio'], {})).toThrow(
      'Choose only one run mode'
    );
  });

  test('rejects invalid port values', () => {
    expect(() => parseRunOptions(['--port', 'abc'], {})).toThrow(
      'Invalid port "abc"'
    );
  });
});

describe('run mode helpers', () => {
  test('stdio mode starts stdio and http bridge', () => {
    const options = parseRunOptions(['--stdio'], {});
    expect(shouldStartStdio(options)).toBe(true);
    expect(shouldStartHttp(options)).toBe(true);
    expect(shouldAttachStdinShutdown(options)).toBe(true);
  });

  test('http mode starts http bridge without stdio lifecycle', () => {
    const options = parseRunOptions(['--http'], {});
    expect(shouldStartStdio(options)).toBe(false);
    expect(shouldStartHttp(options)).toBe(true);
    expect(shouldAttachStdinShutdown(options)).toBe(false);
  });

  test('both mode starts both transports but does not let stdin own shutdown', () => {
    const options = parseRunOptions(['--both'], {});
    expect(shouldStartStdio(options)).toBe(true);
    expect(shouldStartHttp(options)).toBe(true);
    expect(shouldAttachStdinShutdown(options)).toBe(false);
  });
});
```

- [ ] **Step 2: Run parser test to verify it fails**

Run:

```bash
npm test -w packages/core -- run-options
```

Expected: FAIL because `../run-options.js` does not exist.

- [ ] **Step 3: Implement the parser**

Create `packages/core/src/run-options.ts`:

```ts
export type RunMode = 'stdio' | 'http' | 'both';

export interface RunOptions {
  mode: RunMode;
  host: string;
  port: number;
  legacyPort: boolean;
}

export type EnvLike = Record<string, string | undefined>;

function readFlagValue(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx === -1) return undefined;
  const value = argv[idx + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid port "${value}"`);
  }
  return parsed;
}

export function parseRunOptions(argv: string[] = [], env: EnvLike = process.env): RunOptions {
  const modeFlags = [
    argv.includes('--stdio') ? 'stdio' : undefined,
    argv.includes('--http') ? 'http' : undefined,
    argv.includes('--both') ? 'both' : undefined,
  ].filter(Boolean) as RunMode[];

  if (modeFlags.length > 1) {
    throw new Error('Choose only one run mode: --stdio, --http, or --both');
  }

  const mode = modeFlags[0] ?? 'stdio';
  const host = readFlagValue(argv, '--host') ?? env.ROBLOX_STUDIO_HOST ?? '0.0.0.0';
  const port = parsePort(readFlagValue(argv, '--port') ?? env.ROBLOX_STUDIO_PORT, 58741);

  return {
    mode,
    host,
    port,
    legacyPort: !argv.includes('--no-legacy-port'),
  };
}

export function shouldStartStdio(options: RunOptions): boolean {
  return options.mode === 'stdio' || options.mode === 'both';
}

export function shouldStartHttp(options: RunOptions): boolean {
  return options.mode === 'stdio' || options.mode === 'http' || options.mode === 'both';
}

export function shouldAttachStdinShutdown(options: RunOptions): boolean {
  return options.mode === 'stdio';
}
```

- [ ] **Step 4: Export parser helpers**

Add to `packages/core/src/index.ts`:

```ts
export {
  parseRunOptions,
  shouldAttachStdinShutdown,
  shouldStartHttp,
  shouldStartStdio,
} from './run-options.js';
export type { RunMode, RunOptions } from './run-options.js';
```

- [ ] **Step 5: Run parser test to verify it passes**

Run:

```bash
npm test -w packages/core -- run-options
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/run-options.ts packages/core/src/__tests__/run-options.test.ts packages/core/src/index.ts
git commit -m "feat(core): add server run option parser"
```

---

### Task 2: Wire Run Modes Into Server Lifecycle

**Files:**
- Modify: `packages/core/src/server.ts`
- Modify: `packages/robloxstudio-mcp/src/index.ts`
- Modify: `packages/robloxstudio-mcp-inspector/src/index.ts`
- Test: `packages/core/src/__tests__/run-options.test.ts`

- [ ] **Step 1: Extend the existing run-options tests for package argv slicing**

Append to `packages/core/src/__tests__/run-options.test.ts`:

```ts
test('ignores non-mode package flags passed to package entrypoints', () => {
  expect(parseRunOptions(['--open-cloud-key', 'abc', '--http'], {}).mode).toBe('http');
});
```

- [ ] **Step 2: Run the test**

Run:

```bash
npm test -w packages/core -- run-options
```

Expected: PASS if parser already ignores unknown flags; if it fails, adjust parser without changing the expected behavior.

- [ ] **Step 3: Update `server.ts` imports and `run()` signature**

In `packages/core/src/server.ts`, add imports:

```ts
import {
  parseRunOptions,
  shouldAttachStdinShutdown,
  shouldStartHttp,
  shouldStartStdio,
  type RunOptions,
} from './run-options.js';
```

Change:

```ts
async run() {
```

to:

```ts
async run(options: Partial<RunOptions> = {}) {
  const runOptions: RunOptions = {
    ...parseRunOptions([], process.env),
    ...options,
  };
```

Then replace local `basePort` and `host` initialization with:

```ts
    const basePort = runOptions.port;
    const host = runOptions.host;
```

- [ ] **Step 4: Gate HTTP startup**

Wrap the primary/proxy HTTP setup in:

```ts
    if (shouldStartHttp(runOptions)) {
      try {
        primaryApp = createHttpServer(this.tools, this.bridge, this.allowedToolNames, this.config);
        const result = await listenWithRetry(primaryApp, host, basePort, 5);
        httpHandle = result.server;
        boundPort = result.port;
        console.error(`HTTP server listening on ${host}:${boundPort} for Studio plugin (primary mode)`);
        console.error(`Streamable HTTP MCP endpoint: http://localhost:${boundPort}/mcp`);
        if (host === '0.0.0.0') {
          console.error('Warning: robloxstudio-mcp is listening on 0.0.0.0. If your firewall allows inbound traffic, LAN clients can call write-capable Studio tools.');
        }
      } catch {
        bridgeMode = 'proxy';
        primaryApp = undefined;
        const proxyBridge = new ProxyBridgeService(`http://localhost:${basePort}`);
        this.bridge = proxyBridge;
        this.tools = new RobloxStudioTools(this.bridge);
        console.error(`All ports ${basePort}-${basePort + 4} in use - entering proxy mode (forwarding to localhost:${basePort})`);
        const promotionIntervalMs = parseInt(process.env.ROBLOX_STUDIO_PROXY_PROMOTION_INTERVAL_MS || '5000');
        promotionInterval = setInterval(async () => {
          try {
            this.bridge = new BridgeService();
            this.tools = new RobloxStudioTools(this.bridge);
            primaryApp = createHttpServer(this.tools, this.bridge, this.allowedToolNames, this.config);
            const result = await listenWithRetry(primaryApp, host, basePort, 5);
            httpHandle = result.server;
            boundPort = result.port;
            bridgeMode = 'primary';
            (primaryApp as any).setMCPServerActive(true);
            console.error(`Promoted from proxy to primary on port ${boundPort}`);
            if (promotionInterval) clearInterval(promotionInterval);
          } catch {
            this.bridge = new ProxyBridgeService(`http://localhost:${basePort}`);
            this.tools = new RobloxStudioTools(this.bridge);
            primaryApp = undefined;
          }
        }, promotionIntervalMs);
      }
    }
```

Keep the existing proxy behavior inside the new block. Do not enter proxy mode when HTTP is disabled.

- [ ] **Step 5: Gate legacy listener**

Change the legacy listener guard to:

```ts
    if (runOptions.legacyPort && boundPort !== LEGACY_PORT && bridgeMode === 'primary' && shouldStartHttp(runOptions)) {
```

- [ ] **Step 6: Gate stdio transport and stdin shutdown**

Replace the current unconditional stdio startup with:

```ts
    if (shouldStartStdio(runOptions)) {
      const transport = new StdioServerTransport();
      await this.server.connect(transport);
      console.error(`${this.config.name} v${this.config.version} running on stdio`);
    }
```

Replace:

```ts
    process.stdin.on('end', shutdown);
    process.stdin.on('close', shutdown);
```

with:

```ts
    if (shouldAttachStdinShutdown(runOptions)) {
      process.stdin.on('end', shutdown);
      process.stdin.on('close', shutdown);
    }
```

- [ ] **Step 7: Mark HTTP active in HTTP-only mode**

Keep:

```ts
    if (primaryApp) {
      (primaryApp as any).setMCPServerActive(true);
    }
```

This ensures `/poll` returns `mcpConnected: true` when a streamable HTTP client is using `/mcp`.

- [ ] **Step 8: Pass parsed options from package entrypoints**

In `packages/robloxstudio-mcp/src/index.ts`, import `parseRunOptions`:

```ts
import { RobloxStudioMCPServer, getAllTools, parseRunOptions } from '@robloxstudio-mcp/core';
```

Before `server.run()`, add:

```ts
  const runOptions = parseRunOptions(process.argv.slice(2), process.env);
```

Change:

```ts
  server.run().catch((error) => {
```

to:

```ts
  server.run(runOptions).catch((error) => {
```

In `packages/robloxstudio-mcp-inspector/src/index.ts`, import `parseRunOptions`:

```ts
import { RobloxStudioMCPServer, getReadOnlyTools, parseRunOptions } from '@robloxstudio-mcp/core';
```

Before creating or running the server, add:

```ts
const runOptions = parseRunOptions(process.argv.slice(2), process.env);
```

Change:

```ts
server.run().catch((error) => {
```

to:

```ts
server.run(runOptions).catch((error) => {
```

- [ ] **Step 9: Verify core build**

Run:

```bash
npm run build -w packages/core
```

Expected: PASS.

- [ ] **Step 10: Verify package builds**

Run:

```bash
npm run build -w packages/robloxstudio-mcp
npm run build -w packages/robloxstudio-mcp-inspector
```

Expected: both PASS.

- [ ] **Step 11: Commit**

```bash
git add packages/core/src/server.ts packages/robloxstudio-mcp/src/index.ts packages/robloxstudio-mcp-inspector/src/index.ts packages/core/src/__tests__/run-options.test.ts
git commit -m "feat(core): support explicit http run mode"
```

---

### Task 3: Add Queue Options and Backpressure

**Files:**
- Modify: `packages/core/src/bridge-service.ts`
- Modify: `packages/core/src/__tests__/bridge-service.test.ts`

- [ ] **Step 1: Write failing backpressure tests**

Append to `packages/core/src/__tests__/bridge-service.test.ts`:

```ts
describe('Backpressure', () => {
  test('rejects when total pending request limit is reached', async () => {
    const bridge = new BridgeService({ maxPendingRequests: 1 });
    const first = bridge.sendRequest('/api/one', {});
    first.catch(() => {});

    await expect(bridge.sendRequest('/api/two', {})).rejects.toThrow(
      'Studio request queue is full'
    );

    bridge.clearAllPendingRequests();
    await expect(first).rejects.toThrow('Connection closed');
  });

  test('rejects when per-target pending request limit is reached', async () => {
    const bridge = new BridgeService({ maxPendingRequestsPerTarget: 1 });
    const first = bridge.sendRequest('/api/one', {}, 'edit');
    first.catch(() => {});

    await expect(bridge.sendRequest('/api/two', {}, 'edit')).rejects.toThrow(
      'target "edit"'
    );

    bridge.clearAllPendingRequests();
    await expect(first).rejects.toThrow('Connection closed');
  });

  test('allows separate targets up to per-target limit', async () => {
    const bridge = new BridgeService({ maxPendingRequestsPerTarget: 1 });
    const edit = bridge.sendRequest('/api/edit', {}, 'edit');
    const server = bridge.sendRequest('/api/server', {}, 'server');
    edit.catch(() => {});
    server.catch(() => {});

    expect(bridge.getPendingRequestCount()).toBe(2);

    bridge.clearAllPendingRequests();
    await expect(edit).rejects.toThrow('Connection closed');
    await expect(server).rejects.toThrow('Connection closed');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
npm test -w packages/core -- bridge-service
```

Expected: FAIL because `BridgeService` constructor does not accept queue options.

- [ ] **Step 3: Add queue option types and defaults**

In `packages/core/src/bridge-service.ts`, add near the interfaces:

```ts
export interface BridgeServiceOptions {
  requestTimeoutMs?: number;
  maxPendingRequests?: number;
  maxPendingRequestsPerTarget?: number;
  requestRedeliveryMs?: number;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_MAX_PENDING_REQUESTS = 50;
const DEFAULT_MAX_PENDING_REQUESTS_PER_TARGET = 25;
const DEFAULT_REQUEST_REDELIVERY_MS = 0;
```

Change private fields:

```ts
  private requestTimeout = 30000;
```

to:

```ts
  private requestTimeout: number;
  private maxPendingRequests: number;
  private maxPendingRequestsPerTarget: number;
  private requestRedeliveryMs: number;

  constructor(options: BridgeServiceOptions = {}) {
    this.requestTimeout = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxPendingRequests = options.maxPendingRequests ?? DEFAULT_MAX_PENDING_REQUESTS;
    this.maxPendingRequestsPerTarget = options.maxPendingRequestsPerTarget ?? DEFAULT_MAX_PENDING_REQUESTS_PER_TARGET;
    this.requestRedeliveryMs = options.requestRedeliveryMs ?? DEFAULT_REQUEST_REDELIVERY_MS;
  }
```

- [ ] **Step 4: Add count helper and overload check**

Add private helpers inside `BridgeService`:

```ts
  private getPendingCountForTarget(target: string): number {
    let count = 0;
    for (const request of this.pendingRequests.values()) {
      if (request.target === target) count++;
    }
    return count;
  }

  private assertQueueCapacity(target: string): void {
    if (this.pendingRequests.size >= this.maxPendingRequests) {
      throw new Error(
        `Studio request queue is full (${this.pendingRequests.size}/${this.maxPendingRequests} pending). Wait for Studio to finish current work or retry with a narrower request.`
      );
    }

    const targetCount = this.getPendingCountForTarget(target);
    if (targetCount >= this.maxPendingRequestsPerTarget) {
      throw new Error(
        `Studio request queue is full for target "${target}" (${targetCount}/${this.maxPendingRequestsPerTarget} pending). Wait for Studio to finish current work or retry with a narrower request.`
      );
    }
  }
```

At the top of `sendRequest()` after `const requestId = uuidv4();`, add:

```ts
    this.assertQueueCapacity(target);
```

- [ ] **Step 5: Run tests**

Run:

```bash
npm test -w packages/core -- bridge-service
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/bridge-service.ts packages/core/src/__tests__/bridge-service.test.ts
git commit -m "feat(core): add bridge queue backpressure"
```

---

### Task 4: Add Duplicate Delivery Guard and Queue Stats

**Files:**
- Modify: `packages/core/src/bridge-service.ts`
- Modify: `packages/core/src/__tests__/bridge-service.test.ts`

- [ ] **Step 1: Write failing delivery and stats tests**

Append to `packages/core/src/__tests__/bridge-service.test.ts`:

```ts
describe('Delivery Tracking', () => {
  test('marks request delivered and does not return it again before response', async () => {
    const bridge = new BridgeService();
    const pending = bridge.sendRequest('/api/test', {});
    pending.catch(() => {});

    const firstPoll = bridge.getPendingRequest('edit');
    expect(firstPoll?.request.endpoint).toBe('/api/test');

    const secondPoll = bridge.getPendingRequest('edit');
    expect(secondPoll).toBeNull();

    bridge.resolveRequest(firstPoll!.requestId, { ok: true });
    await expect(pending).resolves.toEqual({ ok: true });
  });

  test('queue stats include pending, delivered, target counts, and oldest age', () => {
    const bridge = new BridgeService();
    bridge.sendRequest('/api/edit', {}, 'edit').catch(() => {});
    bridge.sendRequest('/api/server', {}, 'server').catch(() => {});

    const delivered = bridge.getPendingRequest('edit');
    expect(delivered).not.toBeNull();

    const stats = bridge.getQueueStats(Date.now() + 1000);
    expect(stats.pending).toBe(2);
    expect(stats.maxPendingRequests).toBe(50);
    expect(stats.byTarget.edit.pending).toBe(1);
    expect(stats.byTarget.edit.delivered).toBe(1);
    expect(stats.byTarget.server.pending).toBe(1);
    expect(stats.oldestAgeMs).toBeGreaterThanOrEqual(1000);

    bridge.clearAllPendingRequests();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```bash
npm test -w packages/core -- bridge-service
```

Expected: FAIL because delivery tracking and `getQueueStats()` do not exist.

- [ ] **Step 3: Extend pending request shape**

In `packages/core/src/bridge-service.ts`, extend `PendingRequest`:

```ts
  deliveredAt?: number;
  deliveryCount: number;
```

When creating `request`, add:

```ts
        deliveryCount: 0,
```

- [ ] **Step 4: Add queue stats types and method**

Add exported interfaces:

```ts
export interface QueueTargetStats {
  pending: number;
  delivered: number;
  oldestAgeMs: number;
}

export interface QueueStats {
  pending: number;
  delivered: number;
  maxPendingRequests: number;
  maxPendingRequestsPerTarget: number;
  oldestAgeMs: number;
  byTarget: Record<string, QueueTargetStats>;
}
```

Add method to `BridgeService`:

```ts
  getQueueStats(now = Date.now()): QueueStats {
    const byTarget: Record<string, QueueTargetStats> = {};
    let oldestAgeMs = 0;
    let delivered = 0;

    for (const request of this.pendingRequests.values()) {
      const age = Math.max(0, now - request.timestamp);
      oldestAgeMs = Math.max(oldestAgeMs, age);

      if (!byTarget[request.target]) {
        byTarget[request.target] = { pending: 0, delivered: 0, oldestAgeMs: 0 };
      }

      byTarget[request.target].pending++;
      byTarget[request.target].oldestAgeMs = Math.max(byTarget[request.target].oldestAgeMs, age);

      if (request.deliveredAt !== undefined) {
        delivered++;
        byTarget[request.target].delivered++;
      }
    }

    return {
      pending: this.pendingRequests.size,
      delivered,
      maxPendingRequests: this.maxPendingRequests,
      maxPendingRequestsPerTarget: this.maxPendingRequestsPerTarget,
      oldestAgeMs,
      byTarget,
    };
  }
```

- [ ] **Step 5: Update `getPendingRequest()` to skip delivered requests**

Inside `getPendingRequest(callerRole = 'edit')`, update the loop:

```ts
    const now = Date.now();

    for (const request of this.pendingRequests.values()) {
      if (request.target !== callerRole) continue;
      if (request.deliveredAt !== undefined) {
        if (this.requestRedeliveryMs === 0) continue;
        if (now - request.deliveredAt < this.requestRedeliveryMs) continue;
      }
      if (!oldestRequest || request.timestamp < oldestRequest.timestamp) {
        oldestRequest = request;
      }
    }
```

Before returning `oldestRequest`, mark it delivered:

```ts
      oldestRequest.deliveredAt = now;
      oldestRequest.deliveryCount++;
```

- [ ] **Step 6: Run tests**

Run:

```bash
npm test -w packages/core -- bridge-service
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/core/src/bridge-service.ts packages/core/src/__tests__/bridge-service.test.ts
git commit -m "feat(core): track bridge request delivery"
```

---

### Task 5: Expose Queue Metrics in HTTP Status

**Files:**
- Modify: `packages/core/src/http-server.ts`
- Modify: `packages/core/src/__tests__/http-server.test.ts`
- Modify: `packages/core/src/__tests__/integration.test.ts`

- [ ] **Step 1: Write failing HTTP metrics test**

Append to `packages/core/src/__tests__/http-server.test.ts` inside `describe('Status Endpoint', ...)`:

```ts
    test('/health and /status include queue metrics', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);
      app.setMCPServerActive(true);

      const pending = bridge.sendRequest('/api/test', {}, 'edit');
      pending.catch(() => {});
      bridge.getPendingRequest('edit');

      const health = await request(app).get('/health').expect(200);
      expect(health.body.queue.pending).toBe(1);
      expect(health.body.queue.delivered).toBe(1);
      expect(health.body.queue.byTarget.edit.pending).toBe(1);

      const status = await request(app).get('/status').expect(200);
      expect(status.body.queue.pending).toBe(1);
      expect(status.body.queue.byTarget.edit.delivered).toBe(1);

      bridge.clearAllPendingRequests();
      await expect(pending).rejects.toThrow('Connection closed');
    });
```

- [ ] **Step 2: Run HTTP tests to verify failure**

Run:

```bash
npm test -w packages/core -- http-server
```

Expected: FAIL because `queue` is missing.

- [ ] **Step 3: Add queue metrics to `/health` and `/status`**

In `packages/core/src/http-server.ts`, add `queue: bridge.getQueueStats(),` to the JSON response in `/health`:

```ts
      pendingRequests: bridge.getPendingRequestCount(),
      queue: bridge.getQueueStats(),
      proxyInstanceCount: proxyInstances.size,
```

Add the same field in `/status`:

```ts
      lastMCPActivity,
      queue: bridge.getQueueStats(),
      uptime: mcpServerActive ? Date.now() - mcpServerStartTime : 0
```

- [ ] **Step 4: Update integration test for duplicate delivery behavior**

In `packages/core/src/__tests__/integration.test.ts`, add after the first poll in the request/response cycle:

```ts
      const duplicatePoll = await request(app).get('/poll').expect(200);
      expect(duplicatePoll.body.request).toBeNull();
```

This confirms the request is not redelivered before `/response`.

- [ ] **Step 5: Run affected tests**

Run:

```bash
npm test -w packages/core -- http-server integration
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/http-server.ts packages/core/src/__tests__/http-server.test.ts packages/core/src/__tests__/integration.test.ts
git commit -m "feat(core): expose bridge queue metrics"
```

---

### Task 6: Add Studio Plugin Budget Helper

**Files:**
- Create: `studio-plugin/src/modules/Budget.ts`

- [ ] **Step 1: Create budget helper**

Create `studio-plugin/src/modules/Budget.ts`:

```ts
export interface TraversalBudget {
	maxNodes: number;
	maxResults: number;
	maxScriptsScanned: number;
	maxSourceBytes: number;
	visited: number;
	returned: number;
	scriptsScanned: number;
	truncated: boolean;
	reason?: string;
	nextHint?: string;
}

function readNumber(value: unknown, fallback: number): number {
	if (typeIs(value, "number") && value > 0) return value;
	return fallback;
}

function createBudget(requestData: Record<string, unknown>, defaults?: Partial<TraversalBudget>): TraversalBudget {
	return {
		maxNodes: readNumber(requestData.maxNodes, defaults?.maxNodes ?? 500),
		maxResults: readNumber(requestData.maxResults, defaults?.maxResults ?? 100),
		maxScriptsScanned: readNumber(requestData.maxScriptsScanned, defaults?.maxScriptsScanned ?? 500),
		maxSourceBytes: readNumber(requestData.maxSourceBytes, defaults?.maxSourceBytes ?? 50000),
		visited: 0,
		returned: 0,
		scriptsScanned: 0,
		truncated: false,
		reason: undefined,
		nextHint: undefined,
	};
}

function markTruncated(budget: TraversalBudget, reason: string, nextHint: string) {
	if (!budget.truncated) {
		budget.truncated = true;
		budget.reason = reason;
		budget.nextHint = nextHint;
	}
}

function tryVisit(budget: TraversalBudget, nextHint: string): boolean {
	if (budget.visited >= budget.maxNodes) {
		markTruncated(budget, "max_nodes", nextHint);
		return false;
	}
	budget.visited++;
	return true;
}

function tryReturn(budget: TraversalBudget, nextHint: string): boolean {
	if (budget.returned >= budget.maxResults) {
		markTruncated(budget, "max_results", nextHint);
		return false;
	}
	budget.returned++;
	return true;
}

function tryScanScript(budget: TraversalBudget, nextHint: string): boolean {
	if (budget.scriptsScanned >= budget.maxScriptsScanned) {
		markTruncated(budget, "max_scripts_scanned", nextHint);
		return false;
	}
	budget.scriptsScanned++;
	return true;
}

function toResponseFields(budget: TraversalBudget): Record<string, unknown> {
	return {
		truncated: budget.truncated,
		reason: budget.reason,
		nextHint: budget.nextHint,
		stats: {
			visited: budget.visited,
			returned: budget.returned,
			scriptsScanned: budget.scriptsScanned,
			maxNodes: budget.maxNodes,
			maxResults: budget.maxResults,
			maxScriptsScanned: budget.maxScriptsScanned,
		},
	};
}

export = {
	createBudget,
	markTruncated,
	tryVisit,
	tryReturn,
	tryScanScript,
	toResponseFields,
};
```

- [ ] **Step 2: Run plugin build**

Run:

```bash
npm run build -w studio-plugin
```

Expected: PASS. This repo does not currently have a Roblox plugin unit-test harness; compile is the verification for this pure helper.

- [ ] **Step 3: Commit**

```bash
git add studio-plugin/src/modules/Budget.ts
git commit -m "feat(plugin): add traversal budget helper"
```

---

### Task 7: Apply Budgets to Tree and Descendant Tools

**Files:**
- Modify: `studio-plugin/src/modules/handlers/QueryHandlers.ts`
- Modify: `packages/core/src/tools/definitions.ts`

- [ ] **Step 1: Add budget schema fields for tree tools**

In `packages/core/src/tools/definitions.ts`, add optional `maxNodes` and `maxResults` properties to `get_file_tree`, `get_project_structure`, and `get_descendants` input schemas.

Use this property shape:

```ts
        maxNodes: {
          type: 'number',
          description: 'Maximum instances to visit before returning a truncated response (default: 500)'
        },
        maxResults: {
          type: 'number',
          description: 'Maximum result nodes to return before truncating (default: 100 for flat lists, 500 for trees)'
        }
```

- [ ] **Step 2: Import budget helper**

At the top of `studio-plugin/src/modules/handlers/QueryHandlers.ts`, add:

```ts
import Budget from "../Budget";
```

- [ ] **Step 3: Apply budget to `getFileTree`**

Inside `getFileTree`, after `startInstance` validation, add:

```ts
	const budget = Budget.createBudget(requestData, { maxNodes: 500, maxResults: 500 });
```

At the start of `buildTree(instance, depth)`, add:

```ts
		if (!Budget.tryVisit(budget, `Call get_file_tree with a narrower path under ${getInstancePath(instance)}`)) {
			return { name: instance.Name, className: instance.ClassName, path: getInstancePath(instance), children: [] };
		}
		if (!Budget.tryReturn(budget, `Call get_file_tree with a narrower path under ${getInstancePath(instance)}`)) {
			return { name: instance.Name, className: instance.ClassName, path: getInstancePath(instance), children: [] };
		}
```

Change return object to include budget fields:

```ts
	return {
		tree: buildTree(startInstance, 0),
		timestamp: tick(),
		...Budget.toResponseFields(budget),
	};
```

- [ ] **Step 4: Apply budget to `getProjectStructure`**

After `showScriptsOnly`:

```ts
	const budget = Budget.createBudget(requestData, { maxNodes: 500, maxResults: 500 });
```

At the start of `getStructure(instance, depth)`, add:

```ts
		if (!Budget.tryVisit(budget, `Call get_project_structure with path='${getInstancePath(instance)}' and lower maxDepth.`)) {
			return {
				name: instance.Name,
				className: instance.ClassName,
				path: getInstancePath(instance),
				children: [],
			};
		}
		if (!Budget.tryReturn(budget, `Call get_project_structure with path='${getInstancePath(instance)}' and lower maxDepth.`)) {
			return {
				name: instance.Name,
				className: instance.ClassName,
				path: getInstancePath(instance),
				children: [],
			};
		}
```

Before returning `result`, add:

```ts
	Object.assign(result, Budget.toResponseFields(budget));
```

- [ ] **Step 5: Apply budget to `getDescendants`**

Inside `getDescendants`, after resolving `instance`, add:

```ts
	const budget = Budget.createBudget(requestData, { maxNodes: 500, maxResults: 100 });
```

At the start of `collect(inst, depth)`:

```ts
		if (budget.truncated) return;
		if (!Budget.tryVisit(budget, `Call get_descendants with a narrower instancePath under ${getInstancePath(inst)}.`)) return;
```

Before `descendants.push(...)`, add:

```ts
			if (!Budget.tryReturn(budget, `Call get_descendants with a narrower instancePath under ${getInstancePath(child)}.`)) return;
```

Change return:

```ts
	return { instancePath, descendants, count: descendants.size(), maxDepth, ...Budget.toResponseFields(budget) };
```

- [ ] **Step 6: Verify plugin and schema tests**

Run:

```bash
npm run build -w studio-plugin
npm test -w packages/core -- tool-schema
```

Expected: both PASS.

- [ ] **Step 7: Commit**

```bash
git add studio-plugin/src/modules/handlers/QueryHandlers.ts packages/core/src/tools/definitions.ts
git commit -m "feat(plugin): budget tree traversal tools"
```

---

### Task 8: Apply Budgets to Search and Grep Tools

**Files:**
- Modify: `studio-plugin/src/modules/handlers/QueryHandlers.ts`
- Modify: `packages/core/src/tools/definitions.ts`

- [ ] **Step 1: Add schema fields**

In `packages/core/src/tools/definitions.ts`, add:

- `maxResults` to `search_files` and `search_objects`.
- `maxNodes` to `search_files` and `search_objects`.
- `maxScriptsScanned` to `grep_scripts`.

Use:

```ts
        maxScriptsScanned: {
          type: 'number',
          description: 'Maximum scripts to scan before returning a truncated response (default: 500)'
        }
```

- [ ] **Step 2: Apply budget to `searchFiles`**

Inside `searchFiles`, after `searchType`:

```ts
	const budget = Budget.createBudget(requestData, { maxNodes: 500, maxResults: 100, maxScriptsScanned: 500 });
```

At the start of `searchRecursive(instance)`:

```ts
		if (budget.truncated) return;
		if (!Budget.tryVisit(budget, "Use grep_scripts with a path filter for content search, or use a more specific name/type query.")) return;
```

Before reading script source for content search:

```ts
			if (!Budget.tryScanScript(budget, "Use grep_scripts with a path filter or a more specific pattern.")) return;
```

Before `results.push(entry)`:

```ts
			if (!Budget.tryReturn(budget, "Use a more specific search query or class/type filter.")) return;
```

Change return:

```ts
	return { results, query, searchType, count: results.size(), ...Budget.toResponseFields(budget) };
```

- [ ] **Step 3: Apply budget to `searchObjects`**

Inside `searchObjects`, after `propertyName`:

```ts
	const budget = Budget.createBudget(requestData, { maxNodes: 500, maxResults: 100 });
```

At the start of `searchRecursive(instance)`:

```ts
		if (budget.truncated) return;
		if (!Budget.tryVisit(budget, "Use a more specific query or search by a narrower class/property.") ) return;
```

Before `results.push(...)`:

```ts
			if (!Budget.tryReturn(budget, "Use a more specific query or propertyName filter.")) return;
```

Change return:

```ts
	return { results, query, searchType, count: results.size(), ...Budget.toResponseFields(budget) };
```

- [ ] **Step 4: Apply budget to `grepScripts`**

Inside `grepScripts`, after `classFilter`:

```ts
	const budget = Budget.createBudget(requestData, {
		maxNodes: 1000,
		maxResults,
		maxScriptsScanned: 500,
	});
```

At the start of `searchInstance(instance)`:

```ts
		if (hitLimit || budget.truncated) return;
		if (!Budget.tryVisit(budget, "Use grep_scripts with a narrower path or classFilter.")) return;
```

Before `scriptsSearched++`:

```ts
			if (!Budget.tryScanScript(budget, "Use grep_scripts with a narrower path or classFilter.")) {
				hitLimit = true;
				return;
			}
```

Before adding a script result:

```ts
				if (!Budget.tryReturn(budget, "Use a more specific pattern or lower contextLines.")) {
					hitLimit = true;
					return;
				}
```

Change return to include budget fields:

```ts
	return {
		results,
		pattern,
		totalMatches: hitLimit ? `>${maxResults}` : totalMatches,
		scriptsSearched,
		scriptsMatched: results.size(),
		options: { caseSensitive, contextLines, usePattern, filesOnly, maxResults, maxResultsPerScript },
		...Budget.toResponseFields(budget),
		truncated: hitLimit || budget.truncated,
	};
```

- [ ] **Step 5: Verify plugin build and schema**

Run:

```bash
npm run build -w studio-plugin
npm test -w packages/core -- tool-schema
```

Expected: both PASS.

- [ ] **Step 6: Commit**

```bash
git add studio-plugin/src/modules/handlers/QueryHandlers.ts packages/core/src/tools/definitions.ts
git commit -m "feat(plugin): budget search and grep tools"
```

---

### Task 9: Limit Source Embedded in Generic Property Responses

**Files:**
- Modify: `studio-plugin/src/modules/handlers/QueryHandlers.ts`
- Modify: `packages/core/src/tools/definitions.ts`

- [ ] **Step 1: Add schema field**

In `get_instance_properties` schema in `packages/core/src/tools/definitions.ts`, add:

```ts
        maxSourceBytes: {
          type: 'number',
          description: 'Maximum source bytes to embed when excludeSource is false (default: 50000). Use get_script_source with startLine/endLine for larger scripts.'
        }
```

- [ ] **Step 2: Update `getInstanceProperties` source handling**

In `studio-plugin/src/modules/handlers/QueryHandlers.ts`, inside `getInstanceProperties`, after resolving `instance` and before `const properties`, add:

```ts
	const budget = Budget.createBudget(requestData, { maxSourceBytes: 50000 });
```

Replace:

```ts
				properties.Source = readScriptSource(instance);
```

with:

```ts
				const src = readScriptSource(instance);
				if (src.size() > budget.maxSourceBytes) {
					properties.SourceLength = src.size();
					properties.SourceTruncated = true;
					properties.SourceNote = `Source omitted because it exceeds ${budget.maxSourceBytes} bytes. Use get_script_source with startLine/endLine to read it in chunks.`;
					Budget.markTruncated(budget, "max_source_bytes", "Call get_script_source with startLine/endLine for this script.");
				} else {
					properties.Source = src;
				}
```

At the successful return path, change:

```ts
		return { instancePath, className: instance.ClassName, properties };
```

to:

```ts
		return { instancePath, className: instance.ClassName, properties, ...Budget.toResponseFields(budget) };
```

- [ ] **Step 3: Verify plugin build and schema**

Run:

```bash
npm run build -w studio-plugin
npm test -w packages/core -- tool-schema
```

Expected: both PASS.

- [ ] **Step 4: Commit**

```bash
git add studio-plugin/src/modules/handlers/QueryHandlers.ts packages/core/src/tools/definitions.ts
git commit -m "feat(plugin): cap source in property responses"
```

---

### Task 10: Update README for HTTP and LAN Usage

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update setup docs**

In `README.md`, after the existing Codex/Gemini setup commands, add:

```md
### HTTP mode for Codex app, Claude HTTP, and LAN clients

For clients that connect over streamable HTTP instead of spawning the MCP server, run the server first:

```bash
npx -y robloxstudio-mcp@latest --http --host 127.0.0.1 --port 58741
```

Then configure the client with:

```text
http://localhost:58741/mcp
```

For another machine on the same LAN, run on the Roblox Studio machine:

```bash
npx -y robloxstudio-mcp@latest --http --host 0.0.0.0 --port 58741
```

Then configure the other machine with:

```text
http://<studio-machine-lan-ip>:58741/mcp
```

Only use `--host 0.0.0.0` on a trusted network. If your firewall allows inbound traffic, LAN clients can call write-capable Studio tools.
```

- [ ] **Step 2: Add performance note**

In the "If tool calls fail" paragraph, add:

```md
Large places may return `truncated: true` with a `nextHint`. This is intentional: narrow the `path`, lower `maxDepth`, or use `get_script_source` with `startLine`/`endLine` to read large scripts in chunks.
```

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: document http mode and response budgets"
```

---

### Task 11: Final Verification

**Files:**
- Verify all changed files

- [ ] **Step 1: Run core tests**

Run:

```bash
npm test -w packages/core
```

Expected: all test suites PASS.

- [ ] **Step 2: Run core typecheck**

Run:

```bash
npm run typecheck
```

Expected: PASS.

- [ ] **Step 3: Run package builds**

Run:

```bash
npm run build
npm run build:plugin
```

Expected: both PASS.

- [ ] **Step 4: Smoke test local HTTP mode**

Run in one terminal:

```bash
node packages/robloxstudio-mcp/dist/index.js --http --host 127.0.0.1 --port 58741 --no-legacy-port
```

Expected stderr includes:

```text
HTTP server listening on 127.0.0.1:58741
Streamable HTTP MCP endpoint: http://localhost:58741/mcp
MCP server marked as active
```

Run in another terminal:

```bash
node -e "import { Client } from '@modelcontextprotocol/sdk/client/index.js'; import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'; const client=new Client({name:'http-smoke',version:'1.0.0'}); const transport=new StreamableHTTPClientTransport(new URL('http://localhost:58741/mcp')); await client.connect(transport); const r=await client.listTools(); console.log(r.tools.length); await client.close();"
```

Expected: prints a positive tool count such as `64`.

- [ ] **Step 5: Smoke test stdio still works**

Run:

```bash
node -e "import { Client } from '@modelcontextprotocol/sdk/client/index.js'; import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'; const client=new Client({name:'stdio-smoke',version:'1.0.0'}); const transport=new StdioClientTransport({command:'node',args:['packages/robloxstudio-mcp/dist/index.js'],stderr:'pipe'}); await client.connect(transport); const r=await client.listTools(); console.log(r.tools.length); await client.close();"
```

Expected: prints a positive tool count such as `64`.

- [ ] **Step 6: Commit final verification notes if docs changed**

If verification required README or plan corrections:

```bash
git add README.md docs/superpowers/plans/2026-05-13-http-queue-performance-hardening.md
git commit -m "docs: refine hardening verification notes"
```

If no files changed, do not create an empty commit.
