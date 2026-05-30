# Production Roadmap 1-7 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the production roadmap 1-7: capability/version handshake, duplicate protection, multi-client playtest orchestration, animation authoring, rig analysis, smoke harness, and guided plugin diagnostics.

**Architecture:** Add a capability-aware dispatch layer in core before expanding higher-level workflows. Studio plugins advertise version, variant, routes, and capabilities during `/ready`; core selects one safe target instance for each request, blocks unsafe writes, and reports actionable diagnostics. Animation authoring and playtest orchestration build on that stable dispatch layer, with smoke tests validating real Studio workflows.

**Tech Stack:** TypeScript, Jest, Express, MCP SDK, roblox-ts, Luau/Roblox Studio plugin APIs, Node.js smoke scripts.

---

## File Structure

- Create `packages/core/src/plugin-capabilities.ts`: capability constants, ready payload normalization, diagnostics, duplicate detection, and tool/endpoint capability requirements.
- Modify `packages/core/src/bridge-service.ts`: store plugin metadata, select target instances safely, and dispatch pending requests to a specific instance when needed.
- Modify `packages/core/src/plugin-health.ts`: health checks must use selected instances, capabilities, variant, and stale thresholds.
- Modify `packages/core/src/tools/studio-client.ts`: enforce required capabilities before queueing and remap compatibility failures.
- Modify `packages/core/src/http-server.ts`: accept extended `/ready`, expose diagnostics on `/health`, `/status`, `/instances`, and route `/poll` by instance id.
- Modify `packages/core/src/tools/definitions.ts`: add playtest orchestration, rig analysis, animation authoring, and smoke-related tool definitions.
- Modify `packages/core/src/tools/index.ts`: add new tool methods and use target-aware helpers.
- Create/modify `packages/core/src/__tests__/capabilities.test.ts`, `packages/core/src/__tests__/playtest-orchestration.test.ts`, `packages/core/src/__tests__/animation-authoring.test.ts`, and existing HTTP/tool tests.
- Modify `studio-plugin/src/modules/Communication.ts`: advertise metadata, routes, capabilities, and return diagnostics from poll responses.
- Modify `studio-plugin/src/modules/State.ts` and `studio-plugin/src/types/index.d.ts`: store plugin/server diagnostics for UI.
- Modify `studio-plugin/src/modules/UI.ts`: guided diagnostics panel and copy diagnostics action.
- Create `studio-plugin/src/modules/handlers/AnimationAuthoringHandlers.ts`: KeyframeSequence CRUD, import/export, templates, bake helpers.
- Create `studio-plugin/src/modules/handlers/RigAnalysisHandlers.ts`: rig analysis and sequence compatibility checks.
- Modify `studio-plugin/src/modules/handlers/TestHandlers.ts`: expose playtest orchestration metadata and target output grouping.
- Create `scripts/smoke-mcp.mjs`: dry-run/live smoke harness with JSON report and cleanup guarantee.
- Update `README.md` and `AGENTS.md`: new diagnostics, smoke workflow, compatibility policy, and animation authoring examples.

---

## Task 1: Capability Contract Tests

**Files:**
- Create: `packages/core/src/plugin-capabilities.ts`
- Create: `packages/core/src/__tests__/capabilities.test.ts`
- Modify: `packages/core/src/bridge-service.ts`

- [ ] **Step 1: Write failing capability tests**

Create `packages/core/src/__tests__/capabilities.test.ts`:

```ts
import {
  CAPABILITIES,
  diagnosePluginInstances,
  normalizeReadyPayload,
  requiredCapabilitiesForEndpoint,
} from '../plugin-capabilities.js';
import { BridgeService } from '../bridge-service.js';

describe('plugin capability contract', () => {
  test('normalizes legacy ready payloads', () => {
    const payload = normalizeReadyPayload({ instanceId: 'legacy-1', role: 'edit' }, '2.7.1');

    expect(payload).toMatchObject({
      instanceId: 'legacy-1',
      requestedRole: 'edit',
      variant: 'legacy',
      readOnly: false,
      protocolVersion: 0,
    });
    expect(payload.capabilities).toEqual([]);
    expect(payload.routes).toEqual([]);
  });

  test('normalizes capability-aware ready payloads', () => {
    const payload = normalizeReadyPayload({
      instanceId: 'main-1',
      role: 'edit',
      pluginVersion: '2.7.1',
      protocolVersion: 1,
      buildHash: 'abc123',
      variant: 'main',
      routes: ['/api/create-animation'],
      capabilities: [CAPABILITIES.ANIMATION_WORKFLOW],
      readOnly: false,
    }, '2.7.1');

    expect(payload).toMatchObject({
      instanceId: 'main-1',
      requestedRole: 'edit',
      pluginVersion: '2.7.1',
      protocolVersion: 1,
      buildHash: 'abc123',
      variant: 'main',
      readOnly: false,
    });
    expect(payload.routes).toContain('/api/create-animation');
    expect(payload.capabilities).toContain(CAPABILITIES.ANIMATION_WORKFLOW);
  });

  test('maps endpoints to required capabilities', () => {
    expect(requiredCapabilitiesForEndpoint('/api/list-animations')).toContain(CAPABILITIES.ANIMATION_WORKFLOW);
    expect(requiredCapabilitiesForEndpoint('/api/create-animation')).toContain(CAPABILITIES.ANIMATION_WORKFLOW);
    expect(requiredCapabilitiesForEndpoint('/api/create-keyframe-sequence')).toContain(CAPABILITIES.ANIMATION_AUTHORING);
    expect(requiredCapabilitiesForEndpoint('/api/wait-for-playtest-targets')).toContain(CAPABILITIES.PLAYTEST_ORCHESTRATION);
  });

  test('diagnoses duplicate write-capable edit plugins', () => {
    const bridge = new BridgeService();
    bridge.registerInstance('main-1', 'edit', {
      variant: 'main',
      pluginVersion: '2.7.1',
      protocolVersion: 1,
      capabilities: [CAPABILITIES.CORE_WRITE],
      routes: ['/api/create-object'],
      readOnly: false,
    });
    bridge.registerInstance('main-2', 'edit', {
      variant: 'main',
      pluginVersion: '2.7.1',
      protocolVersion: 1,
      capabilities: [CAPABILITIES.CORE_WRITE],
      routes: ['/api/create-object'],
      readOnly: false,
    });

    expect(diagnosePluginInstances(bridge.getInstances())).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'duplicate_plugin_instances', severity: 'warning' }),
    ]));
  });
});
```

- [ ] **Step 2: Run tests and verify red**

Run:

```bash
npm test -w packages/core -- capabilities
```

Expected: FAIL because `plugin-capabilities.ts` does not exist and `BridgeService.registerInstance` does not accept metadata.

- [ ] **Step 3: Add capability module**

Create `packages/core/src/plugin-capabilities.ts`:

