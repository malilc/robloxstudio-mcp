# Animation Workflow Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add first-class MCP tools for Roblox animation creation, discovery, rig binding, validation, preview, and preview cleanup.

**Architecture:** Add the MCP surface in `packages/core` first with Jest coverage for definitions, read-only filtering, routing, validation, and bridge payloads. Add a focused Studio plugin handler module for Roblox-specific rig resolution and preview playback, wired through the existing HTTP polling route map. Keep keyframe authoring out of scope.

**Tech Stack:** TypeScript ESM, Jest/ts-jest, Express MCP route dispatch, roblox-ts Studio plugin code, Roblox `Animation`, `Animator`, and `AnimationTrack` APIs.

---

## Scope Check

This plan implements the approved spec at `docs/superpowers/specs/2026-05-30-animation-tools-design.md`.

The spec is one cohesive subsystem: animation workflow tools. The implementation touches the MCP core and Studio plugin together because each user-facing tool needs both a tool definition and a Studio-side endpoint.

## File Structure

Create:

- `packages/core/src/__tests__/animation-tools.test.ts` - core TDD coverage for tool definitions, routing, read-only filtering, method validation, and plugin endpoint forwarding.
- `studio-plugin/src/modules/handlers/AnimationHandlers.ts` - Roblox Studio implementation for animation ID normalization, rig target resolution, rig validation, preview tracking, and preview stopping.

Modify:

- `packages/core/src/tools/definitions.ts` - add six animation tool schemas and categories.
- `packages/core/src/tools/index.ts` - add six `RobloxStudioTools` methods.
- `packages/core/src/http-server.ts` - map six MCP tool names to `RobloxStudioTools` methods.
- `studio-plugin/src/modules/Communication.ts` - import `AnimationHandlers` and register six `/api/*` routes.
- `README.md` - add a concise animation workflow example after implementation verifies.

Do not modify generated `studio-plugin/MCPPlugin.rbxmx` or `studio-plugin/MCPInspectorPlugin.rbxmx` manually. Regenerate them only through `npm run build:plugin`.

---

### Task 1: Add Failing Core Animation Tool Tests

**Files:**
- Create: `packages/core/src/__tests__/animation-tools.test.ts`

- [ ] **Step 1: Write the failing test file**

Create `packages/core/src/__tests__/animation-tools.test.ts`:

```ts
import { BridgeService } from '../bridge-service.js';
import { resolveToolHandler } from '../http-server.js';
import { getReadOnlyTools, TOOL_DEFINITIONS } from '../tools/definitions.js';
import { RobloxStudioTools } from '../tools/index.js';

const animationToolNames = [
  'create_animation',
  'list_animations',
  'bind_animation',
  'validate_animation_rig',
  'preview_animation',
  'stop_animation_preview',
];

function createToolsWithMockedBridge() {
  const bridge = new BridgeService();
  (bridge as any).isLocal = () => false;
  const sendRequest = jest.spyOn(bridge, 'sendRequest').mockResolvedValue({ success: true });
  const tools = new RobloxStudioTools(bridge);
  return { bridge, sendRequest, tools };
}

describe('animation tool definitions', () => {
  test('keeps documented tool counts in sync', () => {
    expect(TOOL_DEFINITIONS).toHaveLength(70);
    expect(getReadOnlyTools()).toHaveLength(33);
  });

  test('registers the animation workflow tool set', () => {
    const byName = new Map(TOOL_DEFINITIONS.map(tool => [tool.name, tool]));

    for (const toolName of animationToolNames) {
      expect(byName.has(toolName)).toBe(true);
      expect(byName.get(toolName)?.inputSchema).toMatchObject({ type: 'object' });
    }
  });

  test('marks only list and validate animation tools as read-only', () => {
    const categories = new Map(TOOL_DEFINITIONS.map(tool => [tool.name, tool.category]));

    expect(categories.get('create_animation')).toBe('write');
    expect(categories.get('list_animations')).toBe('read');
    expect(categories.get('bind_animation')).toBe('write');
    expect(categories.get('validate_animation_rig')).toBe('read');
    expect(categories.get('preview_animation')).toBe('write');
    expect(categories.get('stop_animation_preview')).toBe('write');
  });

  test('read-only tool list includes only non-mutating animation tools', () => {
    const readOnlyNames = getReadOnlyTools().map(tool => tool.name);

    expect(readOnlyNames).toContain('list_animations');
    expect(readOnlyNames).toContain('validate_animation_rig');
    expect(readOnlyNames).not.toContain('create_animation');
    expect(readOnlyNames).not.toContain('bind_animation');
    expect(readOnlyNames).not.toContain('preview_animation');
    expect(readOnlyNames).not.toContain('stop_animation_preview');
  });
});

describe('animation tool routing', () => {
  test('resolves handlers for every animation tool', () => {
    for (const toolName of animationToolNames) {
      expect(typeof resolveToolHandler(toolName)).toBe('function');
    }
  });
});

describe('RobloxStudioTools animation methods', () => {
  test('createAnimation validates parentPath', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (tools as any).createAnimation('')))
      .rejects.toThrow('parentPath is required for create_animation');
  });

  test('createAnimation forwards to the Studio plugin endpoint', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).createAnimation('game.ReplicatedStorage', 'Wave', 123);

    expect(sendRequest).toHaveBeenCalledWith('/api/create-animation', {
      parentPath: 'game.ReplicatedStorage',
      name: 'Wave',
      animationId: 123,
    }, 'edit');
  });

  test('listAnimations forwards root path and result limit', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).listAnimations('game.Workspace', 25);

    expect(sendRequest).toHaveBeenCalledWith('/api/list-animations', {
      rootPath: 'game.Workspace',
      maxResults: 25,
    }, 'edit');
  });

  test('bindAnimation validates animationPath and rigPath', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (tools as any).bindAnimation('', 'game.Workspace.Rig')))
      .rejects.toThrow('animationPath and rigPath are required for bind_animation');
    await expect(Promise.resolve().then(() => (tools as any).bindAnimation('game.ReplicatedStorage.Wave', '')))
      .rejects.toThrow('animationPath and rigPath are required for bind_animation');
  });

  test('bindAnimation forwards createAnimator option', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).bindAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', false);

    expect(sendRequest).toHaveBeenCalledWith('/api/bind-animation', {
      animationPath: 'game.ReplicatedStorage.Wave',
      rigPath: 'game.Workspace.Rig',
      createAnimator: false,
    }, 'edit');
  });

  test('validateAnimationRig validates rigPath', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (tools as any).validateAnimationRig('')))
      .rejects.toThrow('rigPath is required for validate_animation_rig');
  });

  test('validateAnimationRig forwards optional animationPath', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).validateAnimationRig('game.Workspace.Rig', 'game.ReplicatedStorage.Wave');

    expect(sendRequest).toHaveBeenCalledWith('/api/validate-animation-rig', {
      rigPath: 'game.Workspace.Rig',
      animationPath: 'game.ReplicatedStorage.Wave',
    }, 'edit');
  });

  test('previewAnimation validates animationPath and rigPath', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (tools as any).previewAnimation('', 'game.Workspace.Rig')))
      .rejects.toThrow('animationPath and rigPath are required for preview_animation');
    await expect(Promise.resolve().then(() => (tools as any).previewAnimation('game.ReplicatedStorage.Wave', '')))
      .rejects.toThrow('animationPath and rigPath are required for preview_animation');
  });

  test('previewAnimation defaults to edit mode and edit target', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).previewAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', {
      duration: 3,
      speed: 1.5,
    });

    expect(sendRequest).toHaveBeenCalledWith('/api/preview-animation', {
      animationPath: 'game.ReplicatedStorage.Wave',
      rigPath: 'game.Workspace.Rig',
      mode: 'edit',
      duration: 3,
      speed: 1.5,
    }, 'edit');
  });

  test('previewAnimation routes playtest mode to requested target', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).previewAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', {
      mode: 'playtest',
      target: 'client-1',
      looped: true,
    });

    expect(sendRequest).toHaveBeenCalledWith('/api/preview-animation', {
      animationPath: 'game.ReplicatedStorage.Wave',
      rigPath: 'game.Workspace.Rig',
      mode: 'playtest',
      looped: true,
    }, 'client-1');
  });

  test('previewAnimation ignores target outside playtest mode', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).previewAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', {
      mode: 'edit',
      target: 'client-1',
      duration: 1,
    });

    expect(sendRequest).toHaveBeenCalledWith('/api/preview-animation', {
      animationPath: 'game.ReplicatedStorage.Wave',
      rigPath: 'game.Workspace.Rig',
      mode: 'edit',
      duration: 1,
    }, 'edit');
  });

  test('previewAnimation requires an explicit target for playtest mode', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (
      tools as any
    ).previewAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', {
      mode: 'playtest',
    }))).rejects.toThrow('target is required when preview_animation mode is "playtest"');
  });

  test('previewAnimation rejects invalid playtest targets', async () => {
    const { tools } = createToolsWithMockedBridge();
    const invalidTargets = ['', '   ', 'edit', 'client-one'];

    for (const target of invalidTargets) {
      await expect(Promise.resolve().then(() => (
        tools as any
      ).previewAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', {
        mode: 'playtest',
        target,
      }))).rejects.toThrow('target must be "server" or "client-<number>" when preview_animation mode is "playtest"');
    }
  });

  test('stopAnimationPreview forwards previewId and fadeTime', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).stopAnimationPreview('preview-1', 0.2);

    expect(sendRequest).toHaveBeenCalledWith('/api/stop-animation-preview', {
      previewId: 'preview-1',
      fadeTime: 0.2,
    }, 'edit');
  });

  test('stopAnimationPreview can target playtest preview contexts', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).stopAnimationPreview('preview-1', 0.2, 'client-1');

    expect(sendRequest).toHaveBeenCalledWith('/api/stop-animation-preview', {
      previewId: 'preview-1',
      fadeTime: 0.2,
    }, 'client-1');
  });
});
```

- [ ] **Step 2: Run the targeted test and verify it fails**

Run:

```bash
npm test -w packages/core -- animation-tools
```

Expected: FAIL. The failure should mention missing animation tool definitions, unresolved tool handlers, or missing `RobloxStudioTools` methods.

- [ ] **Step 3: Commit the failing test**

```bash
git add packages/core/src/__tests__/animation-tools.test.ts
git commit -m "test(core): cover animation workflow tools"
```

---

### Task 2: Add Core MCP Animation Surface

