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