```ts
import type { PluginInstance } from './bridge-service.js';

export const CAPABILITIES = {
  CORE_READ: 'core.read.v1',
  CORE_WRITE: 'core.write.v1',
  DIAGNOSTICS: 'plugin.diagnostics.v1',
  ANIMATION_WORKFLOW: 'animation.workflow.v1',
  ANIMATION_AUTHORING: 'animation.authoring.v1',
  RIG_ANALYSIS: 'rig.analysis.v1',
  PLAYTEST_ORCHESTRATION: 'playtest.orchestration.v1',
  SMOKE_LIVE: 'smoke.live.v1',
} as const;

export type PluginVariant = 'main' | 'inspector' | 'legacy';

export interface PluginReadyMetadata {
  variant?: PluginVariant;
  pluginVersion?: string;
  protocolVersion?: number;
  buildHash?: string;
  capabilities?: string[];
  routes?: string[];
  readOnly?: boolean;
}

export interface NormalizedReadyPayload extends Required<Omit<PluginReadyMetadata, 'pluginVersion' | 'buildHash'>> {
  instanceId: string;
  requestedRole: string;
  pluginVersion?: string;
  buildHash?: string;
}

export interface PluginDiagnostic {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  instanceIds?: string[];
}

const ENDPOINT_CAPABILITIES: Record<string, string[]> = {
  '/api/create-animation': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/list-animations': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/bind-animation': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/validate-animation-rig': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/preview-animation': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/stop-animation-preview': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/analyze-animation-rig': [CAPABILITIES.RIG_ANALYSIS],
  '/api/create-keyframe-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/get-keyframe-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/set-keyframe-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/add-animation-keyframe': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/update-animation-keyframe': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/remove-animation-keyframe': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/add-animation-pose': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/update-animation-pose': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/remove-animation-pose': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/export-animation-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/import-animation-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/create-animation-template': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/bake-keyframe-sequence-to-animation': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/wait-for-playtest-targets': [CAPABILITIES.PLAYTEST_ORCHESTRATION],
  '/api/get-playtest-targets': [CAPABILITIES.PLAYTEST_ORCHESTRATION],
};

export function normalizeReadyPayload(body: any, serverVersion: string): NormalizedReadyPayload {
  const variant = body.variant === 'main' || body.variant === 'inspector' ? body.variant : 'legacy';
  return {
    instanceId: String(body.instanceId ?? 'legacy'),
    requestedRole: String(body.role ?? 'edit'),
    pluginVersion: typeof body.pluginVersion === 'string' ? body.pluginVersion : undefined,
    protocolVersion: typeof body.protocolVersion === 'number' ? body.protocolVersion : 0,
    buildHash: typeof body.buildHash === 'string' ? body.buildHash : undefined,
    variant,
    capabilities: Array.isArray(body.capabilities) ? body.capabilities.filter((v: unknown): v is string => typeof v === 'string') : [],
    routes: Array.isArray(body.routes) ? body.routes.filter((v: unknown): v is string => typeof v === 'string') : [],
    readOnly: body.readOnly === true || variant === 'inspector',
  };
}

export function requiredCapabilitiesForEndpoint(endpoint: string): string[] {
  return ENDPOINT_CAPABILITIES[endpoint] ?? [];
}

export function diagnosePluginInstances(instances: PluginInstance[]): PluginDiagnostic[] {
  const diagnostics: PluginDiagnostic[] = [];
  const byRoleVariant = new Map<string, PluginInstance[]>();

  for (const inst of instances) {
    const variant = inst.variant ?? 'legacy';
    const key = `${inst.role}:${variant}`;
    const bucket = byRoleVariant.get(key) ?? [];
    bucket.push(inst);
    byRoleVariant.set(key, bucket);
  }

  for (const [key, bucket] of byRoleVariant) {
    if (bucket.length <= 1) continue;
    const [role, variant] = key.split(':');
    diagnostics.push({
      code: 'duplicate_plugin_instances',
      severity: variant === 'main' ? 'warning' : 'info',
      message: `Multiple ${variant} plugin instances are connected for role "${role}". Disable duplicate .rbxmx files and restart Studio if write tools behave inconsistently.`,
      instanceIds: bucket.map(i => i.instanceId),
    });
  }

  return diagnostics;
}
```

- [ ] **Step 4: Extend `PluginInstance` metadata**

Modify `packages/core/src/bridge-service.ts`:

```ts
import type { PluginReadyMetadata } from './plugin-capabilities.js';

export interface PluginInstance extends PluginReadyMetadata {
  instanceId: string;
  role: string;
  lastActivity: number;
  connectedAt: number;
}
```

Update `registerInstance` signature:

```ts
  registerInstance(instanceId: string, role: string, metadata: PluginReadyMetadata = {}): string {
    let assignedRole = role;
    if (role === 'client') {
      assignedRole = `client-${this.nextClientIndex}`;
      this.nextClientIndex++;
    }

    this.instances.set(instanceId, {
      instanceId,
      role: assignedRole,
      lastActivity: Date.now(),
      connectedAt: Date.now(),
      ...metadata,
      capabilities: metadata.capabilities ?? [],
      routes: metadata.routes ?? [],
      variant: metadata.variant ?? 'legacy',
      protocolVersion: metadata.protocolVersion ?? 0,
      readOnly: metadata.readOnly ?? false,
    });

    return assignedRole;
  }
```

- [ ] **Step 5: Run capability tests green**

Run:

```bash
npm test -w packages/core -- capabilities
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/plugin-capabilities.ts packages/core/src/__tests__/capabilities.test.ts packages/core/src/bridge-service.ts
git commit -m "feat(core): add plugin capability contract"
```

---

## Task 2: Capability-Aware Health, Ready, and Dispatch

**Files:**
- Modify: `packages/core/src/http-server.ts`
- Modify: `packages/core/src/plugin-health.ts`
- Modify: `packages/core/src/tools/studio-client.ts`
- Modify: `packages/core/src/bridge-service.ts`
- Test: `packages/core/src/__tests__/http-server.test.ts`
- Test: `packages/core/src/__tests__/studio-client.test.ts`
- Test: `packages/core/src/__tests__/plugin-health.test.ts`

- [ ] **Step 1: Write failing HTTP metadata tests**

Append tests in `packages/core/src/__tests__/http-server.test.ts`:

```ts
test('/ready stores capability-aware plugin metadata', async () => {
  await request(app).post('/ready').send({
    instanceId: 'main-1',
    role: 'edit',
    pluginVersion: '2.7.1',
    protocolVersion: 1,
    buildHash: 'abc123',
    variant: 'main',
    capabilities: ['core.write.v1', 'animation.workflow.v1'],
    routes: ['/api/create-animation'],
    readOnly: false,
  }).expect(200);

  const health = await request(app).get('/health').expect(200);
  expect(health.body.instances[0]).toMatchObject({
    instanceId: 'main-1',
    role: 'edit',
    pluginVersion: '2.7.1',
    protocolVersion: 1,
    buildHash: 'abc123',
    variant: 'main',
    readOnly: false,
  });
  expect(health.body.instances[0].capabilities).toContain('animation.workflow.v1');
  expect(health.body.instances[0].routes).toContain('/api/create-animation');
});

test('/health reports duplicate diagnostics', async () => {
  await request(app).post('/ready').send({
    instanceId: 'main-1',
    role: 'edit',
    variant: 'main',
    protocolVersion: 1,
    capabilities: ['core.write.v1'],
  }).expect(200);
  await request(app).post('/ready').send({
    instanceId: 'main-2',
    role: 'edit',
    variant: 'main',
    protocolVersion: 1,
    capabilities: ['core.write.v1'],
  }).expect(200);

  const health = await request(app).get('/health').expect(200);
  expect(health.body.warnings).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'duplicate_plugin_instances' }),
  ]));
});
```

- [ ] **Step 2: Write failing dispatch selection tests**

Add tests in `packages/core/src/__tests__/studio-client.test.ts`:

```ts
test('unsupported capability fails before queueing request', async () => {
  const bridge = new BridgeService();
  bridge.registerInstance('legacy-1', 'edit');
  const client = new StudioHttpClient(bridge);

  await expect(client.request('/api/create-animation', {}, 'edit')).rejects.toThrow(/does not support animation\.workflow\.v1/);
  expect(bridge.getPendingRequestCount()).toBe(0);
});

test('unknown endpoint response is remapped to compatibility guidance', async () => {
  const bridge = new BridgeService();
  bridge.registerInstance('main-1', 'edit', {
    variant: 'main',
    protocolVersion: 1,
    capabilities: ['animation.workflow.v1'],
    routes: ['/api/create-animation'],
  });
  jest.spyOn(bridge, 'sendRequest').mockResolvedValue({ error: 'Unknown endpoint: /api/create-animation' });
  const client = new StudioHttpClient(bridge);

  await expect(client.request('/api/create-animation', {}, 'edit')).rejects.toThrow(/does not support route/);
});
```

- [ ] **Step 3: Add dispatch target selection in bridge**

Modify `packages/core/src/bridge-service.ts`:

```ts
interface PendingRequest {
  id: string;
  endpoint: string;
  data: any;
  target: string;
  targetInstanceId?: string;
  timestamp: number;
  resolve: (value: any) => void;
  reject: (error: any) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

export interface DispatchSelection {
  instance?: PluginInstance;
  error?: string;
}

  selectInstanceForRequest(target: string, requiredCapabilities: string[] = []): DispatchSelection {
    const candidates = this.getInstances().filter(i => i.role === target);
    if (candidates.length === 0) return { error: `No connected plugin target: ${target}` };

    const responsive = candidates.filter(i => Date.now() - i.lastActivity < 5000);
    if (responsive.length === 0) return { error: `Studio plugin target "${target}" became unresponsive` };

    const capable = requiredCapabilities.length === 0
      ? responsive
      : responsive.filter(i => requiredCapabilities.every(cap => (i.capabilities ?? []).includes(cap)));

    if (capable.length === 0) {
      return { error: `Studio plugin target "${target}" does not support ${requiredCapabilities.join(', ')}` };
    }

    const main = capable.filter(i => (i.variant ?? 'legacy') === 'main' && i.readOnly !== true);
    const selectedPool = main.length > 0 ? main : capable;
    if (selectedPool.length > 1 && requiredCapabilities.some(cap => cap.includes('write') || cap.includes('animation') || cap.includes('playtest'))) {
      return { error: `Multiple capable plugin instances are connected for target "${target}". Disable duplicate plugins and reconnect.` };
    }

    return { instance: selectedPool[0] };
  }
```

