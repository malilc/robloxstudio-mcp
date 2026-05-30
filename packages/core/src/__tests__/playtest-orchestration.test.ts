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
    }, 'edit');
  });

  test('waitForPlaytestTargets validates targets', async () => {
    const { tools } = createTools();
    await expect((tools as any).waitForPlaytestTargets(['edit'], 1)).rejects.toThrow(/server or client-<number>/);
  });
});