**Files:**
- Modify: `packages/core/src/tools/definitions.ts`
- Modify: `packages/core/src/tools/index.ts`
- Modify: `packages/core/src/http-server.ts`
- Test: `packages/core/src/__tests__/animation-tools.test.ts`

- [ ] **Step 1: Add tool definitions**

In `packages/core/src/tools/definitions.ts`, insert this block before the `// === Asset Tools ===` section:

```ts
  // === Animation Tools ===
  {
    name: 'create_animation',
    category: 'write',
    description: 'Create an Animation instance under a parent and optionally set AnimationId. Accepts numeric IDs or content IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        parentPath: {
          type: 'string',
          description: 'Parent instance path where the Animation will be created'
        },
        name: {
          type: 'string',
          description: 'Optional Animation instance name (default: Animation)'
        },
        animationId: {
          anyOf: [{ type: 'string' }, { type: 'number' }],
          description: 'Optional animation asset ID or content ID, e.g. 123 or rbxassetid://123'
        }
      },
      required: ['parentPath']
    }
  },
  {
    name: 'list_animations',
    category: 'read',
    description: 'List Animation, Animator, Humanoid, and AnimationController instances under a subtree.',
    inputSchema: {
      type: 'object',
      properties: {
        rootPath: {
          type: 'string',
          description: 'Root path to scan (default: game)'
        },
        maxResults: {
          type: 'number',
          description: 'Maximum total animation-related results to return (default: 100)'
        }
      }
    }
  },
  {
    name: 'bind_animation',
    category: 'write',
    description: 'Resolve or create an Animator for a rig, Humanoid, AnimationController, or Animator so an Animation can be played.',
    inputSchema: {
      type: 'object',
      properties: {
        animationPath: {
          type: 'string',
          description: 'Path to an Animation instance'
        },
        rigPath: {
          type: 'string',
          description: 'Path to a rig Model, Humanoid, AnimationController, or Animator'
        },
        createAnimator: {
          type: 'boolean',
          description: 'Create an Animator under a Humanoid or AnimationController when missing (default: true)'
        }
      },
      required: ['animationPath', 'rigPath']
    }
  },
  {
    name: 'validate_animation_rig',
    category: 'read',
    description: 'Validate whether a rig/controller target and optional Animation are ready for animation preview.',
    inputSchema: {
      type: 'object',
      properties: {
        rigPath: {
          type: 'string',
          description: 'Path to a rig Model, Humanoid, AnimationController, or Animator'
        },
        animationPath: {
          type: 'string',
          description: 'Optional path to an Animation instance to validate with the rig'
        }
      },
      required: ['rigPath']
    }
  },
  {
    name: 'preview_animation',
    category: 'write',
    description: 'Preview an Animation on a rig in edit mode or playtest mode. Edit mode is the default.',
    inputSchema: {
      type: 'object',
      properties: {
        animationPath: {
          type: 'string',
          description: 'Path to an Animation instance'
        },
        rigPath: {
          type: 'string',
          description: 'Path to a rig Model, Humanoid, AnimationController, or Animator'
        },
        mode: {
          type: 'string',
          enum: ['edit', 'playtest'],
          description: 'Preview mode (default: edit)'
        },
        duration: {
          type: 'number',
          description: 'Seconds to keep the preview active, capped by the plugin at 10 seconds (default: 2)'
        },
        fadeTime: {
          type: 'number',
          description: 'Animation fade time in seconds (default: 0.1)'
        },
        weight: {
          type: 'number',
          description: 'Animation playback weight (default: 1)'
        },
        speed: {
          type: 'number',
          description: 'Animation playback speed (default: 1)'
        },
        looped: {
          type: 'boolean',
          description: 'Whether to loop the preview track (default: false)'
        },
        priority: {
          type: 'string',
          enum: ['Core', 'Idle', 'Movement', 'Action', 'Action2', 'Action3', 'Action4'],
          description: 'Optional AnimationPriority name'
        },
        target: {
          type: 'string',
          description: 'Playtest target when mode is playtest. Required for playtest mode; must be "server" or "client-<number>".'
        }
      },
      required: ['animationPath', 'rigPath']
    }
  },
  {
    name: 'stop_animation_preview',
    category: 'write',
    description: 'Stop one active MCP animation preview by previewId, or stop all active previews in the current plugin context.',
    inputSchema: {
      type: 'object',
      properties: {
        previewId: {
          type: 'string',
          description: 'Preview ID returned by preview_animation. Omit to stop all previews.'
        },
        fadeTime: {
          type: 'number',
          description: 'Fade-out time in seconds (default: 0.1)'
        },
        target: {
          type: 'string',
          description: 'Target context that owns the preview, e.g. edit, server, or client-1 (default: edit)'
        }
      }
    }
  },
```

- [ ] **Step 2: Add `RobloxStudioTools` methods**

In `packages/core/src/tools/index.ts`, insert these methods before the `// === Asset Tools ===` comment:

```ts
  // === Animation Tools ===

  async createAnimation(parentPath: string, name?: string, animationId?: string | number) {
    if (!parentPath) {
      throw new Error('parentPath is required for create_animation');
    }
    const response = await this.client.request('/api/create-animation', {
      parentPath,
      name,
      animationId,
    });
    return { content: [{ type: 'text', text: JSON.stringify(response) }] };
  }

  async listAnimations(rootPath?: string, maxResults?: number) {
    const response = await this.client.request('/api/list-animations', {
      rootPath,
      maxResults,
    });
    return { content: [{ type: 'text', text: JSON.stringify(response) }] };
  }

  async bindAnimation(animationPath: string, rigPath: string, createAnimator?: boolean) {
    if (!animationPath || !rigPath) {
      throw new Error('animationPath and rigPath are required for bind_animation');
    }
    const response = await this.client.request('/api/bind-animation', {
      animationPath,
      rigPath,
      createAnimator,
    });
    return { content: [{ type: 'text', text: JSON.stringify(response) }] };
  }

  async validateAnimationRig(rigPath: string, animationPath?: string) {
    if (!rigPath) {
      throw new Error('rigPath is required for validate_animation_rig');
    }
    const response = await this.client.request('/api/validate-animation-rig', {
      rigPath,
      animationPath,
    });
    return { content: [{ type: 'text', text: JSON.stringify(response) }] };
  }

  private normalizePlaytestPreviewTarget(target: string | undefined): string {
    if (target === undefined) {
      throw new Error('target is required when preview_animation mode is "playtest"');
    }

    const normalized = target.trim();
    if (!/^(server|client-[1-9]\d*)$/.test(normalized)) {
      throw new Error('target must be "server" or "client-<number>" when preview_animation mode is "playtest"');
    }

    return normalized;
  }

  async previewAnimation(
    animationPath: string,
    rigPath: string,
    options?: {
      mode?: 'edit' | 'playtest';
      duration?: number;
      fadeTime?: number;
      weight?: number;
      speed?: number;
      looped?: boolean;
      priority?: string;
      target?: string;
    }
  ) {
    if (!animationPath || !rigPath) {
      throw new Error('animationPath and rigPath are required for preview_animation');
    }

    const { target, mode: requestedMode, ...previewOptions } = options ?? {};
    const mode = requestedMode ?? 'edit';
    const payload = { animationPath, rigPath, ...previewOptions, mode };
    const requestTarget = mode === 'playtest' ? this.normalizePlaytestPreviewTarget(target) : undefined;

    const response = requestTarget !== undefined
      ? await this.client.request('/api/preview-animation', payload, requestTarget)
      : await this.client.request('/api/preview-animation', payload);
    return { content: [{ type: 'text', text: JSON.stringify(response) }] };
  }

  async stopAnimationPreview(previewId?: string, fadeTime?: number, target?: string) {
    const response = await this.client.request('/api/stop-animation-preview', {
      previewId,
      fadeTime,
    }, target ?? 'edit');
    return { content: [{ type: 'text', text: JSON.stringify(response) }] };
  }
```

- [ ] **Step 3: Add HTTP tool handlers**

In `packages/core/src/http-server.ts`, add these entries to `TOOL_HANDLERS` near the other tool mappings:

```ts
  create_animation: (tools, body) => tools.createAnimation(body.parentPath, body.name, body.animationId),
  list_animations: (tools, body) => tools.listAnimations(body.rootPath, body.maxResults),
  bind_animation: (tools, body) => tools.bindAnimation(body.animationPath, body.rigPath, body.createAnimator),
  validate_animation_rig: (tools, body) => tools.validateAnimationRig(body.rigPath, body.animationPath),
  preview_animation: (tools, body) => tools.previewAnimation(body.animationPath, body.rigPath, {
    mode: body.mode,
    duration: body.duration,
    fadeTime: body.fadeTime,
    weight: body.weight,
    speed: body.speed,
    looped: body.looped,
    priority: body.priority,
    target: body.target,
  }),
  stop_animation_preview: (tools, body) => tools.stopAnimationPreview(body.previewId, body.fadeTime, body.target),
```

- [ ] **Step 4: Run the animation core tests and verify green**

Run:

```bash
npm test -w packages/core -- animation-tools
```

Expected: PASS.

- [ ] **Step 5: Run schema compatibility tests**

Run:

```bash
npm test -w packages/core -- tool-schema
```

Expected: PASS. This confirms every array schema still declares `items`; these animation schemas should not add itemless arrays.

- [ ] **Step 6: Commit core MCP surface**

```bash
git add packages/core/src/tools/definitions.ts packages/core/src/tools/index.ts packages/core/src/http-server.ts
git commit -m "feat(core): add animation workflow tool surface"
```

---

### Task 3: Add Studio Plugin Animation Handlers

**Files:**
- Create: `studio-plugin/src/modules/handlers/AnimationHandlers.ts`
- Modify: `studio-plugin/src/modules/Communication.ts`

- [ ] **Step 1: Write the Studio handler module**

Create `studio-plugin/src/modules/handlers/AnimationHandlers.ts`:

```ts
import { HttpService } from "@rbxts/services";
import Utils from "../Utils";
import Recording from "../Recording";

const { getInstancePath, getInstanceByPath } = Utils;
const { beginRecording, finishRecording } = Recording;

type ResolveResult = {
	target?: Instance;
	owner?: Humanoid | AnimationController;
	animator?: Animator;
	createdAnimator: boolean;
	issues: string[];
	warnings: string[];
	motor6DCount: number;
};

type PreviewRecord = {
	track: AnimationTrack;
	animator: Animator;
	mode: string;
	stopped: boolean;
	fadeTime: number;
};

const activePreviews = new Map<string, PreviewRecord>();

function normalizeAnimationId(animationId: unknown): string | undefined {
	if (animationId === undefined) return undefined;

	const raw = tostring(animationId).gsub("^%s+", "")[0].gsub("%s+$", "")[0];
	if (raw === "") return undefined;

	const [digitsOnly] = raw.match("^(%d+)$") as LuaTuple<[string?]>;
	if (digitsOnly !== undefined) {
		return `rbxassetid://${digitsOnly}`;
	}

	return raw;
}