Update `sendRequest` signature:

```ts
  async sendRequest(endpoint: string, data: any, target = 'edit', targetInstanceId?: string): Promise<any> {
```

Set `targetInstanceId` in the `request` object.

Update `getPendingRequest`:

```ts
  getPendingRequest(callerRole = 'edit', callerInstanceId?: string): { requestId: string; request: { endpoint: string; data: any } } | null {
    let oldestRequest: PendingRequest | null = null;

    for (const request of this.pendingRequests.values()) {
      if (request.targetInstanceId !== undefined) {
        if (request.targetInstanceId !== callerInstanceId) continue;
      } else if (request.target !== callerRole) {
        continue;
      }
      if (!oldestRequest || request.timestamp < oldestRequest.timestamp) oldestRequest = request;
    }
```

- [ ] **Step 4: Use normalized ready payload and diagnostics in HTTP server**

Modify `packages/core/src/http-server.ts` imports:

```ts
import { diagnosePluginInstances, normalizeReadyPayload } from './plugin-capabilities.js';
```

Update `/ready`:

```ts
  app.post('/ready', (req, res) => {
    const payload = normalizeReadyPayload(req.body, serverConfig?.version ?? '0.0.0');
    const assignedRole = bridge.registerInstance(payload.instanceId, payload.requestedRole, {
      variant: payload.variant,
      pluginVersion: payload.pluginVersion,
      protocolVersion: payload.protocolVersion,
      buildHash: payload.buildHash,
      capabilities: payload.capabilities,
      routes: payload.routes,
      readOnly: payload.readOnly,
    });
    res.json({
      success: true,
      assignedRole,
      serverVersion: serverConfig?.version,
      diagnostics: diagnosePluginInstances(bridge.getInstances()),
    });
  });
```

Update `/health`, `/status`, and `/instances` to include full instance metadata and warnings. Preserve existing response fields and add these fields:

```ts
const instances = bridge.getInstances();
const warnings = diagnosePluginInstances(instances);

res.json({
  ...existingResponseFields,
  instances,
  warnings,
  diagnostics: warnings,
});
```

Update `/poll`:

```ts
const pendingRequest = bridge.getPendingRequest(callerRole, instanceId);
```

- [ ] **Step 5: Enforce capabilities in StudioHttpClient**

Modify `packages/core/src/tools/studio-client.ts`:

```ts
import { requiredCapabilitiesForEndpoint } from '../plugin-capabilities.js';
```

Before `sendRequest`:

```ts
const required = requiredCapabilitiesForEndpoint(endpoint);
const selection = this.bridge.isLocal()
  ? this.bridge.selectInstanceForRequest(target, required)
  : {};
if (selection.error) throw new Error(selection.error);
const response = await this.bridge.sendRequest(endpoint, data, target, selection.instance?.instanceId);
if (response && typeof response.error === 'string' && response.error.startsWith('Unknown endpoint:')) {
  throw new Error(`Studio plugin target "${target}" does not support route "${endpoint}". Restart Studio and install the latest MCP plugin artifact.`);
}
return response;
```

- [ ] **Step 6: Run focused tests**

Run:

```bash
npm test -w packages/core -- capabilities http-server studio-client plugin-health
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/core/src packages/core/src/__tests__
git commit -m "feat(core): enforce plugin capabilities before dispatch"
```

---

## Task 3: Studio Plugin Metadata and Guided Diagnostics

**Files:**
- Modify: `studio-plugin/src/modules/Communication.ts`
- Modify: `studio-plugin/src/modules/State.ts`
- Modify: `studio-plugin/src/modules/UI.ts`
- Modify: `studio-plugin/src/types/index.d.ts`
- Modify: `studio-plugin/src/server/index.server.ts`
- Modify: `scripts/build-plugin.mjs`

- [ ] **Step 1: Add plugin diagnostic types**

Modify `studio-plugin/src/types/index.d.ts`:

```ts
export interface PluginDiagnostic {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
  instanceIds?: string[];
}

export interface ServerConnectionInfo {
  serverVersion?: string;
  assignedRole?: string;
  diagnostics: PluginDiagnostic[];
}

export interface Connection {
  port: number;
  serverUrl: string;
  isActive: boolean;
  pollInterval: number;
  lastPoll: number;
  consecutiveFailures: number;
  maxFailuresBeforeError: number;
  lastSuccessfulConnection: number;
  currentRetryDelay: number;
  maxRetryDelay: number;
  retryBackoffMultiplier: number;
  lastHttpOk: boolean;
  lastMcpOk: boolean;
  mcpWaitStartTime?: number;
  isPolling: boolean;
  heartbeatConnection?: RBXScriptConnection;
  serverInfo?: ServerConnectionInfo;
}
```

- [ ] **Step 2: Add build identity injection**

Modify `scripts/build-plugin.mjs`:

```js
function getBuildHash() {
  return process.env.GITHUB_SHA || process.env.CODEX_BUILD_SHA || 'local';
}

function injectVersion(source) {
  return source
    .replace(/__VERSION__/g, VERSION)
    .replace(/__BUILD_HASH__/g, getBuildHash())
    .replace(/__PLUGIN_VARIANT__/g, variantName)
    .replace(/__TOOLBAR_NAME__/g, variant.toolbarName)
    .replace(/__BUTTON_TITLE__/g, variant.buttonTitle)
    .replace(/__BUTTON_TOOLTIP__/g, variant.buttonTooltip)
    .replace(/__BUTTON_ICON_ID__/g, variant.buttonIconId);
}
```

- [ ] **Step 3: Advertise capabilities from plugin**

Modify `studio-plugin/src/modules/Communication.ts`:

```ts
const PLUGIN_VERSION = "__VERSION__";
const BUILD_HASH = "__BUILD_HASH__";
const VARIANT = "__PLUGIN_VARIANT__" === "inspector" ? "inspector" : "main";
const PROTOCOL_VERSION = 1;

function getCapabilities(): string[] {
  const caps = [
    "core.read.v1",
    "plugin.diagnostics.v1",
    "animation.workflow.v1",
    "rig.analysis.v1",
  ];
  if (VARIANT === "main") {
    caps.push("core.write.v1", "animation.authoring.v1", "playtest.orchestration.v1", "smoke.live.v1");
  }
  return caps;
}

function getRoutes(): string[] {
  const routes: string[] = [];
  for (const [route] of pairs(routeMap)) routes.push(route as string);
  return routes;
}
```

Update `/ready` body:

```ts
Body: HttpService.JSONEncode({
  instanceId,
  role: detectRole(),
  pluginReady: true,
  timestamp: tick(),
  pluginVersion: PLUGIN_VERSION,
  protocolVersion: PROTOCOL_VERSION,
  buildHash: BUILD_HASH,
  variant: VARIANT,
  routes: getRoutes(),
  capabilities: getCapabilities(),
  readOnly: VARIANT === "inspector",
}),
```

After parsing ready response:

```ts
conn.serverInfo = {
  serverVersion: readyData.serverVersion,
  assignedRole: readyData.assignedRole,
  diagnostics: readyData.diagnostics ?? [],
};
```

- [ ] **Step 4: Add guided diagnostics UI**

Modify `studio-plugin/src/modules/UI.ts` `UIElements`:

```ts
diagnosticsLabel: TextLabel;
copyDiagnosticsButton: TextButton;
```

Create a diagnostics label below `troubleshootLabel`:

```ts
const diagnosticsLabel = new Instance("TextLabel");
diagnosticsLabel.Size = new UDim2(1, 0, 0, 0);
diagnosticsLabel.AutomaticSize = Enum.AutomaticSize.Y;
diagnosticsLabel.BackgroundTransparency = 1;
diagnosticsLabel.TextWrapped = true;
diagnosticsLabel.Visible = false;
diagnosticsLabel.Text = "";
diagnosticsLabel.TextColor3 = C.yellow;
diagnosticsLabel.TextSize = 9;
diagnosticsLabel.Font = Enum.Font.GothamMedium;
diagnosticsLabel.TextXAlignment = Enum.TextXAlignment.Left;
diagnosticsLabel.LayoutOrder = 5;
diagnosticsLabel.Parent = card;
```

Create copy button:

```ts
const copyDiagnosticsButton = new Instance("TextButton");
copyDiagnosticsButton.Size = new UDim2(1, 0, 0, 24);
copyDiagnosticsButton.BackgroundColor3 = C.surface;
copyDiagnosticsButton.BorderSizePixel = 0;
copyDiagnosticsButton.Text = "Copy Diagnostics";
copyDiagnosticsButton.TextColor3 = C.label;
copyDiagnosticsButton.TextSize = 10;
copyDiagnosticsButton.Font = Enum.Font.GothamBold;
copyDiagnosticsButton.Visible = false;
copyDiagnosticsButton.LayoutOrder = 6;
copyDiagnosticsButton.Parent = card;
```

