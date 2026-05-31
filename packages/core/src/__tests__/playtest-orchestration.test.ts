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

function readToolJson(result: any) {
  return JSON.parse(result.content[0].text);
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
    await (tools as any).startPlaytest('run', 2, { waitForTargets: false, timeout: 20 });
    expect(sendRequest).toHaveBeenCalledWith('/api/start-playtest', {
      mode: 'run',
      numPlayers: 2,
      waitForTargets: false,
      timeout: 20,
    }, 'edit');
  });

  test('waitForPlaytestTargets validates targets', async () => {
    const { tools } = createTools();
    await expect((tools as any).waitForPlaytestTargets(['edit'], 1)).rejects.toThrow(/server or client-<number>/);
  });

  test('waitForPlaytestTargets returns responsive registry targets', async () => {
    const { bridge, sendRequest, tools } = createTools();
    bridge.registerInstance('server-1', 'server', { variant: 'main', pluginVersion: '2.7.1' });
    bridge.registerInstance('client-1', 'client', { variant: 'main', pluginVersion: '2.7.1' });

    const result = readToolJson(await (tools as any).waitForPlaytestTargets(['server', 'client-1'], 1));

    expect(sendRequest).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      requestedTargets: ['server', 'client-1'],
      count: 2,
      timeout: 1,
    });
    expect(result.targets.map((target: any) => target.role).sort()).toEqual(['client-1', 'server']);
  });

  test('waitForPlaytestTargets rejects when targets are missing before timeout', async () => {
    const { tools } = createTools();
    await expect((tools as any).waitForPlaytestTargets(['server'], 0.01))
      .rejects.toThrow(/Timed out waiting for playtest targets: server/);
  });

  test('waitForPlaytestTargets resolves after delayed target registration', async () => {
    const { bridge, tools } = createTools();
    const waitPromise = (tools as any).waitForPlaytestTargets(['server'], 1);

    setTimeout(() => {
      bridge.registerInstance('server-1', 'server', { variant: 'main' });
    }, 10);

    const result = readToolJson(await waitPromise);

    expect(result).toMatchObject({
      success: true,
      requestedTargets: ['server'],
      count: 1,
      timeout: 1,
    });
    expect(result.targets.map((target: any) => target.role)).toEqual(['server']);
  });

  test('startPlaytest returns start errors without waiting', async () => {
    const { sendRequest, tools } = createTools();
    sendRequest.mockResolvedValueOnce({ error: 'A test is already running' });

    const result = readToolJson(await (tools as any).startPlaytest('run', 1, { waitForTargets: true, timeout: 0.01 }));

    expect(result).toEqual({ error: 'A test is already running' });
  });

  test('startPlaytest waits for expected server and clients', async () => {
    const { bridge, tools } = createTools();
    bridge.registerInstance('server-1', 'server', { variant: 'main' });
    bridge.registerInstance('client-1', 'client', { variant: 'main' });
    bridge.registerInstance('client-2', 'client', { variant: 'main' });

    const result = readToolJson(await (tools as any).startPlaytest('run', 2, { waitForTargets: true, timeout: 1 }));

    expect(result).toMatchObject({
      success: true,
      wait: {
        success: true,
        requestedTargets: ['server', 'client-1', 'client-2'],
        count: 3,
        timeout: 1,
      },
    });
    expect(result.wait.targets.map((target: any) => target.role).sort()).toEqual(['client-1', 'client-2', 'server']);
  });

  test('startPlaytest waits only for server in play mode', async () => {
    const { bridge, tools } = createTools();
    bridge.registerInstance('server-1', 'server', { variant: 'main' });

    const result = readToolJson(await (tools as any).startPlaytest('play', 2, { waitForTargets: true, timeout: 1 }));

    expect(result).toMatchObject({
      success: true,
      wait: {
        success: true,
        requestedTargets: ['server'],
        count: 1,
        timeout: 1,
      },
    });
    expect(result.wait.targets.map((target: any) => target.role)).toEqual(['server']);
  });

  test('stopPlaytest dispatches to responsive playtest server and confirms edit state stopped', async () => {
    const { bridge, sendRequest, tools } = createTools();
    bridge.registerInstance('edit-1', 'edit', {
      variant: 'main',
      capabilities: ['core.write.v1'],
      routes: ['/api/get-playtest-output'],
    });
    bridge.registerInstance('server-1', 'server', {
      variant: 'main',
      capabilities: ['core.write.v1', 'playtest.orchestration.v1'],
      routes: ['/api/stop-playtest'],
    });
    sendRequest.mockImplementation(async (endpoint, _data, target) => {
      if (endpoint === '/api/stop-playtest' && target === 'server') {
        return { success: true, message: 'stopped on server' };
      }
      if (endpoint === '/api/get-playtest-output' && target === 'edit') {
        return { isRunning: false, output: [], outputCount: 0 };
      }
      throw new Error(`unexpected request ${target}:${endpoint}`);
    });

    const result = readToolJson(await (tools as any).stopPlaytest({ confirmTimeoutMs: 50, pollIntervalMs: 1 }));

    expect(sendRequest).toHaveBeenNthCalledWith(1, '/api/stop-playtest', {}, 'server');
    expect(result).toMatchObject({
      success: true,
      message: 'stopped on server',
      stopConfirmed: true,
      stopTarget: 'server',
    });
  });

  test('stopPlaytest reports failure when a successful stop response is not confirmed', async () => {
    const { bridge, sendRequest, tools } = createTools();
    bridge.registerInstance('edit-1', 'edit', {
      variant: 'main',
      capabilities: ['core.write.v1'],
      routes: ['/api/stop-playtest', '/api/get-playtest-output'],
    });
    sendRequest.mockImplementation(async (endpoint) => {
      if (endpoint === '/api/stop-playtest') {
        return { success: true, message: 'Playtest stop signal sent.' };
      }
      if (endpoint === '/api/get-playtest-output') {
        return { isRunning: true, output: [], outputCount: 0 };
      }
      throw new Error(`unexpected request ${endpoint}`);
    });

    const result = readToolJson(await (tools as any).stopPlaytest({ confirmTimeoutMs: 5, pollIntervalMs: 1 }));

    expect(result).toMatchObject({
      success: false,
      stopConfirmed: false,
      stopTarget: 'edit',
    });
    expect(result.error).toMatch(/still running/i);
  });
});