function readPositiveNumber(value: unknown, fallback: number, max?: number): number {
	if (typeIs(value, "number") && value > 0) {
		return max !== undefined ? math.min(value, max) : value;
	}
	return fallback;
}

function getAnimation(animationPath: string): LuaTuple<[Animation | undefined, string | undefined]> {
	if (!animationPath) {
		return [undefined, "Animation path is required"] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
	}

	const instance = getInstanceByPath(animationPath);
	if (!instance) {
		return [undefined, `Animation not found: ${animationPath}`] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
	}

	if (!instance.IsA("Animation")) {
		return [undefined, `Instance is not an Animation: ${animationPath}`] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
	}

	return [instance as Animation, undefined] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
}

function findFirstDescendantWhichIsA(root: Instance, className: string): Instance | undefined {
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA(className as keyof Instances)) {
			return descendant;
		}
	}
	return undefined;
}

function countMotor6D(root: Instance): number {
	let count = 0;
	if (root.IsA("Motor6D")) count++;
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA("Motor6D")) count++;
	}
	return count;
}

function isUnderWorkspace(instance: Instance): boolean {
	return instance === game.Workspace || instance.IsDescendantOf(game.Workspace);
}

function resolveAnimator(rigPath: string, createAnimator: boolean): ResolveResult {
	const issues: string[] = [];
	const warnings: string[] = [];
	const target = getInstanceByPath(rigPath);

	if (!target) {
		return {
			createdAnimator: false,
			issues: [`Rig target not found: ${rigPath}`],
			warnings,
			motor6DCount: 0,
		};
	}

	let owner: Humanoid | AnimationController | undefined;
	let animator: Animator | undefined;

	if (target.IsA("Animator")) {
		animator = target as Animator;
		const parent = target.Parent;
		if (parent && (parent.IsA("Humanoid") || parent.IsA("AnimationController"))) {
			owner = parent as Humanoid | AnimationController;
		}
	} else if (target.IsA("Humanoid") || target.IsA("AnimationController")) {
		owner = target as Humanoid | AnimationController;
		animator = target.FindFirstChildOfClass("Animator") as Animator | undefined;
	} else {
		const humanoid = target.IsA("Model")
			? findFirstDescendantWhichIsA(target, "Humanoid") as Humanoid | undefined
			: undefined;
		const controller = target.IsA("Model")
			? findFirstDescendantWhichIsA(target, "AnimationController") as AnimationController | undefined
			: undefined;
		const existingAnimator = findFirstDescendantWhichIsA(target, "Animator") as Animator | undefined;

		if (humanoid) {
			owner = humanoid;
			animator = humanoid.FindFirstChildOfClass("Animator") as Animator | undefined;
		} else if (controller) {
			owner = controller;
			animator = controller.FindFirstChildOfClass("Animator") as Animator | undefined;
		} else if (existingAnimator) {
			animator = existingAnimator;
			const parent = existingAnimator.Parent;
			if (parent && (parent.IsA("Humanoid") || parent.IsA("AnimationController"))) {
				owner = parent as Humanoid | AnimationController;
			}
		}
	}

	if (!owner && !animator) {
		issues.push("No Humanoid, AnimationController, or Animator found under rig");
	}

	let createdAnimator = false;
	if (!animator && owner) {
		if (createAnimator) {
			animator = new Instance("Animator");
			animator.Parent = owner;
			createdAnimator = true;
		} else {
			warnings.push("Animator missing; call bind_animation with createAnimator true to create one");
		}
	}

	const motorRoot = target.IsA("Animator") && target.Parent ? target.Parent : target;
	const motor6DCount = countMotor6D(motorRoot);
	if (motor6DCount === 0) {
		warnings.push("No Motor6D joints found; animation may not visibly affect this rig");
	}

	return {
		target,
		owner,
		animator,
		createdAnimator,
		issues,
		warnings,
		motor6DCount,
	};
}

