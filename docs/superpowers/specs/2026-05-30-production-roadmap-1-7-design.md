# Production Roadmap 1-7 Design

**Date:** 2026-05-30  
**Branch:** `codex/roadmap-1-7`  
**Scope:** Implement the seven future improvements as one production-ready project with phased commits, detailed tests, live smoke coverage, and backward-compatible rollout behavior.

## Goals

1. Make server/plugin compatibility observable and enforceable.
2. Prevent duplicate or stale Studio plugins from producing nondeterministic tool behavior.
3. Provide full multi-client playtest orchestration for target-aware tools.
4. Add full animation authoring, not only animation instance management.
5. Add rig compatibility analysis for animation workflows.
6. Provide a reusable dry-run/live smoke harness with JSON reports and cleanup guarantees.
7. Improve Studio plugin diagnostics with guided fixes.

## Non-Goals

- No cloud-hosted service or remote telemetry.
- No automatic publishing of Roblox animation assets unless a later asset-upload spec extends this work.
- No visual keyframe editor UI inside Studio in this project. Authoring is tool/API driven.
- No breaking read-only inspection for legacy plugins that can still answer existing read routes.

## Compatibility Policy

Use hybrid compatibility:

- Legacy plugin instances may still serve read-only inspection routes when those routes exist.
- Write tools, animation tools, playtest tools, and route-sensitive operations require matching capabilities.
- If a target plugin lacks a required capability, the server returns an actionable error before queueing a request.
- Unknown endpoint responses from the plugin are treated as compatibility failures and remapped to clear guidance.

Example error:

```text
Studio plugin does not support animation.authoring.v1 on target "edit".
Restart Studio and install MCPPlugin.rbxmx v2.7.1+.
```

## Architecture

### 1. Version + Capability Contract

The Studio plugin will send richer metadata to `/ready`:

```ts
type PluginReadyPayload = {
  instanceId: string;
  role: "edit" | "server" | "client";
  pluginReady: true;
  timestamp: number;
  pluginVersion?: string;
  protocolVersion?: number;
  buildHash?: string;
  variant?: "main" | "inspector";
  routes?: string[];
  capabilities?: string[];
  readOnly?: boolean;
};
```

The server will store this metadata in `PluginInstance`. Existing plugins that do not send these fields remain supported as `legacy` instances with unknown capabilities.

Capability names should be stable strings:

- `core.read.v1`
- `core.write.v1`
- `plugin.diagnostics.v1`
- `animation.workflow.v1`
- `animation.authoring.v1`
- `rig.analysis.v1`
- `playtest.orchestration.v1`
- `smoke.live.v1`

Core tool calls will declare required capabilities in a local map. Before dispatch, `StudioHttpClient` or `RobloxStudioTools` checks that the selected target instance supports all required capabilities.

Implemented note: read-only authoring inspection endpoints can remain inspector-safe, while mutating authoring endpoints require both `core.write.v1` and `animation.authoring.v1`.

### 2. Duplicate Protection

The server will detect duplicate plugin instances by role and variant:

- Multiple `main` plugins with role `edit` is a high-risk warning.
- A `main` and `inspector` plugin both connected as `edit` is allowed only if write tools explicitly target the `main` instance.
- Legacy instances connected alongside capability-aware instances should not receive write or animation requests.

Selection rules:

1. If a target role has exactly one capable instance, use it.
2. If a target role has capable and legacy instances, prefer the capable instance.
3. If multiple capable instances match the same role and variant, block write tools and return duplicate guidance.
4. Read-only calls may continue if the result is deterministic for the route.

Health endpoints will include warnings:

```json
{
  "warnings": [
    {
      "code": "duplicate_plugin_instances",
      "severity": "warning",
      "message": "Two edit plugins are connected. Disable backup .rbxmx files and restart Studio."
    }
  ]
}
```

### 3. Full Multi-Client Playtest Orchestration

Add a playtest orchestration layer that starts playtest and waits for expected targets:

- `start_playtest` accepts `numPlayers`, `waitForTargets`, and timeout options.
- `wait_for_playtest_targets` waits for an already-started playtest to expose `server` and requested `client-N` targets.
- `get_playtest_targets` returns connected playtest targets with role, version, capabilities, and responsiveness.
- Server tracks expected roles: `server`, `client-1`, `client-2`, etc.
- `get_connected_instances` returns role, variant, capabilities, version, and responsiveness.
- New or expanded status output reports target readiness.
- Output collection is grouped by target role.
- Stop behavior stops playtest and clears target bookkeeping.