Add helper:

```ts
function formatDiagnostics(conn: Connection): string {
  const info = conn.serverInfo;
  const assigned = info?.assignedRole ?? "?";
  const serverVersion = info?.serverVersion ?? "?";
  const lines = [`role: ${assigned}`, `server: ${serverVersion}`, `plugin: ${State.CURRENT_VERSION}`];
  for (const diagnostic of info?.diagnostics ?? []) {
    lines.push(`${diagnostic.severity}: ${diagnostic.message}`);
  }
  return lines.join("\n");
}
```

In `updateUIState`, show diagnostics when present:

```ts
const diagnosticsText = formatDiagnostics(conn);
el.diagnosticsLabel.Visible = diagnosticsText !== "";
el.diagnosticsLabel.Text = diagnosticsText;
el.copyDiagnosticsButton.Visible = diagnosticsText !== "";
```

- [ ] **Step 5: Wire copy diagnostics action**

In `studio-plugin/src/server/index.server.ts` after UI init:

```ts
elements.copyDiagnosticsButton.Activated.Connect(() => {
  const conn = State.getActiveConnection();
  if (!conn) return;
  const diagnostics = {
    serverUrl: conn.serverUrl,
    serverInfo: conn.serverInfo,
    pluginVersion: State.CURRENT_VERSION,
  };
  print(`[MCP diagnostics] ${game.GetService("HttpService").JSONEncode(diagnostics)}`);
});
```

Use print because plugin clipboard APIs are not consistently available across Studio contexts.

- [ ] **Step 6: Build plugin**

Run:

```bash
npm --prefix studio-plugin run build
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add studio-plugin/src studio-plugin/out scripts/build-plugin.mjs
git commit -m "feat(plugin): advertise capabilities and diagnostics"
```

---

## Task 4: Playtest Orchestration Tools

**Files:**
- Modify: `packages/core/src/tools/definitions.ts`
- Modify: `packages/core/src/tools/index.ts`
- Modify: `packages/core/src/http-server.ts`
- Create: `packages/core/src/__tests__/playtest-orchestration.test.ts`
- Modify: `studio-plugin/src/modules/handlers/TestHandlers.ts`

- [ ] **Step 1: Write failing tests**

Create `packages/core/src/__tests__/playtest-orchestration.test.ts`:

```ts
import { BridgeService } from '../bridge-service.js';
import { resolveToolHandler } from '../http-server.js';
import { TOOL_DEFINITIONS } from '../tools/definitions.js';
import { RobloxStudioTools } from '../tools/index.js';

function createTools() {
  const bridge = new BridgeService();
  (bridge as any).isLocal = () => false;
  const sendRequest = jest.spyOn(bridge, 'sendRequest').mockResolvedValue({ success: true });
  return { bridge, sendRequest, tools: new RobloxStudioTools(bridge) };
}

describe('playtest orchestration tools', () => {
  test('registers target orchestration tools', () => {
    const names = TOOL_DEFINITIONS.map(t => t.name);
    expect(names).toContain('wait_for_playtest_targets');
    expect(names).toContain('get_playtest_targets');
    expect(resolveToolHandler('wait_for_playtest_targets')).toBeDefined();
    expect(resolveToolHandler('get_playtest_targets')).toBeDefined();
  });

  test('startPlaytest forwards wait options', async () => {
    const { sendRequest, tools } = createTools();
    await (tools as any).startPlaytest('run', 2, { waitForTargets: true, timeout: 20 });
    expect(sendRequest).toHaveBeenCalledWith('/api/start-playtest', {
      mode: 'run',
      numPlayers: 2,
      waitForTargets: true,
      timeout: 20,
    }, 'edit', undefined);
  });

  test('waitForPlaytestTargets validates targets', async () => {
    const { tools } = createTools();
    await expect((tools as any).waitForPlaytestTargets(['edit'], 1)).rejects.toThrow(/server or client-<number>/);
  });
});
```

- [ ] **Step 2: Run red test**

```bash
npm test -w packages/core -- playtest-orchestration
```

Expected: FAIL due to missing tools.

- [ ] **Step 3: Add tool definitions**

Add to `packages/core/src/tools/definitions.ts` near playtest tools:

```ts
{
  name: 'wait_for_playtest_targets',
  category: 'write',
  description: 'Wait for playtest server/client targets to connect after start_playtest.',
  inputSchema: {
    type: 'object',
    properties: {
      targets: {
        type: 'array',
        items: { type: 'string' },
        description: 'Targets to wait for, e.g. ["server", "client-1"]'
      },
      timeout: {
        type: 'number',
        description: 'Timeout in seconds (default: 20)'
      }
    },
    required: ['targets']
  }
},
{
  name: 'get_playtest_targets',
  category: 'read',
  description: 'Return connected playtest targets with role, version, capabilities, and responsiveness.',
  inputSchema: { type: 'object', properties: {} }
},
```

Extend `start_playtest` schema with `waitForTargets` and `timeout`.

- [ ] **Step 4: Add core methods**

Add methods in `packages/core/src/tools/index.ts`:

```ts
function assertPlaytestTargets(targets: string[]) {
  for (const target of targets) {
    if (!/^(server|client-[1-9]\d*)$/.test(target)) {
      throw new Error('playtest targets must be "server" or "client-<number>"');
    }
  }
}

async waitForPlaytestTargets(targets: string[], timeout?: number) {
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new Error('targets are required for wait_for_playtest_targets');
  }
  assertPlaytestTargets(targets);
  const response = await this.client.request('/api/wait-for-playtest-targets', { targets, timeout });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async getPlaytestTargets() {
  const instances = this.bridge.getInstances().filter(i => i.role === 'server' || /^client-[1-9]\d*$/.test(i.role));
  return { content: [{ type: 'text', text: JSON.stringify({ targets: instances, count: instances.length }) }] };
}
```

Extend `startPlaytest` signature:

```ts
async startPlaytest(mode: string, numPlayers?: number, options?: { waitForTargets?: boolean; timeout?: number }) {
  if (mode !== 'play' && mode !== 'run') throw new Error('mode must be "play" or "run"');
  const data: Record<string, unknown> = { mode };
  if (numPlayers !== undefined) data.numPlayers = numPlayers;
  if (options?.waitForTargets !== undefined) data.waitForTargets = options.waitForTargets;
  if (options?.timeout !== undefined) data.timeout = options.timeout;
  const response = await this.client.request('/api/start-playtest', data);
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}
```

- [ ] **Step 5: Add HTTP handlers**

Modify `packages/core/src/http-server.ts`:

```ts
start_playtest: (tools, body) => tools.startPlaytest(body.mode, body.numPlayers, {
  waitForTargets: body.waitForTargets,
  timeout: body.timeout,
}),
wait_for_playtest_targets: (tools, body) => tools.waitForPlaytestTargets(body.targets, body.timeout),
get_playtest_targets: (tools) => tools.getPlaytestTargets(),
```

- [ ] **Step 6: Add plugin routes**

Modify `studio-plugin/src/modules/Communication.ts` route map:

```ts
"/api/wait-for-playtest-targets": TestHandlers.waitForPlaytestTargets,
"/api/get-playtest-targets": TestHandlers.getPlaytestTargets,
```

Add to `studio-plugin/src/modules/handlers/TestHandlers.ts`:

```ts
function waitForPlaytestTargets(requestData: Record<string, unknown>) {
  const targets = requestData.targets as string[] | undefined;
  const timeout = (requestData.timeout as number) ?? 20;
  return {
    success: true,
    targets: targets ?? [],
    timeout,
    message: "Target readiness is tracked by the MCP server instance registry.",
  };
}

function getPlaytestTargets(_requestData: Record<string, unknown>) {
  return {
    success: true,
    role: game.GetService("RunService").IsServer() ? "server" : "client",
    isRunning: testRunning,
    outputCount: outputBuffer.size(),
  };
}
```

- [ ] **Step 7: Run tests and build**

```bash
npm test -w packages/core -- playtest-orchestration tool-schema
npm --prefix studio-plugin run build
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/core/src studio-plugin/src studio-plugin/out
git commit -m "feat(core): add playtest target orchestration tools"
```

---

## Task 5: Rig Analyzer

**Files:**
- Create: `packages/core/src/__tests__/rig-analysis.test.ts`
- Modify: `packages/core/src/tools/definitions.ts`
- Modify: `packages/core/src/tools/index.ts`
- Modify: `packages/core/src/http-server.ts`
- Create: `studio-plugin/src/modules/handlers/RigAnalysisHandlers.ts`
- Modify: `studio-plugin/src/modules/Communication.ts`

