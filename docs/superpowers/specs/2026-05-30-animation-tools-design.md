# Animation Tools Design

**Date:** 2026-05-30
**Scope:** Add core animation workflow tools for `robloxstudio-mcp`: create/list/bind/validate/preview/stop. Keyframe authoring is intentionally deferred.

## Context

`robloxstudio-mcp` already lets AI assistants inspect and edit Roblox Studio places through a TypeScript MCP server and a roblox-ts Studio plugin. The current animation support is indirect: generic instance tools can create or edit `Animation` instances, asset tools can upload Animation assets, and query tools can expose `AnimationId`. There is no dedicated workflow for creating animation references, finding rigs, ensuring an `Animator` exists, validating rig readiness, or previewing playback.

Roblox's current animation API centers on `Animator`. `Animator:LoadAnimation(animation)` returns an `AnimationTrack`, and Roblox notes that the `Animator` must be in `Workspace` before loading tracks so it can retrieve animation clip data. `Animation` stores an `AnimationId`, and `AnimationTrack` controls playback through `Play`, `Stop`, speed, weight, loop, and track state. Edit-mode stepping is supported through `Animator:StepAnimations(deltaTime)`.

References:

- Roblox Creator Hub: `Animator` - https://create.roblox.com/docs/reference/engine/classes/Animator
- Roblox Creator Hub: `Animation` - https://create.roblox.com/docs/reference/engine/classes/Animation
- Roblox Creator Hub: `AnimationTrack` - https://create.roblox.com/docs/reference/engine/classes/AnimationTrack

## Goals

1. Give MCP clients first-class tools for common animation setup tasks.
2. Support both edit-mode preview and playtest preview, with edit-mode as the default.
3. Return actionable validation errors when rigs or animation references are not ready.
4. Keep the feature stable by limiting scope to object/reference/playback workflow, not full keyframe authoring.
5. Preserve inspector edition read-only behavior by marking write-capable animation tools correctly.

## Non-Goals

- No `KeyframeSequence`, `Keyframe`, `Pose`, curve, marker, or event authoring in this phase.
- No animation asset upload changes. Existing `upload_asset` continues to handle Animation uploads.
- No replacement of Roblox Studio's Animation Editor.
- No automatic retargeting across incompatible rigs.
- No persistent background playback service beyond previews started by MCP tools.

## Tool Surface

### `create_animation`

Category: write

Creates an `Animation` instance under a target parent.

Inputs:

- `parentPath`: required dot path, for example `game.ReplicatedStorage.Animations`
- `name`: optional instance name, default `Animation`
- `animationId`: optional content ID or numeric asset ID

Behavior:

- Accepts `rbxassetid://123`, `http://www.roblox.com/asset/?id=123`, or `123`.
- Normalizes numeric IDs to `rbxassetid://123`.
- Returns `animationPath`, `name`, and normalized `animationId`.
- Records the change through the existing `Recording` helper.

### `list_animations`

Category: read

Scans a subtree and summarizes animation-related instances.

Inputs:

- `rootPath`: optional, default `game`
- `maxResults`: optional, default `100`

Returns grouped arrays for:

- `animations`: `Animation` instances with path and `AnimationId`
- `animators`: `Animator` instances
- `humanoids`: `Humanoid` instances
- `animationControllers`: `AnimationController` instances

The scan stops at `maxResults` and returns `truncated: true` plus a narrowing hint when needed.

### `bind_animation`

Category: write

Ensures an animation can be loaded by a rig/controller target.

Inputs:

- `animationPath`: required path to an `Animation`
- `rigPath`: required path to a rig model, `Humanoid`, `AnimationController`, or `Animator`
- `createAnimator`: optional boolean, default `true`

Behavior:

- Resolves the target `Animator` in this order:
  1. If `rigPath` is an `Animator`, use it.
  2. If `rigPath` is a `Humanoid` or `AnimationController`, find or create its child `Animator`.
  3. If `rigPath` is a model, prefer a descendant `Humanoid`, then an `AnimationController`, then an existing `Animator`.
- If no `Animator` exists and `createAnimator` is true, creates one under the resolved `Humanoid` or `AnimationController`.
- Does not load or play the track. It prepares and reports binding readiness.
- Returns target paths and warnings, such as missing `AnimationId` or no `Motor6D` joints.

### `validate_animation_rig`

Category: read

Checks whether an animation target is likely to preview or play correctly.

Inputs:

- `rigPath`: required
- `animationPath`: optional

Checks:

- Target exists.
- Target resolves to an `Animator`, `Humanoid`, or `AnimationController`.
- Target is under `Workspace` when playback is requested.
- `Animator` exists or can be created by `bind_animation`.
- Rig/model has at least one `Motor6D` descendant.
- Optional `Animation` exists and has a non-empty `AnimationId`.

Returns:

- `success`: true if no blocking issues exist
- `issues`: blocking problems
- `warnings`: non-blocking concerns
- `resolved`: target paths and counts

### `preview_animation`

Category: write

Loads and plays an animation preview.

Inputs:

- `animationPath`: required path to an `Animation`
- `rigPath`: required path to target rig/controller/animator
- `mode`: optional enum `edit` or `playtest`, default `edit`
- `duration`: optional seconds to keep preview active, default `2`
- `fadeTime`: optional, default `0.1`
- `weight`: optional, default `1`
- `speed`: optional, default `1`
- `looped`: optional, default `false`
- `priority`: optional Roblox animation priority name
- `target`: required playtest target when `mode` is `playtest`; must be `server` or `client-<number>`, for example `client-1`

Edit-mode behavior:

- Resolves or creates an `Animator` through the same logic as `bind_animation`.
- Validates that the `Animator` is in `Workspace` before loading.
- Calls `Animator:LoadAnimation(animation)` to create a track.
- Applies `Looped`, `Priority`, and playback options.
- Calls `AnimationTrack:Play(fadeTime, weight, speed)`.
- Steps the animator for the requested duration with `Animator:StepAnimations(deltaTime)`.
- Tracks the preview by an internal preview ID so it can be stopped later.

Playtest behavior:

- Uses the existing bridge target mechanism to send the request to server/client playtest contexts.
- Uses normal runtime playback through `Animator:LoadAnimation()` and `AnimationTrack:Play()`.
- Returns an actionable error if no playtest instance is connected for the requested target.

Returns:

- `previewId`
- `animationPath`
- `animatorPath`
- `mode`
- `trackLength`
- `isPlaying`
- `warnings`

### `stop_animation_preview`

Category: write

Stops previews started by `preview_animation`.

Inputs:

- `previewId`: optional. If omitted, stop all active MCP animation previews for the current plugin context.
- `fadeTime`: optional, default `0.1`
- `target`: optional MCP target context, for example `edit`, `server`, or `client-1`; use the same target that started a playtest preview

Behavior:

- Stops matching `AnimationTrack` instances with `AnimationTrack:Stop(fadeTime)`.
- For edit-mode previews started through stepped plugin playback, restores the captured `Motor6D.Transform` values and calls `Animator:StepAnimations(0)` so the preview does not leave the rig posed.
- Clears internal preview records.
- Does not destroy user-authored `Animation` instances or rig objects.
- Returns stopped count and preview IDs.

## Studio Plugin Architecture

Add `studio-plugin/src/modules/handlers/AnimationHandlers.ts`.

Responsibilities:

- Normalize animation IDs.
- Resolve rig targets into `Animator` instances.
- Create `Animator` only when explicitly allowed by the calling tool.
- Validate common rig readiness.
- Manage a small in-memory map of active MCP preview tracks.

Add routes in `Communication.ts`:

- `/api/create-animation`
- `/api/list-animations`
- `/api/bind-animation`
- `/api/validate-animation-rig`
- `/api/preview-animation`
- `/api/stop-animation-preview`

The plugin should use existing utilities:

- `Utils.getInstanceByPath`
- `Utils.getInstancePath`
- `Recording.beginRecording`
- `Recording.finishRecording`

Preview track storage is per plugin runtime. It is not serialized and is cleared when Studio/plugin reloads.

## Core MCP Architecture

Modify `packages/core/src/tools/definitions.ts` to add six tool definitions.

Modify `packages/core/src/tools/index.ts` to add methods that:

- Validate required fields at the MCP layer.
- Forward payloads to the matching plugin endpoint.
- Require a valid `target` for playtest previews and pass it only when `mode` is `playtest`.

Modify `packages/core/src/http-server.ts` to add `TOOL_HANDLERS` mappings.

Read-only inspector edition will automatically include only `list_animations` and `validate_animation_rig` if their categories are `read`. Write-capable tools remain excluded.

## Error Handling

Errors should be short, specific, and actionable:

- `Animation not found: <path>`
- `AnimationId is required before previewing`
- `Rig target not found: <path>`
- `No Humanoid, AnimationController, or Animator found under rig`
- `Animator must be under Workspace before LoadAnimation can run`
- `target is required when preview_animation mode is "playtest"`
- `target must be "server" or "client-<number>" when preview_animation mode is "playtest"`
- `No Motor6D joints found; animation may not visibly affect this rig`
- `No connected playtest target: <target>`

Warnings should not fail the request:

- Missing `Motor6D` joints during binding.
- `AnimationId` uses an accepted but non-normalized content URL.
- Track length is `0`, which may happen before asset data is available.

## Stability Constraints

- Default preview duration is short to avoid long-running tool calls.
- Maximum preview duration defaults to `10` seconds unless a future spec changes it.
- `stop_animation_preview` must tolerate already-stopped or destroyed tracks.
- Preview cleanup must run even when `Play` or stepping fails.
- `AnimationTrack:Stop()` should use a small non-zero default fade time to avoid abrupt joint freeze behavior.
- The feature must not alter rig joints directly except through Roblox animation playback APIs and the bounded edit-preview reset needed after stepped plugin playback.

## Testing Plan

Tests are written before implementation.

Core Jest tests:

- Tool schema compatibility still passes.
- All six tool definitions exist with correct read/write categories.
- `resolveToolHandler()` routes all six tool names.
- Core methods reject missing required `animationPath`, `rigPath`, or `parentPath`.
- Core methods forward payloads to the expected plugin endpoints.
- Inspector tool filtering includes only read animation tools.

Plugin verification:

- `npm --prefix studio-plugin run build` compiles `AnimationHandlers.ts`.
- Manual smoke test in Studio after build:
  1. Create an Animation under `ReplicatedStorage`.
  2. Bind it to a Workspace rig.
  3. Validate the rig.
  4. Preview in edit mode.
  5. Stop preview.
  6. Start a playtest and preview through a selected target.

Final verification:

- `npm test -w packages/core`
- `npm run typecheck`
- `npm run build`
- `npm run build:plugin`

## Rollout

Implement in this order:

1. Add failing core tests for definitions, routing, and method validation.
2. Add core definitions, handlers, and methods.
3. Add plugin `AnimationHandlers` and route wiring.
4. Build plugin and fix compile issues.
5. Run full core tests, typecheck, package build, and plugin build.
6. Update README with animation tool examples if implementation changes user-facing workflow details.