Animation preview in playtest mode must integrate with this:

- `preview_animation` with `mode: "playtest"` requires target `server` or `client-N`.
- `stop_animation_preview` can stop one target or all active preview targets.
- Missing target returns an immediate capability/connection error.

### 4. Full Animation Authoring Workflow

Add authoring tools that work with `KeyframeSequence` and `Keyframe` data.

Proposed tools:

- `create_keyframe_sequence`
- `get_keyframe_sequence`
- `set_keyframe_sequence`
- `add_animation_keyframe`
- `update_animation_keyframe`
- `remove_animation_keyframe`
- `add_animation_pose`
- `update_animation_pose`
- `remove_animation_pose`
- `export_animation_sequence`
- `import_animation_sequence`
- `create_animation_template`
- `bake_keyframe_sequence_to_animation`

These tool names are the initial public contract for planning. If implementation discovers a collision with existing MCP naming patterns, the plan must rename the affected tool before code is written and update this spec.

Authoring data shape:

```ts
type AnimationSequenceData = {
  name: string;
  loop: boolean;
  priority?: string;
  keyframes: Array<{
    time: number;
    poses: PoseData[];
  }>;
};

type PoseData = {
  name: string;
  cframe: SerializedCFrame;
  easingStyle?: string;
  easingDirection?: string;
  weight?: number;
  children?: PoseData[];
};
```

Templates are built on top of primitives, not separate one-off logic. Initial templates:

- `idle`
- `wave`
- `bounce`
- `rotate`
- `walk_starter`

The workflow must support:

1. Create sequence.
2. Add/edit/remove keyframes and poses.
3. Validate against a rig.
4. Bind generated sequence/animation reference.
5. Preview in edit mode.
6. Export/import JSON.

### 5. Rig Compatibility Analyzer

Add rig analysis that helps animation authoring and playback:

- Detect R6, R15, and custom rigs.
- List Motor6D joints and hierarchy.
- Compare pose names to rig joint names.
- Report missing/extra joints.
- Recommend best target path: Model, Humanoid, AnimationController, or Animator.
- Identify workspace readiness and missing Animator.

Proposed tool:

- `analyze_animation_rig`

Possible output:

```json
{
  "success": true,
  "rigType": "R15",
  "recommendedTarget": "game.Workspace.Dummy.Humanoid",
  "motor6DCount": 15,
  "joints": [],
  "compatibility": {
    "score": 0.92,
    "missingPoseNames": [],
    "extraPoseNames": ["AccessoryJoint"]
  },
  "warnings": []
}
```

### 6. Production Smoke Harness

Add a reusable smoke harness under `scripts/` with dry-run and live modes.

Proposed command:

```bash
node scripts/smoke-mcp.mjs --mode dry-run
node scripts/smoke-mcp.mjs --mode live --url http://localhost:58741
node scripts/smoke-mcp.mjs --mode live --suite animation,playtest --json report.json
```

Requirements:

- Always produce a structured report.
- Always attempt cleanup in `finally`.
- Fail if cleanup leaves temporary objects.
- Validate health, versions, capabilities, duplicate warnings, tool count, and route support.
- In live mode, run edit-mode animation smoke.
- In playtest live mode, start playtest, wait for targets, run target-aware checks, and stop playtest.
- Dry-run mode uses a mock or local in-process test server to validate client logic without Studio.

Implemented note: the smoke harness is exposed through `npm run smoke:mcp` for dry-run mode and `npm run smoke:mcp:live` for live Studio checks.

### 7. Studio Plugin UX + Guided Fixes

The plugin UI will expose diagnostics useful to non-expert users:

- Server URL and connection status.
- Plugin version, protocol version, build hash, variant.
- Assigned role: `edit`, `server`, `client-N`.
- Capability status.
- Duplicate plugin warning.
- Version mismatch warning.
- Route mismatch warning.
- Copy diagnostics button.
- Reconnect/retry controls.
- Guided fix text for common issues:
  - Enable HTTP requests.
  - Restart Studio after installing a plugin update.
  - Remove backup `.rbxmx` plugins.
  - Connect the write-capable MCP Server plugin for write tools.
  - Start playtest before using `server` or `client-N` targets.