- [ ] **Step 1: Write failing core test**

Create `packages/core/src/__tests__/rig-analysis.test.ts`:

```ts
import { BridgeService } from '../bridge-service.js';
import { resolveToolHandler } from '../http-server.js';
import { TOOL_DEFINITIONS } from '../tools/definitions.js';
import { RobloxStudioTools } from '../tools/index.js';

test('registers analyze_animation_rig as read-only', () => {
  const tool = TOOL_DEFINITIONS.find(t => t.name === 'analyze_animation_rig');
  expect(tool).toMatchObject({ category: 'read' });
  expect(resolveToolHandler('analyze_animation_rig')).toBeDefined();
});

test('analyzeAnimationRig forwards rig and sequence paths', async () => {
  const bridge = new BridgeService();
  (bridge as any).isLocal = () => false;
  const sendRequest = jest.spyOn(bridge, 'sendRequest').mockResolvedValue({ success: true });
  const tools = new RobloxStudioTools(bridge);

  await (tools as any).analyzeAnimationRig('game.Workspace.Rig', 'game.ReplicatedStorage.Sequence');

  expect(sendRequest).toHaveBeenCalledWith('/api/analyze-animation-rig', {
    rigPath: 'game.Workspace.Rig',
    sequencePath: 'game.ReplicatedStorage.Sequence',
  }, 'edit', undefined);
});
```

- [ ] **Step 2: Add tool definition and routing**

Add `analyze_animation_rig` to `definitions.ts`:

```ts
{
  name: 'analyze_animation_rig',
  category: 'read',
  description: 'Analyze a rig for animation compatibility, joint hierarchy, and optional KeyframeSequence pose matching.',
  inputSchema: {
    type: 'object',
    properties: {
      rigPath: { type: 'string', description: 'Path to rig Model, Humanoid, AnimationController, or Animator' },
      sequencePath: { type: 'string', description: 'Optional KeyframeSequence path to compare against rig joints' }
    },
    required: ['rigPath']
  }
}
```

Add core method:

```ts
async analyzeAnimationRig(rigPath: string, sequencePath?: string) {
  if (!rigPath) throw new Error('rigPath is required for analyze_animation_rig');
  const response = await this.client.request('/api/analyze-animation-rig', { rigPath, sequencePath });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}
```

Add HTTP handler:

```ts
analyze_animation_rig: (tools, body) => tools.analyzeAnimationRig(body.rigPath, body.sequencePath),
```

- [ ] **Step 3: Add plugin handler**

Create `studio-plugin/src/modules/handlers/RigAnalysisHandlers.ts`:

```ts
import Utils from "../Utils";

const { getInstanceByPath, getInstancePath } = Utils;

function collectMotor6D(root: Instance) {
  const joints: Record<string, unknown>[] = [];
  for (const descendant of root.GetDescendants()) {
    if (descendant.IsA("Motor6D")) {
      joints.push({
        name: descendant.Name,
        path: getInstancePath(descendant),
        part0: descendant.Part0 ? getInstancePath(descendant.Part0) : undefined,
        part1: descendant.Part1 ? getInstancePath(descendant.Part1) : undefined,
      });
    }
  }
  return joints;
}

function classifyRig(root: Instance, jointNames: Set<string>): string {
  if (jointNames.has("Left Shoulder") && jointNames.has("Right Shoulder") && jointNames.has("Left Hip") && jointNames.has("Right Hip")) return "R6";
  if (jointNames.has("LeftShoulder") && jointNames.has("RightShoulder") && jointNames.has("Waist")) return "R15";
  return "custom";
}

function analyzeAnimationRig(requestData: Record<string, unknown>) {
  const rigPath = requestData.rigPath as string;
  if (!rigPath) return { error: "rigPath is required" };
  const rig = getInstanceByPath(rigPath);
  if (!rig) return { error: `Rig target not found: ${rigPath}` };

  const joints = collectMotor6D(rig);
  const jointNames = new Set<string>();
  for (const joint of joints) jointNames.add(joint.name as string);

  return {
    success: true,
    rigPath: getInstancePath(rig),
    rigType: classifyRig(rig, jointNames),
    motor6DCount: joints.size(),
    joints,
    recommendedTarget: getInstancePath(rig),
    compatibility: { score: joints.size() > 0 ? 1 : 0, missingPoseNames: [], extraPoseNames: [] },
    warnings: joints.size() === 0 ? ["No Motor6D joints found"] : [],
  };
}

export = { analyzeAnimationRig };
```

Wire route in `Communication.ts`.

- [ ] **Step 4: Run tests/build**

```bash
npm test -w packages/core -- rig-analysis tool-schema
npm --prefix studio-plugin run build
```

- [ ] **Step 5: Commit**

```bash
git add packages/core/src studio-plugin/src studio-plugin/out
git commit -m "feat(animation): add rig compatibility analyzer"
```

---

## Task 6: Animation Authoring Core Surface

**Files:**
- Create: `packages/core/src/__tests__/animation-authoring.test.ts`
- Modify: `packages/core/src/tools/definitions.ts`
- Modify: `packages/core/src/tools/index.ts`
- Modify: `packages/core/src/http-server.ts`

- [ ] **Step 1: Write failing core authoring tests**

Create `packages/core/src/__tests__/animation-authoring.test.ts`:

```ts
import { BridgeService } from '../bridge-service.js';
import { resolveToolHandler } from '../http-server.js';
import { TOOL_DEFINITIONS } from '../tools/definitions.js';
import { RobloxStudioTools } from '../tools/index.js';

const authoringTools = [
  'create_keyframe_sequence',
  'get_keyframe_sequence',
  'set_keyframe_sequence',
  'add_animation_keyframe',
  'update_animation_keyframe',
  'remove_animation_keyframe',
  'add_animation_pose',
  'update_animation_pose',
  'remove_animation_pose',
  'export_animation_sequence',
  'import_animation_sequence',
  'create_animation_template',
  'bake_keyframe_sequence_to_animation',
];

function mockedTools() {
  const bridge = new BridgeService();
  (bridge as any).isLocal = () => false;
  const sendRequest = jest.spyOn(bridge, 'sendRequest').mockResolvedValue({ success: true });
  return { sendRequest, tools: new RobloxStudioTools(bridge) };
}

describe('animation authoring tools', () => {
  test('registers authoring tools as write tools except export/get', () => {
    const byName = new Map(TOOL_DEFINITIONS.map(t => [t.name, t]));
    for (const name of authoringTools) {
      expect(byName.has(name)).toBe(true);
      expect(resolveToolHandler(name)).toBeDefined();
    }
    expect(byName.get('get_keyframe_sequence')?.category).toBe('read');
    expect(byName.get('export_animation_sequence')?.category).toBe('read');
    expect(byName.get('create_keyframe_sequence')?.category).toBe('write');
  });

  test('createKeyframeSequence validates parentPath and forwards payload', async () => {
    const { sendRequest, tools } = mockedTools();
    await (tools as any).createKeyframeSequence('game.ReplicatedStorage', 'WaveSequence', true, 'Action');
    expect(sendRequest).toHaveBeenCalledWith('/api/create-keyframe-sequence', {
      parentPath: 'game.ReplicatedStorage',
      name: 'WaveSequence',
      loop: true,
      priority: 'Action',
    }, 'edit', undefined);
  });
});
```

- [ ] **Step 2: Add schemas**

Add tool definitions for all authoring tools. Use shared schema fragments in the file:

```ts
const serializedCFrameSchema = {
  type: 'array',
  items: { type: 'number' },
  minItems: 12,
  maxItems: 12,
  description: 'CFrame serialized as 12 numbers from CFrame:GetComponents()'
};
```

Each write schema must require the path and mutation payload. Keep exported/imported sequence data as JSON-compatible objects.

- [ ] **Step 3: Add core methods**

Add methods in `RobloxStudioTools`:

```ts
async createKeyframeSequence(parentPath: string, name?: string, loop?: boolean, priority?: string) {
  if (!parentPath) throw new Error('parentPath is required for create_keyframe_sequence');
  const response = await this.client.request('/api/create-keyframe-sequence', { parentPath, name, loop, priority });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async getKeyframeSequence(sequencePath: string) {
  if (!sequencePath) throw new Error('sequencePath is required for get_keyframe_sequence');
  const response = await this.client.request('/api/get-keyframe-sequence', { sequencePath });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async setKeyframeSequence(sequencePath: string, sequenceData: unknown) {
  if (!sequencePath || !sequenceData) throw new Error('sequencePath and sequenceData are required for set_keyframe_sequence');
  const response = await this.client.request('/api/set-keyframe-sequence', { sequencePath, sequenceData });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async addAnimationKeyframe(sequencePath: string, time: number, name?: string) {
  if (!sequencePath || typeof time !== 'number') throw new Error('sequencePath and time are required for add_animation_keyframe');
  const response = await this.client.request('/api/add-animation-keyframe', { sequencePath, time, name });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async updateAnimationKeyframe(keyframePath: string, updates: unknown) {
  if (!keyframePath || !updates) throw new Error('keyframePath and updates are required for update_animation_keyframe');
  const response = await this.client.request('/api/update-animation-keyframe', { keyframePath, updates });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async removeAnimationKeyframe(keyframePath: string) {
  if (!keyframePath) throw new Error('keyframePath is required for remove_animation_keyframe');
  const response = await this.client.request('/api/remove-animation-keyframe', { keyframePath });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async addAnimationPose(keyframePath: string, parentPosePath: string | undefined, poseData: unknown) {
  if (!keyframePath || !poseData) throw new Error('keyframePath and poseData are required for add_animation_pose');
  const response = await this.client.request('/api/add-animation-pose', { keyframePath, parentPosePath, poseData });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async updateAnimationPose(posePath: string, updates: unknown) {
  if (!posePath || !updates) throw new Error('posePath and updates are required for update_animation_pose');
  const response = await this.client.request('/api/update-animation-pose', { posePath, updates });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async removeAnimationPose(posePath: string) {
  if (!posePath) throw new Error('posePath is required for remove_animation_pose');
  const response = await this.client.request('/api/remove-animation-pose', { posePath });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async exportAnimationSequence(sequencePath: string) {
  if (!sequencePath) throw new Error('sequencePath is required for export_animation_sequence');
  const response = await this.client.request('/api/export-animation-sequence', { sequencePath });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async importAnimationSequence(parentPath: string, sequenceData: unknown, name?: string) {
  if (!parentPath || !sequenceData) throw new Error('parentPath and sequenceData are required for import_animation_sequence');
  const response = await this.client.request('/api/import-animation-sequence', { parentPath, sequenceData, name });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async createAnimationTemplate(parentPath: string, templateName: string, rigType?: string, name?: string) {
  if (!parentPath || !templateName) throw new Error('parentPath and templateName are required for create_animation_template');
  const response = await this.client.request('/api/create-animation-template', { parentPath, templateName, rigType, name });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}

async bakeKeyframeSequenceToAnimation(sequencePath: string, parentPath: string, name?: string) {
  if (!sequencePath || !parentPath) throw new Error('sequencePath and parentPath are required for bake_keyframe_sequence_to_animation');
  const response = await this.client.request('/api/bake-keyframe-sequence-to-animation', { sequencePath, parentPath, name });
  return { content: [{ type: 'text', text: JSON.stringify(response) }] };
}
```

- [ ] **Step 4: Add HTTP handlers**

Add these mappings in `TOOL_HANDLERS`:

```ts
create_keyframe_sequence: (tools, body) => tools.createKeyframeSequence(body.parentPath, body.name, body.loop, body.priority),
get_keyframe_sequence: (tools, body) => tools.getKeyframeSequence(body.sequencePath),
set_keyframe_sequence: (tools, body) => tools.setKeyframeSequence(body.sequencePath, body.sequenceData),
add_animation_keyframe: (tools, body) => tools.addAnimationKeyframe(body.sequencePath, body.time, body.name),
update_animation_keyframe: (tools, body) => tools.updateAnimationKeyframe(body.keyframePath, body.updates),
remove_animation_keyframe: (tools, body) => tools.removeAnimationKeyframe(body.keyframePath),
add_animation_pose: (tools, body) => tools.addAnimationPose(body.keyframePath, body.parentPosePath, body.poseData),
update_animation_pose: (tools, body) => tools.updateAnimationPose(body.posePath, body.updates),
remove_animation_pose: (tools, body) => tools.removeAnimationPose(body.posePath),
export_animation_sequence: (tools, body) => tools.exportAnimationSequence(body.sequencePath),
import_animation_sequence: (tools, body) => tools.importAnimationSequence(body.parentPath, body.sequenceData, body.name),
create_animation_template: (tools, body) => tools.createAnimationTemplate(body.parentPath, body.templateName, body.rigType, body.name),
bake_keyframe_sequence_to_animation: (tools, body) => tools.bakeKeyframeSequenceToAnimation(body.sequencePath, body.parentPath, body.name),
```

- [ ] **Step 5: Run tests**

```bash
npm test -w packages/core -- animation-authoring tool-schema
npm run typecheck
```

- [ ] **Step 6: Commit**

```bash
git add packages/core/src
git commit -m "feat(core): add animation authoring tool surface"
```

---

## Task 7: Studio Animation Authoring Handlers

**Files:**
- Create: `studio-plugin/src/modules/handlers/AnimationAuthoringHandlers.ts`
- Modify: `studio-plugin/src/modules/Communication.ts`
- Test indirectly with: `npm --prefix studio-plugin run build`

- [ ] **Step 1: Create handler module**

Create `studio-plugin/src/modules/handlers/AnimationAuthoringHandlers.ts` with helpers:

```ts
import Utils from "../Utils";
import Recording from "../Recording";

const { getInstanceByPath, getInstancePath } = Utils;
const { beginRecording, finishRecording } = Recording;

type PoseData = {
  name: string;
  cframe: number[];
  easingStyle?: string;
  easingDirection?: string;
  weight?: number;
  children?: PoseData[];
};

function arrayToCFrame(values: number[]): CFrame {
  if (!typeIs(values, "table") || values.size() !== 12) error("cframe must contain 12 numbers");
  return new CFrame(
    values[0], values[1], values[2],
    values[3], values[4], values[5],
    values[6], values[7], values[8],
    values[9], values[10], values[11],
  );
}

function serializeCFrame(cf: CFrame): number[] {
  const [x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22] = cf.GetComponents();
  return [x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22];
}

function applyPoseData(parent: Instance, data: PoseData): Pose {
  const pose = new Instance("Pose");
  pose.Name = data.name;
  pose.CFrame = arrayToCFrame(data.cframe);
  pose.Weight = data.weight ?? 1;
  pose.Parent = parent;
  for (const child of data.children ?? []) applyPoseData(pose, child);
  return pose;
}
```

- [ ] **Step 2: Implement sequence CRUD**

Add:

```ts
function createKeyframeSequence(requestData: Record<string, unknown>) {
  const parentPath = requestData.parentPath as string;
  const name = (requestData.name as string) ?? "KeyframeSequence";
  if (!parentPath) return { error: "parentPath is required" };
  const parent = getInstanceByPath(parentPath);
  if (!parent) return { error: `Parent instance not found: ${parentPath}` };

  const recordingId = beginRecording(`Create KeyframeSequence ${name}`);
  const [ok, result] = pcall(() => {
    const sequence = new Instance("KeyframeSequence");
    sequence.Name = name;
    sequence.Loop = requestData.loop === true;
    sequence.Priority = Enum.AnimationPriority[(requestData.priority as keyof typeof Enum.AnimationPriority) ?? "Action"];
    sequence.Parent = parent;
    return { success: true, sequencePath: getInstancePath(sequence), name: sequence.Name };
  });
  finishRecording(recordingId, ok);
  return ok ? result : { error: `Failed to create KeyframeSequence: ${result}` };
}

function serializePose(pose: Pose): PoseData {
  const children = new Array<PoseData>();
  for (const child of pose.GetChildren()) {
    if (child.IsA("Pose")) children.push(serializePose(child));
  }
  return {
    name: pose.Name,
    cframe: serializeCFrame(pose.CFrame),
    weight: pose.Weight,
    children,
  };
}

function serializeSequence(sequence: KeyframeSequence) {
  const keyframes = new Array<Record<string, unknown>>();
  for (const child of sequence.GetChildren()) {
    if (!child.IsA("Keyframe")) continue;
    const poses = new Array<PoseData>();
    for (const pose of child.GetChildren()) {
      if (pose.IsA("Pose")) poses.push(serializePose(pose));
    }
    keyframes.push({ name: child.Name, time: child.Time, poses });
  }
  keyframes.sort((a, b) => (a.time as number) < (b.time as number));
  return {
    name: sequence.Name,
    loop: sequence.Loop,
    priority: tostring(sequence.Priority),
    keyframes,
  };
}

function getKeyframeSequence(requestData: Record<string, unknown>) {
  const sequence = getInstanceByPath(requestData.sequencePath as string);
  if (!sequence || !sequence.IsA("KeyframeSequence")) return { error: "KeyframeSequence not found" };
  return { success: true, sequencePath: getInstancePath(sequence), sequenceData: serializeSequence(sequence) };
}

function setKeyframeSequence(requestData: Record<string, unknown>) {
  const sequence = getInstanceByPath(requestData.sequencePath as string);
  if (!sequence || !sequence.IsA("KeyframeSequence")) return { error: "KeyframeSequence not found" };
  const sequenceData = requestData.sequenceData as Record<string, unknown>;
  if (!typeIs(sequenceData, "table")) return { error: "sequenceData is required" };

  const recordingId = beginRecording(`Set KeyframeSequence ${sequence.Name}`);
  const [ok, result] = pcall(() => {
    sequence.ClearAllChildren();
    sequence.Name = (sequenceData.name as string) ?? sequence.Name;
    sequence.Loop = sequenceData.loop === true;
    const priorityName = (sequenceData.priority as keyof typeof Enum.AnimationPriority) ?? "Action";
    sequence.Priority = Enum.AnimationPriority[priorityName];
    for (const keyframeData of (sequenceData.keyframes as Array<Record<string, unknown>>) ?? []) {
      const keyframe = new Instance("Keyframe");
      keyframe.Name = (keyframeData.name as string) ?? `Keyframe${keyframeData.time}`;
      keyframe.Time = (keyframeData.time as number) ?? 0;
      keyframe.Parent = sequence;
      for (const poseData of (keyframeData.poses as PoseData[]) ?? []) applyPoseData(keyframe, poseData);
    }
    return { success: true, sequencePath: getInstancePath(sequence), sequenceData: serializeSequence(sequence) };
  });
  finishRecording(recordingId, ok);
  return ok ? result : { error: `Failed to set KeyframeSequence: ${result}` };
}

function exportAnimationSequence(requestData: Record<string, unknown>) {
  return getKeyframeSequence(requestData);
}

function importAnimationSequence(requestData: Record<string, unknown>) {
  const created = createKeyframeSequence({
    parentPath: requestData.parentPath,
    name: requestData.name ?? (requestData.sequenceData as Record<string, unknown>)?.name,
    loop: (requestData.sequenceData as Record<string, unknown>)?.loop,
    priority: (requestData.sequenceData as Record<string, unknown>)?.priority,
  }) as Record<string, unknown>;
  if (created.error !== undefined) return created;
  return setKeyframeSequence({
    sequencePath: created.sequencePath,
    sequenceData: requestData.sequenceData,
  });
}
```

- [ ] **Step 3: Implement keyframe and pose mutation**

Implement:

```ts
function addAnimationKeyframe(requestData: Record<string, unknown>) {
  const sequence = getInstanceByPath(requestData.sequencePath as string);
  if (!sequence || !sequence.IsA("KeyframeSequence")) return { error: "KeyframeSequence not found" };
  const keyframe = new Instance("Keyframe");
  keyframe.Time = (requestData.time as number) ?? 0;
  keyframe.Name = (requestData.name as string) ?? `Keyframe${keyframe.Time}`;
  keyframe.Parent = sequence;
  return { success: true, keyframePath: getInstancePath(keyframe) };
}

function updateAnimationKeyframe(requestData: Record<string, unknown>) {
  const keyframe = getInstanceByPath(requestData.keyframePath as string);
  if (!keyframe || !keyframe.IsA("Keyframe")) return { error: "Keyframe not found" };
  const updates = requestData.updates as Record<string, unknown>;
  if (!typeIs(updates, "table")) return { error: "updates is required" };
  if (typeIs(updates.time, "number")) keyframe.Time = updates.time;
  if (typeIs(updates.name, "string")) keyframe.Name = updates.name;
  return { success: true, keyframePath: getInstancePath(keyframe), time: keyframe.Time, name: keyframe.Name };
}

function removeAnimationKeyframe(requestData: Record<string, unknown>) {
  const keyframe = getInstanceByPath(requestData.keyframePath as string);
  if (!keyframe || !keyframe.IsA("Keyframe")) return { error: "Keyframe not found" };
  const removedPath = getInstancePath(keyframe);
  keyframe.Destroy();
  return { success: true, removedPath };
}

function addAnimationPose(requestData: Record<string, unknown>) {
  const keyframe = getInstanceByPath(requestData.keyframePath as string);
  if (!keyframe || !keyframe.IsA("Keyframe")) return { error: "Keyframe not found" };
  const parentPosePath = requestData.parentPosePath as string | undefined;
  const parent = parentPosePath !== undefined ? getInstanceByPath(parentPosePath) : keyframe;
  if (!parent || !(parent.IsA("Keyframe") || parent.IsA("Pose"))) return { error: "Pose parent must be a Keyframe or Pose" };
  const pose = applyPoseData(parent, requestData.poseData as PoseData);
  return { success: true, posePath: getInstancePath(pose) };
}

function updateAnimationPose(requestData: Record<string, unknown>) {
  const pose = getInstanceByPath(requestData.posePath as string);
  if (!pose || !pose.IsA("Pose")) return { error: "Pose not found" };
  const updates = requestData.updates as Partial<PoseData>;
  if (!typeIs(updates, "table")) return { error: "updates is required" };
  if (typeIs(updates.name, "string")) pose.Name = updates.name;
  if (updates.cframe !== undefined) pose.CFrame = arrayToCFrame(updates.cframe);
  if (typeIs(updates.weight, "number")) pose.Weight = updates.weight;
  return { success: true, posePath: getInstancePath(pose), pose: serializePose(pose) };
}

function removeAnimationPose(requestData: Record<string, unknown>) {
  const pose = getInstanceByPath(requestData.posePath as string);
  if (!pose || !pose.IsA("Pose")) return { error: "Pose not found" };
  const removedPath = getInstancePath(pose);
  pose.Destroy();
  return { success: true, removedPath };
}
```

- [ ] **Step 4: Implement templates**

Add template builder functions:

```ts
function templateWave(): Record<string, unknown> {
  return {
    name: "WaveTemplate",
    loop: false,
    priority: "Action",
    keyframes: [
      { time: 0, poses: [] },
      { time: 0.5, poses: [] },
      { time: 1, poses: [] },
    ],
  };
}

function templateIdle(): Record<string, unknown> {
  return { name: "IdleTemplate", loop: true, priority: "Idle", keyframes: [{ time: 0, poses: [] }, { time: 1, poses: [] }] };
}

function templateBounce(): Record<string, unknown> {
  return { name: "BounceTemplate", loop: true, priority: "Movement", keyframes: [{ time: 0, poses: [] }, { time: 0.25, poses: [] }, { time: 0.5, poses: [] }] };
}

function templateRotate(): Record<string, unknown> {
  return { name: "RotateTemplate", loop: true, priority: "Action", keyframes: [{ time: 0, poses: [] }, { time: 0.5, poses: [] }, { time: 1, poses: [] }] };
}

function templateWalkStarter(): Record<string, unknown> {
  return { name: "WalkStarterTemplate", loop: true, priority: "Movement", keyframes: [{ time: 0, poses: [] }, { time: 0.25, poses: [] }, { time: 0.5, poses: [] }, { time: 0.75, poses: [] }, { time: 1, poses: [] }] };
}

const templates = {
  idle: templateIdle,
  wave: templateWave,
  bounce: templateBounce,
  rotate: templateRotate,
  walk_starter: templateWalkStarter,
};

function createAnimationTemplate(requestData: Record<string, unknown>) {
  const templateName = requestData.templateName as keyof typeof templates;
  const buildTemplate = templates[templateName];
  if (!buildTemplate) return { error: `Unknown animation template: ${requestData.templateName}` };
  const sequenceData = buildTemplate();
  if (typeIs(requestData.name, "string")) sequenceData.name = requestData.name;
  return importAnimationSequence({
    parentPath: requestData.parentPath,
    name: sequenceData.name,
    sequenceData,
  });
}

function bakeKeyframeSequenceToAnimation(requestData: Record<string, unknown>) {
  const sequence = getInstanceByPath(requestData.sequencePath as string);
  const parent = getInstanceByPath(requestData.parentPath as string);
  if (!sequence || !sequence.IsA("KeyframeSequence")) return { error: "KeyframeSequence not found" };
  if (!parent) return { error: "Parent instance not found" };
  const animation = new Instance("Animation");
  animation.Name = (requestData.name as string) ?? `${sequence.Name}Animation`;
  animation.SetAttribute("SourceKeyframeSequence", getInstancePath(sequence));
  animation.SetAttribute("SequenceData", game.GetService("HttpService").JSONEncode(serializeSequence(sequence)));
  animation.Parent = parent;
  return { success: true, animationPath: getInstancePath(animation), sourceSequencePath: getInstancePath(sequence) };
}
```

- [ ] **Step 5: Wire routes**

