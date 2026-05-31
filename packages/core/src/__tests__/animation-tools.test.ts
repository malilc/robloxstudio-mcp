import { BridgeService } from '../bridge-service.js';
import { resolveToolHandler } from '../http-server.js';
import { getReadOnlyTools, TOOL_DEFINITIONS } from '../tools/definitions.js';
import { RobloxStudioTools } from '../tools/index.js';

const animationToolNames = [
  'create_animation',
  'list_animations',
  'bind_animation',
  'validate_animation_rig',
  'analyze_animation_rig',
  'preview_animation',
  'capture_animation_frames',
  'evaluate_animation',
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
    expect(TOOL_DEFINITIONS).toHaveLength(88);
    expect(getReadOnlyTools()).toHaveLength(37);
  });

  test('registers the animation workflow tool set', () => {
    const byName = new Map(TOOL_DEFINITIONS.map(tool => [tool.name, tool]));

    for (const toolName of animationToolNames) {
      expect(byName.has(toolName)).toBe(true);
      expect(byName.get(toolName)?.inputSchema).toMatchObject({ type: 'object' });
    }
  });

  test('marks only list, validate, and analyze animation tools as read-only', () => {
    const categories = new Map(TOOL_DEFINITIONS.map(tool => [tool.name, tool.category]));

    expect(categories.get('create_animation')).toBe('write');
    expect(categories.get('list_animations')).toBe('read');
    expect(categories.get('bind_animation')).toBe('write');
    expect(categories.get('validate_animation_rig')).toBe('read');
    expect(categories.get('analyze_animation_rig')).toBe('read');
    expect(categories.get('preview_animation')).toBe('write');
    expect(categories.get('capture_animation_frames')).toBe('write');
    expect(categories.get('evaluate_animation')).toBe('write');
    expect(categories.get('stop_animation_preview')).toBe('write');
  });

  test('read-only tool list includes only non-mutating animation tools', () => {
    const readOnlyNames = getReadOnlyTools().map(tool => tool.name);

    expect(readOnlyNames).toContain('list_animations');
    expect(readOnlyNames).toContain('validate_animation_rig');
    expect(readOnlyNames).toContain('analyze_animation_rig');
    expect(readOnlyNames).not.toContain('create_animation');
    expect(readOnlyNames).not.toContain('bind_animation');
    expect(readOnlyNames).not.toContain('preview_animation');
    expect(readOnlyNames).not.toContain('capture_animation_frames');
    expect(readOnlyNames).not.toContain('evaluate_animation');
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

  test('analyzeAnimationRig validates rigPath', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (tools as any).analyzeAnimationRig('')))
      .rejects.toThrow('rigPath is required for analyze_animation_rig');
  });

  test('analyzeAnimationRig forwards optional sequencePath', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).analyzeAnimationRig('game.Workspace.Rig', 'game.ReplicatedStorage.Sequence');

    expect(sendRequest).toHaveBeenCalledWith('/api/analyze-animation-rig', {
      rigPath: 'game.Workspace.Rig',
      sequencePath: 'game.ReplicatedStorage.Sequence',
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

  test('captureAnimationFrames validates animationPath and rigPath', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (tools as any).captureAnimationFrames('', 'game.Workspace.Rig')))
      .rejects.toThrow('animationPath and rigPath are required for capture_animation_frames');
    await expect(Promise.resolve().then(() => (tools as any).captureAnimationFrames('game.ReplicatedStorage.Wave', '')))
      .rejects.toThrow('animationPath and rigPath are required for capture_animation_frames');
  });

  test('captureAnimationFrames forwards sampling options to edit context', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).captureAnimationFrames('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', {
      frameCount: 3,
      duration: 1,
      maxWidth: 320,
      maxHeight: 240,
    });

    expect(sendRequest).toHaveBeenCalledWith('/api/capture-animation-frames', {
      animationPath: 'game.ReplicatedStorage.Wave',
      rigPath: 'game.Workspace.Rig',
      frameCount: 3,
      duration: 1,
      maxWidth: 320,
      maxHeight: 240,
    }, 'edit');
  });

  test('captureAnimationFrames returns metadata plus PNG frame images', async () => {
    const rawPixel = Buffer.from([255, 0, 0, 255]).toString('base64');
    const { sendRequest, tools } = createToolsWithMockedBridge();
    sendRequest.mockResolvedValueOnce({
      success: true,
      frameCount: 1,
      frames: [{
        index: 0,
        timestamp: 0,
        width: 1,
        height: 1,
        data: rawPixel,
      }],
    });

    const result = await (tools as any).captureAnimationFrames('game.ReplicatedStorage.Wave', 'game.Workspace.Rig');
    const metadata = JSON.parse(result.content[0].text);

    expect(metadata).toMatchObject({ success: true, frameCount: 1 });
    expect(metadata.frames[0]).toMatchObject({ index: 0, timestamp: 0, width: 1, height: 1 });
    expect(metadata.frames[0]).not.toHaveProperty('data');
    expect(result.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(typeof result.content[1].data).toBe('string');
  });

  test('evaluateAnimation validates animationPath and rigPath', async () => {
    const { tools } = createToolsWithMockedBridge();

    await expect(Promise.resolve().then(() => (tools as any).evaluateAnimation('', 'game.Workspace.Rig')))
      .rejects.toThrow('animationPath and rigPath are required for evaluate_animation');
    await expect(Promise.resolve().then(() => (tools as any).evaluateAnimation('game.ReplicatedStorage.Wave', '')))
      .rejects.toThrow('animationPath and rigPath are required for evaluate_animation');
  });

  test('evaluateAnimation forwards expectations and sampling options to edit context', async () => {
    const { sendRequest, tools } = createToolsWithMockedBridge();

    await (tools as any).evaluateAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig', {
      expectedDescription: 'dance with raised arms',
      frameCount: 3,
      duration: 1,
    });

    expect(sendRequest).toHaveBeenCalledWith('/api/evaluate-animation', {
      animationPath: 'game.ReplicatedStorage.Wave',
      rigPath: 'game.Workspace.Rig',
      expectedDescription: 'dance with raised arms',
      frameCount: 3,
      duration: 1,
    }, 'edit');
  });

  test('evaluateAnimation returns structured checks plus PNG frame evidence', async () => {
    const rawPixel = Buffer.from([0, 255, 0, 255]).toString('base64');
    const { sendRequest, tools } = createToolsWithMockedBridge();
    sendRequest.mockResolvedValueOnce({
      success: true,
      status: 'warn',
      checks: [{ name: 'rig_loaded', status: 'pass' }],
      frames: [{
        index: 0,
        timestamp: 0,
        width: 1,
        height: 1,
        data: rawPixel,
      }],
    });

    const result = await (tools as any).evaluateAnimation('game.ReplicatedStorage.Wave', 'game.Workspace.Rig');
    const metadata = JSON.parse(result.content[0].text);

    expect(metadata).toMatchObject({ success: true, status: 'warn' });
    expect(metadata.checks).toEqual([{ name: 'rig_loaded', status: 'pass' }]);
    expect(metadata.frames[0]).toMatchObject({ index: 0, timestamp: 0, width: 1, height: 1 });
    expect(metadata.frames[0]).not.toHaveProperty('data');
    expect(result.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(typeof result.content[1].data).toBe('string');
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