function createAnimation(requestData: Record<string, unknown>) {
	const parentPath = requestData.parentPath as string;
	const name = (requestData.name as string) ?? "Animation";
	const normalizedAnimationId = normalizeAnimationId(requestData.animationId);

	if (!parentPath) {
		return { error: "parentPath is required" };
	}

	const parent = getInstanceByPath(parentPath);
	if (!parent) {
		return { error: `Parent instance not found: ${parentPath}` };
	}

	const recordingId = beginRecording(`Create Animation ${name}`);
	const [success, result] = pcall(() => {
		const animation = new Instance("Animation");
		animation.Name = name;
		if (normalizedAnimationId !== undefined) {
			animation.AnimationId = normalizedAnimationId;
		}
		animation.Parent = parent;

		return {
			success: true,
			animationPath: getInstancePath(animation),
			name: animation.Name,
			animationId: animation.AnimationId,
			message: "Animation created successfully",
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to create animation: ${result}` };
}

function listAnimations(requestData: Record<string, unknown>) {
	const rootPath = (requestData.rootPath as string) ?? "game";
	const maxResults = readPositiveNumber(requestData.maxResults, 100);
	const root = getInstanceByPath(rootPath);

	if (!root) {
		return { error: `Root instance not found: ${rootPath}` };
	}

	const animations: Record<string, unknown>[] = [];
	const animators: Record<string, unknown>[] = [];
	const humanoids: Record<string, unknown>[] = [];
	const animationControllers: Record<string, unknown>[] = [];
	let total = 0;
	let truncated = false;

	function pushResult(list: Record<string, unknown>[], value: Record<string, unknown>) {
		if (total >= maxResults) {
			truncated = true;
			return;
		}
		list.push(value);
		total++;
	}

	function scan(instance: Instance) {
		if (truncated) return;

		if (instance.IsA("Animation")) {
			const animation = instance as Animation;
			pushResult(animations, {
				name: animation.Name,
				path: getInstancePath(animation),
				animationId: tostring(animation.AnimationId),
			});
		} else if (instance.IsA("Animator")) {
			pushResult(animators, {
				name: instance.Name,
				path: getInstancePath(instance),
				parent: instance.Parent ? getInstancePath(instance.Parent) : undefined,
			});
		} else if (instance.IsA("Humanoid")) {
			pushResult(humanoids, {
				name: instance.Name,
				path: getInstancePath(instance),
				hasAnimator: instance.FindFirstChildOfClass("Animator") !== undefined,
			});
		} else if (instance.IsA("AnimationController")) {
			pushResult(animationControllers, {
				name: instance.Name,
				path: getInstancePath(instance),
				hasAnimator: instance.FindFirstChildOfClass("Animator") !== undefined,
			});
		}

		for (const child of instance.GetChildren()) {
			if (truncated) return;
			scan(child);
		}
	}

	scan(root);

	return {
		success: true,
		rootPath,
		animations,
		animators,
		humanoids,
		animationControllers,
		count: total,
		truncated,
		nextHint: truncated ? "Call list_animations with a narrower rootPath or higher maxResults." : undefined,
	};
}

function bindAnimation(requestData: Record<string, unknown>) {
	const animationPath = requestData.animationPath as string;
	const rigPath = requestData.rigPath as string;
	const createAnimatorFlag = requestData.createAnimator !== false;

	const [animation, animationError] = getAnimation(animationPath);
	if (!animation) {
		return { error: animationError };
	}

	if (!rigPath) {
		return { error: "rigPath is required" };
	}

	const recordingId = beginRecording(`Bind Animation ${animation.Name}`);
	const [success, result] = pcall(() => {
		const resolved = resolveAnimator(rigPath, createAnimatorFlag);
		if (resolved.issues.size() > 0) {
			return {
				success: false,
				error: resolved.issues[0],
				issues: resolved.issues,
				warnings: resolved.warnings,
			};
		}

		if (!resolved.animator) {
			return {
				success: false,
				error: "Animator missing and createAnimator is false",
				issues: ["Animator missing and createAnimator is false"],
				warnings: resolved.warnings,
			};
		}

		if (animation.AnimationId === "") {
			resolved.warnings.push("AnimationId is empty; preview_animation requires a valid AnimationId");
		}

		return {
			success: true,
			animationPath: getInstancePath(animation),
			rigPath,
			animatorPath: getInstancePath(resolved.animator),
			ownerPath: resolved.owner ? getInstancePath(resolved.owner) : undefined,
			createdAnimator: resolved.createdAnimator,
			motor6DCount: resolved.motor6DCount,
			warnings: resolved.warnings,
		};
	});

	finishRecording(recordingId, success && (result as Record<string, unknown>).success === true);
	if (success) return result;
	return { error: `Failed to bind animation: ${result}` };
}

function validateAnimationRig(requestData: Record<string, unknown>) {
	const rigPath = requestData.rigPath as string;
	const animationPath = requestData.animationPath as string | undefined;

	if (!rigPath) {
		return { error: "rigPath is required" };
	}

	const issues: string[] = [];
	const warnings: string[] = [];
	const resolved = resolveAnimator(rigPath, false);

	for (const issue of resolved.issues) issues.push(issue);
	for (const warning of resolved.warnings) warnings.push(warning);

	if (resolved.animator && !isUnderWorkspace(resolved.animator)) {
		issues.push("Animator must be under Workspace before LoadAnimation can run");
	}

	if (!resolved.animator && resolved.owner) {
		warnings.push("Animator is missing but bind_animation can create one");
	}

	let animationInfo: Record<string, unknown> | undefined;
	if (animationPath !== undefined && animationPath !== "") {
		const [animation, animationError] = getAnimation(animationPath);
		if (!animation) {
			issues.push(animationError ?? `Animation not found: ${animationPath}`);
		} else {
			if (animation.AnimationId === "") {
				issues.push("AnimationId is required before previewing");
			}
			animationInfo = {
				path: getInstancePath(animation),
				name: animation.Name,
				animationId: tostring(animation.AnimationId),
			};
		}
	}

	return {
		success: issues.size() === 0,
		issues,
		warnings,
		resolved: {
			targetPath: resolved.target ? getInstancePath(resolved.target) : undefined,
			ownerPath: resolved.owner ? getInstancePath(resolved.owner) : undefined,
			animatorPath: resolved.animator ? getInstancePath(resolved.animator) : undefined,
			motor6DCount: resolved.motor6DCount,
			animation: animationInfo,
		},
	};
}

function previewAnimation(requestData: Record<string, unknown>) {
	const animationPath = requestData.animationPath as string;
	const rigPath = requestData.rigPath as string;
	const mode = (requestData.mode as string) ?? "edit";
	const duration = readPositiveNumber(requestData.duration, 2, 10);
	const fadeTime = readPositiveNumber(requestData.fadeTime, 0.1, 5);
	const weight = readPositiveNumber(requestData.weight, 1);
	const speed = readPositiveNumber(requestData.speed, 1);
	const looped = (requestData.looped as boolean) ?? false;
	const priority = requestData.priority as string | undefined;

	const [animation, animationError] = getAnimation(animationPath);
	if (!animation) {
		return { error: animationError };
	}
	if (animation.AnimationId === "") {
		return { error: "AnimationId is required before previewing" };
	}
	if (!rigPath) {
		return { error: "rigPath is required" };
	}

	const resolved = resolveAnimator(rigPath, true);
	if (resolved.issues.size() > 0) {
		return { error: resolved.issues[0], issues: resolved.issues, warnings: resolved.warnings };
	}
	if (!resolved.animator) {
		return { error: "Animator not found" };
	}
	if (!isUnderWorkspace(resolved.animator)) {
		return { error: "Animator must be under Workspace before LoadAnimation can run" };
	}

	const [loadSuccess, trackOrError] = pcall(() => resolved.animator!.LoadAnimation(animation));
	if (!loadSuccess || !trackOrError) {
		return { error: `Failed to load animation: ${trackOrError}` };
	}

	const track = trackOrError as AnimationTrack;
	track.Looped = looped;
	if (priority !== undefined) {
		pcall(() => {
			const priorityEnum = (Enum.AnimationPriority as unknown as Record<string, Enum.AnimationPriority>)[priority];
			if (priorityEnum !== undefined) {
				track.Priority = priorityEnum;
			}
		});
	}

	const previewId = HttpService.GenerateGUID(false);
	const record: PreviewRecord = {
		track,
		animator: resolved.animator,
		mode,
		stopped: false,
		fadeTime,
	};
	activePreviews.set(previewId, record);

	const [playSuccess, playError] = pcall(() => {
		track.Play(fadeTime, weight, speed);
	});
	if (!playSuccess) {
		activePreviews.delete(previewId);
		return { error: `Failed to play animation: ${playError}` };
	}

	task.spawn(() => {
		const startedAt = tick();
		let lastStep = startedAt;

		while (!record.stopped && tick() - startedAt < duration) {
			if (mode === "edit") {
				const now = tick();
				const deltaTime = math.max(0, math.min(now - lastStep, 1 / 15));
				lastStep = now;
				pcall(() => {
					record.animator.StepAnimations(deltaTime);
				});
			}
			task.wait();
		}

		if (!record.stopped) {
			pcall(() => {
				record.track.Stop(record.fadeTime);
			});
			activePreviews.delete(previewId);
		}
	});

	return {
		success: true,
		previewId,
		animationPath: getInstancePath(animation),
		animatorPath: getInstancePath(resolved.animator),
		mode,
		trackLength: track.Length,
		isPlaying: track.IsPlaying,
		warnings: resolved.warnings,
	};
}

function stopAnimationPreview(requestData: Record<string, unknown>) {
	const previewId = requestData.previewId as string | undefined;
	const fadeTime = readPositiveNumber(requestData.fadeTime, 0.1, 5);
	const idsToStop: string[] = [];

	if (previewId !== undefined && previewId !== "") {
		idsToStop.push(previewId);
	} else {
		activePreviews.forEach((_record, id) => {
			idsToStop.push(id);
		});
	}

	const stopped: string[] = [];
	const missing: string[] = [];

	for (const id of idsToStop) {
		const record = activePreviews.get(id);
		if (!record) {
			missing.push(id);
			continue;
		}

		record.stopped = true;
		pcall(() => {
			record.track.Stop(fadeTime);
		});
		activePreviews.delete(id);
		stopped.push(id);
	}

	return {
		success: true,
		stoppedCount: stopped.size(),
		stopped,
		missing,
	};
}

export = {
	createAnimation,
	listAnimations,
	bindAnimation,
	validateAnimationRig,
	previewAnimation,
	stopAnimationPreview,
};
```

- [ ] **Step 2: Wire plugin routes**

In `studio-plugin/src/modules/Communication.ts`, add this import with the other handlers:

```ts
import AnimationHandlers from "./handlers/AnimationHandlers";
```

Add these route map entries after the build or asset routes:

```ts
	"/api/create-animation": AnimationHandlers.createAnimation,
	"/api/list-animations": AnimationHandlers.listAnimations,
	"/api/bind-animation": AnimationHandlers.bindAnimation,
	"/api/validate-animation-rig": AnimationHandlers.validateAnimationRig,
	"/api/preview-animation": AnimationHandlers.previewAnimation,
	"/api/stop-animation-preview": AnimationHandlers.stopAnimationPreview,
```

- [ ] **Step 3: Run the plugin build**

Run:

```bash
npm --prefix studio-plugin run build
```

Expected: PASS. If roblox-ts reports exact type errors, fix only the reported type/cast issue in `AnimationHandlers.ts` and rerun the same command.

- [ ] **Step 4: Commit plugin animation handlers**

```bash
git add studio-plugin/src/modules/handlers/AnimationHandlers.ts studio-plugin/src/modules/Communication.ts
git commit -m "feat(plugin): add animation workflow handlers"
```

---

### Task 4: Add README Animation Workflow Examples

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add an animation workflow section**

In `README.md`, after the "What Can You Do?" examples paragraph, add:

```md
### Animation workflow tools

The write-capable MCP server includes animation workflow helpers:

- `create_animation` creates an `Animation` instance and sets `AnimationId`.
- `list_animations` finds Animations, Animators, Humanoids, and AnimationControllers.
- `bind_animation` resolves or creates the `Animator` needed for playback.
- `validate_animation_rig` checks whether a rig and animation are ready to preview.
- `preview_animation` plays a short edit-mode preview by default, or a playtest preview with `mode: "playtest"` and an explicit `target` (`server` or `client-<number>`).
- `stop_animation_preview` stops active MCP-started previews. Pass `target` when stopping a playtest preview.

Example request sequence:

```text
create_animation(parentPath: "game.ReplicatedStorage", name: "Wave", animationId: 123456789)
bind_animation(animationPath: "game.ReplicatedStorage.Wave", rigPath: "game.Workspace.Dummy")
validate_animation_rig(rigPath: "game.Workspace.Dummy", animationPath: "game.ReplicatedStorage.Wave")
preview_animation(animationPath: "game.ReplicatedStorage.Wave", rigPath: "game.Workspace.Dummy", mode: "edit", duration: 2)
```
```

- [ ] **Step 2: Update inspector tool count and list**

In the Inspector Edition section, replace:

```md
**31 read-only tools:**
```

with:

```md
**33 read-only tools:**
```

Add `list_animations` and `validate_animation_rig` to that read-only tool name list.

- [ ] **Step 3: Update root feature count**

Near the bottom of `README.md`, replace:

```md
<!-- VERSION_LINE -->**v2.7.1** - 43 tools, inspector edition, monorepo architecture
```

with:

```md
<!-- VERSION_LINE -->**v2.7.1** - 70 tools, inspector edition, monorepo architecture
```

- [ ] **Step 4: Commit README update**

```bash
git add README.md
git commit -m "docs: document animation workflow tools"
```

---

### Task 5: Regenerate Plugin Artifacts

**Files:**
- Modify: `studio-plugin/MCPPlugin.rbxmx`
- Modify: `studio-plugin/MCPInspectorPlugin.rbxmx`

- [ ] **Step 1: Build both plugin artifacts through the existing script**

Run:

```bash
npm run build:plugin
npm run build:plugin:inspector
```

Expected: both commands exit 0 and update generated `.rbxmx` artifacts from `studio-plugin/src`.

- [ ] **Step 2: Check generated artifacts changed**

Run:

```bash
git status --short studio-plugin/MCPPlugin.rbxmx studio-plugin/MCPInspectorPlugin.rbxmx
```

Expected: both files are listed as modified. If only one file changed, inspect the build output and rerun the missing artifact command.

- [ ] **Step 3: Commit generated artifacts**

```bash
git add studio-plugin/MCPPlugin.rbxmx studio-plugin/MCPInspectorPlugin.rbxmx
git commit -m "build: rebuild plugin artifacts for animation tools"
```

---

### Task 6: Run Full Verification

**Files:**
- Verify all changed files.

- [ ] **Step 1: Run core test suite**

Run:

```bash
npm test -w packages/core
```

Expected: all Jest suites PASS.

- [ ] **Step 2: Run root typecheck**

Run:

```bash
npm run typecheck
```

Expected: exit 0.

- [ ] **Step 3: Run package builds**

Run:

```bash
npm run build
```

Expected: exit 0 for `packages/core`, `packages/robloxstudio-mcp`, and `packages/robloxstudio-mcp-inspector`.

- [ ] **Step 4: Run plugin artifact build again**

Run:

```bash
npm run build:plugin
npm run build:plugin:inspector
```

Expected: both commands exit 0.

- [ ] **Step 5: Confirm final worktree state**

Run:

```bash
git status --short
```

Expected: either clean, or only intended generated artifact timestamp/content changes from the final verification build. Commit any intended final generated changes with:

```bash
git add studio-plugin/MCPPlugin.rbxmx studio-plugin/MCPInspectorPlugin.rbxmx
git commit -m "build: refresh plugin artifacts after verification"
```

Do not create an empty commit when `git status --short` is clean.

---

## Manual Studio Smoke Test

Run this after automated verification when Roblox Studio is available:

1. Install or reload the generated plugin.
2. Open a place containing a Workspace rig with a `Humanoid` or `AnimationController`.
3. Connect the MCP server.
4. Call `create_animation` under `game.ReplicatedStorage` with a valid owned/test animation asset ID.
5. Call `bind_animation` for the Workspace rig.
6. Call `validate_animation_rig` and confirm `issues` is empty.
7. Call `preview_animation` with `mode: "edit"` and `duration: 2`.
8. Call `stop_animation_preview`.
9. Start playtest and call `preview_animation` with `mode: "playtest"` and `target: "server"` or a connected `client-1`.

Expected: edit-mode preview starts without Studio output errors, stop is tolerated after the preview ends, and playtest preview returns either success or a specific target/rig/asset error.