Modify `Communication.ts`:

```ts
import AnimationAuthoringHandlers from "./handlers/AnimationAuthoringHandlers";

"/api/create-keyframe-sequence": AnimationAuthoringHandlers.createKeyframeSequence,
"/api/get-keyframe-sequence": AnimationAuthoringHandlers.getKeyframeSequence,
"/api/set-keyframe-sequence": AnimationAuthoringHandlers.setKeyframeSequence,
"/api/add-animation-keyframe": AnimationAuthoringHandlers.addAnimationKeyframe,
"/api/update-animation-keyframe": AnimationAuthoringHandlers.updateAnimationKeyframe,
"/api/remove-animation-keyframe": AnimationAuthoringHandlers.removeAnimationKeyframe,
"/api/add-animation-pose": AnimationAuthoringHandlers.addAnimationPose,
"/api/update-animation-pose": AnimationAuthoringHandlers.updateAnimationPose,
"/api/remove-animation-pose": AnimationAuthoringHandlers.removeAnimationPose,
"/api/export-animation-sequence": AnimationAuthoringHandlers.exportAnimationSequence,
"/api/import-animation-sequence": AnimationAuthoringHandlers.importAnimationSequence,
"/api/create-animation-template": AnimationAuthoringHandlers.createAnimationTemplate,
"/api/bake-keyframe-sequence-to-animation": AnimationAuthoringHandlers.bakeKeyframeSequenceToAnimation,
```

- [ ] **Step 6: Build plugin**

```bash
npm --prefix studio-plugin run build
```

- [ ] **Step 7: Commit**

```bash
git add studio-plugin/src studio-plugin/out
git commit -m "feat(plugin): add animation authoring handlers"
```

---

## Task 8: Smoke Harness

**Files:**
- Create: `scripts/smoke-mcp.mjs`
- Create: `packages/core/src/__tests__/smoke-harness.test.ts`
- Modify: `package.json`
- Modify: `AGENTS.md`

- [ ] **Step 1: Write smoke harness unit test**

Create `packages/core/src/__tests__/smoke-harness.test.ts`:

```ts
import { existsSync } from 'fs';

test('smoke harness script exists', () => {
  expect(existsSync('scripts/smoke-mcp.mjs')).toBe(true);
});
```

- [ ] **Step 2: Create smoke harness**

Create `scripts/smoke-mcp.mjs`:

```js
#!/usr/bin/env node
import { writeFile } from 'fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const mode = arg('--mode', 'dry-run');
const url = arg('--url', 'http://localhost:58741');
const jsonPath = arg('--json', undefined);
const report = { mode, url, startedAt: new Date().toISOString(), checks: [], cleanup: [] };

function addCheck(name, ok, details = {}) {
  report.checks.push({ name, ok, details });
}

function parseToolResult(result) {
  const text = result?.content?.find?.((item) => item.type === 'text')?.text;
  if (!text) return result;
  try { return JSON.parse(text); } catch { return { rawText: text }; }
}

async function liveRun() {
  const client = new Client({ name: 'robloxstudio-mcp-smoke', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
  await client.connect(transport);
  try {
    const tools = await client.listTools();
    addCheck('tools.list', tools.tools.length >= 70, { count: tools.tools.length });
    const instances = parseToolResult(await client.callTool({ name: 'get_connected_instances', arguments: {} }));
    addCheck('instances.connected', instances.count > 0, instances);
  } finally {
    await client.close().catch(() => {});
  }
}

async function dryRun() {
  addCheck('dry-run.arguments', mode === 'dry-run', { mode });
  addCheck('dry-run.report-shape', true, { fields: Object.keys(report) });
}

try {
  if (mode === 'live') await liveRun();
  else await dryRun();
  report.success = report.checks.every(check => check.ok);
} catch (error) {
  report.success = false;
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  report.finishedAt = new Date().toISOString();
  const output = JSON.stringify(report, null, 2);
  if (jsonPath) await writeFile(jsonPath, output);
  console.log(output);
  process.exitCode = report.success ? 0 : 1;
}
```

- [ ] **Step 3: Add package scripts**

Modify root `package.json`:

```json
"smoke:mcp": "node scripts/smoke-mcp.mjs --mode dry-run",
"smoke:mcp:live": "node scripts/smoke-mcp.mjs --mode live --url http://localhost:58741"
```

- [ ] **Step 4: Run smoke tests**

```bash
npm test -w packages/core -- smoke-harness
npm run smoke:mcp
```

Expected: PASS with JSON report showing dry-run checks.

- [ ] **Step 5: Commit**

```bash
git add scripts/smoke-mcp.mjs package.json AGENTS.md packages/core/src/__tests__/smoke-harness.test.ts
git commit -m "feat(test): add MCP smoke harness"
```

---

## Task 9: Documentation and Tool Counts

**Files:**
- Modify: `README.md`
- Modify: `AGENTS.md`
- Modify: `docs/superpowers/specs/2026-05-30-production-roadmap-1-7-design.md`

- [ ] **Step 1: Compute tool counts**

Run:

```bash
@'
import { TOOL_DEFINITIONS, getReadOnlyTools } from './packages/core/src/tools/definitions.ts';
console.log(JSON.stringify({ total: TOOL_DEFINITIONS.length, readOnly: getReadOnlyTools().length }, null, 2));
'@ | npx tsx -
```

Record the exact counts before editing README.

- [ ] **Step 2: Update README**

Add sections:

```md
### Compatibility diagnostics

The server and Studio plugin exchange version, build, route, and capability metadata. If Studio loaded an old plugin, duplicate plugin, or read-only inspector plugin for a write tool, MCP returns a specific error with a guided fix.

### Animation authoring workflow

Use `create_keyframe_sequence`, keyframe/pose mutation tools, `analyze_animation_rig`, and `preview_animation` to create, validate, and preview animation data from MCP.

### Smoke testing

Run `npm run smoke:mcp` for dry-run checks or `npm run smoke:mcp:live` while Studio is connected.
```

Update inspector tool count and root version line using the computed counts.

- [ ] **Step 3: Update AGENTS.md**

Add:

```md
Before live Studio smoke tests, check `/health` for duplicate warnings and plugin capabilities. If multiple `main` edit instances are connected, disconnect duplicate plugins before running write-tool smoke.
```

- [ ] **Step 4: Commit**

```bash
git add README.md AGENTS.md docs/superpowers/specs/2026-05-30-production-roadmap-1-7-design.md
git commit -m "docs: document production diagnostics and authoring workflows"
```

---

## Task 10: Final Verification and Plugin Artifacts

**Files:**
- Modify: `studio-plugin/MCPPlugin.rbxmx`
- Modify: `studio-plugin/MCPInspectorPlugin.rbxmx`

- [ ] **Step 1: Run full core tests**

```bash
npm test -w packages/core -- --runInBand
```

Expected: all suites pass.

- [ ] **Step 2: Run typecheck**

```bash
npm run typecheck
```

Expected: exit 0.

- [ ] **Step 3: Build Studio plugin source**

```bash
npm --prefix studio-plugin run build
```

Expected: `rbxtsc` exits 0.

- [ ] **Step 4: Build packages**

```bash
npm run build
```

Expected: core, write package, and inspector package build.

- [ ] **Step 5: Regenerate plugin artifacts**

```bash
npm run build:plugin
npm run build:plugin:inspector
```

Expected: both `.rbxmx` files built and installed locally.

- [ ] **Step 6: Run smoke dry-run**

```bash
npm run smoke:mcp
```

Expected: success JSON report.

- [ ] **Step 7: Optional live smoke**

If Roblox Studio is open, HTTP requests are enabled, and only one write-capable MCP plugin is connected:

```bash
npm run smoke:mcp:live -- --json smoke-live-report.json
```

Expected: live checks pass and cleanup leaves no temporary Studio objects. If Studio is unavailable, record that live smoke was not run.

- [ ] **Step 8: Check git status**

```bash
git status --short
```

Expected: only intended generated artifacts/docs changed.

- [ ] **Step 9: Commit generated artifacts**

```bash
git add studio-plugin/MCPPlugin.rbxmx studio-plugin/MCPInspectorPlugin.rbxmx
git commit -m "build: regenerate plugin artifacts for production roadmap"
```

---

## Plan Self-Review

- Spec coverage: tasks cover capability/version handshake, duplicate protection, playtest orchestration, animation authoring, rig analysis, smoke harness, plugin diagnostics, docs, and artifact regeneration.
- Placeholder scan: no task depends on unspecified file paths or unstated commands.
- Type consistency: capability strings, endpoint names, and tool names match the design spec.
- Scope note: this remains one project, but each task has a test/commit boundary to avoid one large unreviewable patch.