The UI should stay compact and utilitarian. It should not become a full editor.

## Data Flow

1. Studio plugin loads and calls `/ready` with version, variant, routes, and capabilities.
2. Server registers the instance and computes diagnostics.
3. MCP client lists tools from the server.
4. On tool call, server validates:
   - tool exists,
   - target role is valid,
   - target instance is connected and responsive,
   - required capabilities are present,
   - duplicate state does not make write dispatch unsafe.
5. Server queues the request for the selected plugin instance role.
6. Plugin polls, handles route, and returns response.
7. Server remaps compatibility and endpoint failures to actionable MCP errors.

## Error Handling

Errors must be short and actionable. Required cases:

- Legacy plugin missing capability.
- Duplicate write-capable plugin instances.
- Target role not connected.
- Target role connected but stale.
- Route mismatch / unknown endpoint.
- Version mismatch.
- Playtest target did not appear before timeout.
- Cleanup failure in smoke harness.
- Rig incompatible with sequence.

Unknown plugin endpoint should not surface raw as the final user-facing error for known tools.

## Testing Strategy

### Core Unit Tests

- Capability parsing from `/ready`.
- Legacy plugin registration.
- Instance selection rules.
- Duplicate detection.
- Tool capability requirements.
- Error remapping for unknown endpoints.
- Playtest target validation.
- Animation authoring schema validation.
- Rig analyzer output for synthetic rig metadata.

### HTTP Integration Tests

- `/health` includes versions, capabilities, warnings.
- `/status` remains backward-compatible.
- `/instances` includes new metadata.
- `/ready` accepts legacy and capability-aware payloads.
- `/poll` dispatches only to the chosen target.
- `/mcp` rejects unsupported write tools before queueing.

### Studio Plugin Build Tests

- `npm --prefix studio-plugin run build`
- Main plugin artifact includes new routes and diagnostics UI.
- Inspector artifact advertises read-only variant/capabilities.

### Live Studio Smoke Tests

Live smoke should cover:

- health and capability handshake,
- duplicate detection if possible,
- create/bind/validate/preview/stop animation in edit mode,
- author a keyframe sequence, validate it, preview it, export it, import it,
- start playtest with multiple clients where environment supports it,
- target-aware playtest animation preview,
- cleanup verification.

### Regression Tests From Observed Failures

- A backup `.rbxmx` or duplicate edit instance must not silently consume write requests.
- Old plugin route mismatch must produce actionable error, not raw `Unknown endpoint`.
- `preview_animation` playtest mode must reject missing or invalid target immediately.
- Stop preview must be idempotent.
- Smoke tests must leave no `Codex*` temporary instances.

## Rollout Plan

Implement as one project, but in small reviewable commits:

1. Capability model and health/status metadata.
2. Tool capability gates and error remapping.
3. Duplicate detection and dispatch safety.
4. Studio diagnostics UI.
5. Playtest orchestration.
6. Rig analyzer.
7. Animation authoring primitives.
8. Animation templates.
9. Smoke harness.
10. Documentation and final verification.

Each commit should keep tests passing.

## Acceptance Criteria

- All existing tests pass.
- New capability, duplicate, playtest, authoring, and smoke harness tests pass.
- Plugin artifacts regenerate cleanly.
- Live Studio smoke passes for edit-mode workflows.
- Playtest smoke either passes when target clients are available or skips with a clear environment reason.
- README and `AGENTS.md` describe the new workflows and diagnostics.
- No temporary test objects remain in Studio after smoke tests.

Implemented note: README now documents production diagnostics, animation authoring workflow, and smoke commands.

## Design Decisions

- Authoring starts with the explicit tool set listed in this spec. Planning may consolidate names only before implementation begins.
- Playtest orchestration extends `start_playtest` and adds `wait_for_playtest_targets` plus `get_playtest_targets`; this keeps startup and readiness concerns separate.
- Build identity uses package version plus git commit SHA when available. Local dirty builds append `-dirty`; packaged builds without git metadata use the package version and artifact hash.
- Write tool dispatch chooses a single capable target instance before queueing. If safe selection is impossible, the request fails before any Studio mutation.
