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
