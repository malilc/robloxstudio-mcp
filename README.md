# Roblox Studio MCP Server

**Connect AI assistants like Claude and Gemini to Roblox Studio**

[![NPM Version](https://img.shields.io/npm/v/robloxstudio-mcp)](https://www.npmjs.com/package/robloxstudio-mcp)

---

## What is This?

An MCP server that lets AI explore your game structure, read/edit scripts, and perform bulk changes all locally and safely.

## Setup

1. Install the [Studio plugin](https://github.com/boshyxd/robloxstudio-mcp/releases) to your Plugins folder
2. Enable **Allow HTTP Requests** in Experience Settings > Security
3. Connect your AI:

**Claude Code:**
```bash
claude mcp add robloxstudio -- npx -y robloxstudio-mcp@latest
```

**Codex CLI:**
```bash
codex mcp add robloxstudio -- npx -y robloxstudio-mcp@latest
```

**Gemini CLI:**
```bash
gemini mcp add robloxstudio npx --trust -- -y robloxstudio-mcp@latest
```

Plugin shows "Connected" when ready.

**If tool calls fail:** the server returns specific errors so you can act on them — `Studio plugin not connected` (open Studio & enable HTTP), `Studio plugin became unresponsive` (Studio may be frozen — reactivate the plugin), or `Studio plugin handler timed out` (operation too large — try a narrower scope).

### Compatibility diagnostics

The server and Studio plugin exchange version, build, route, and capability metadata. Capability-gated route mismatches, duplicate or stale plugins, and health warnings produce specific guided errors instead of generic route failures.

<details>
<summary>Other MCP clients (Claude Desktop, Cursor, etc.)</summary>

```json
{
  "mcpServers": {
    "robloxstudio-mcp": {
      "command": "npx",
      "args": ["-y", "robloxstudio-mcp@latest"]
    }
  }
}
```

**Windows users:** If you encounter issues, use `cmd`:
```json
{
  "mcpServers": {
    "robloxstudio-mcp": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "robloxstudio-mcp@latest"]
    }
  }
}
```
</details>

## What Can You Do?

Ask things like: *"What's the structure of this game?"*, *"Find scripts with deprecated APIs"*, *"Create 50 test NPCs in a grid"*, *"Optimize this movement code"*

### Animation workflow tools

The write-capable MCP server includes animation workflow helpers:

- `create_animation` creates an `Animation` instance and sets `AnimationId`.
- `list_animations` finds Animations, Animators, Humanoids, and AnimationControllers.
- `bind_animation` resolves or creates the `Animator` needed for playback.
- `validate_animation_rig` checks whether a rig and animation are ready to preview.
- `preview_animation` plays a short edit-mode preview by default, or a playtest preview with `mode: "playtest"` and an explicit `target` (`server` or `client-<number>`).
- `capture_animation_frames` samples an edit-mode animation and returns PNG frame evidence.
- `evaluate_animation` runs deterministic rig/frame checks and returns frames for AI or human visual review.
- `stop_animation_preview` stops active MCP-started previews. Pass `target` when stopping a playtest preview.

Example request sequence:

```text
create_animation(parentPath: "game.ReplicatedStorage", name: "Wave", animationId: 123456789)
bind_animation(animationPath: "game.ReplicatedStorage.Wave", rigPath: "game.Workspace.Dummy")
validate_animation_rig(rigPath: "game.Workspace.Dummy", animationPath: "game.ReplicatedStorage.Wave")
preview_animation(animationPath: "game.ReplicatedStorage.Wave", rigPath: "game.Workspace.Dummy", mode: "edit", duration: 2)
capture_animation_frames(animationPath: "game.ReplicatedStorage.Wave", rigPath: "game.Workspace.Dummy", frameCount: 5)
evaluate_animation(animationPath: "game.ReplicatedStorage.Wave", rigPath: "game.Workspace.Dummy", expectedDescription: "friendly wave")
```

### Animation authoring workflow

Use `create_keyframe_sequence` to create animation data, then add or update keyframes and poses with the keyframe/pose mutation tools. Use `analyze_animation_rig` to compare the sequence with a target rig, `bake_keyframe_sequence_to_animation` to create a previewable Animation, and `preview_animation` to validate motion in edit mode or against a connected playtest target.

### Smoke testing

For a local dry run without Studio, run:

```bash
npm run smoke:mcp
```

The smoke harness supports suite selection, JSON reports, and visual artifacts:

```bash
node scripts/smoke-mcp.mjs --mode dry-run --suite all --json tmp/smoke-report.json
node scripts/smoke-mcp.mjs --mode dry-run --suite visual --artifacts tmp/smoke-artifacts --json tmp/smoke-report.json
```

With Roblox Studio open, the plugin connected, and HTTP requests enabled, run:

```bash
npm run smoke:mcp:live
```

For animation visual review, run:

```bash
npm run smoke:mcp:live:visual
```

Visual smoke artifacts include frame PNGs, metadata JSON, and an HTML contact sheet. Known environment-limited checks, such as Creator Store auth-dependent tools or VirtualInputManager input simulation, are reported as `blocked` instead of `failed`.

<details>
<summary><strong>Inspector Edition (Read-Only)</strong></summary>

### robloxstudio-mcp-inspector

[![NPM Version](https://img.shields.io/npm/v/robloxstudio-mcp-inspector)](https://www.npmjs.com/package/robloxstudio-mcp-inspector)

A lighter, **read-only** version that only exposes inspection tools. No writes, no script edits, no object creation/deletion. Ideal for safely browsing game structure, reviewing scripts, and debugging without risk of accidental changes.

**37 read-only tools:** `get_file_tree`, `search_files`, `get_place_info`, `get_services`, `search_objects`, `get_instance_properties`, `get_instance_children`, `search_by_property`, `get_class_info`, `get_project_structure`, `mass_get_property`, `get_script_source`, `grep_scripts`, `get_attributes`, `get_tags`, `get_tagged`, `get_selection`, `get_playtest_output`, `get_playtest_targets`, `get_connected_instances`, `get_descendants`, `compare_instances`, `get_output_log`, `export_build`, `list_library`, `search_materials`, `get_build`, `search_assets`, `get_asset_details`, `get_asset_thumbnail`, `preview_asset`, `capture_screenshot`, `list_animations`, `validate_animation_rig`, `analyze_animation_rig`, `get_keyframe_sequence`, `export_animation_sequence`

**Setup** - same plugin, just swap the package name:

**Claude:**
```bash
claude mcp add robloxstudio-inspector -- npx -y robloxstudio-mcp-inspector@latest
```

**Codex:**
```bash
codex mcp add robloxstudio-inspector -- npx -y robloxstudio-mcp-inspector@latest
```

**Gemini:**
```bash
gemini mcp add robloxstudio-inspector npx --trust -- -y robloxstudio-mcp-inspector@latest
```

<details>
<summary>Other MCP clients (Claude Desktop, Cursor, etc.)</summary>

```json
{
  "mcpServers": {
    "robloxstudio-mcp-inspector": {
      "command": "npx",
      "args": ["-y", "robloxstudio-mcp-inspector@latest"]
    }
  }
}
```

**Windows users:** If you encounter issues, use `cmd`:
```json
{
  "mcpServers": {
    "robloxstudio-mcp-inspector": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "robloxstudio-mcp-inspector@latest"]
    }
  }
}
```
</details>

</details>

---

<!-- VERSION_LINE -->**v2.7.1** - 88 tools, inspector edition, monorepo architecture

[Report Issues](https://github.com/boshyxd/robloxstudio-mcp/issues) | [DevForum](https://devforum.roblox.com/t/v180-roblox-studio-mcp-speed-up-your-workflow-by-letting-ai-read-paths-and-properties/3707071) | MIT Licensed
