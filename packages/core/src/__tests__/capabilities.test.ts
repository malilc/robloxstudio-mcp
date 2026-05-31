import {
  CAPABILITIES,
  diagnosePluginInstances,
  normalizeReadyPayload,
  requiredCapabilitiesForEndpoint,
} from '../plugin-capabilities.js';
import { BridgeService } from '../bridge-service.js';
import { TOOL_HANDLERS } from '../http-server.js';
import { TOOL_DEFINITIONS } from '../tools/definitions.js';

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

  test('normalizes malformed ready payloads to legacy defaults', () => {
    const payload = normalizeReadyPayload(null, '2.7.1');

    expect(payload).toMatchObject({
      instanceId: 'legacy',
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
    expect(requiredCapabilitiesForEndpoint('/api/get-playtest-targets')).toEqual([]);
  });

  test('write tool endpoints require core write capability', () => {
    expect(requiredCapabilitiesForEndpoint('/api/create-object')).toContain(CAPABILITIES.CORE_WRITE);
    expect(requiredCapabilitiesForEndpoint('/api/create-build')).toContain(CAPABILITIES.CORE_WRITE);
    expect(requiredCapabilitiesForEndpoint('/api/generate-build')).toContain(CAPABILITIES.CORE_WRITE);
    expect(requiredCapabilitiesForEndpoint('/api/upload-asset')).toContain(CAPABILITIES.CORE_WRITE);
    expect(requiredCapabilitiesForEndpoint('/api/start-playtest')).toContain(CAPABILITIES.CORE_WRITE);
    expect(requiredCapabilitiesForEndpoint('/api/stop-playtest')).toContain(CAPABILITIES.CORE_WRITE);
    expect(requiredCapabilitiesForEndpoint('/api/wait-for-playtest-targets')).toContain(CAPABILITIES.CORE_WRITE);
    expect(requiredCapabilitiesForEndpoint('/api/file-tree')).not.toContain(CAPABILITIES.CORE_WRITE);
  });

  test('all public write handler endpoints require core write capability', () => {
    const definitionsByName = new Map(TOOL_DEFINITIONS.map(tool => [tool.name, tool]));
    const missingCoreWrite = Object.keys(TOOL_HANDLERS)
      .filter(toolName => definitionsByName.get(toolName)?.category === 'write')
      .map(toolName => ({
        toolName,
        endpoint: `/api/${toolName.replaceAll('_', '-')}`,
      }))
      .filter(({ endpoint }) => !requiredCapabilitiesForEndpoint(endpoint).includes(CAPABILITIES.CORE_WRITE));

    expect(missingCoreWrite).toEqual([]);
  });

  test('animation workflow write endpoints require workflow and core write capabilities', () => {
    for (const endpoint of [
      '/api/create-animation',
      '/api/bind-animation',
      '/api/preview-animation',
      '/api/capture-animation-frames',
      '/api/evaluate-animation',
      '/api/stop-animation-preview',
    ]) {
      expect(requiredCapabilitiesForEndpoint(endpoint)).toEqual(expect.arrayContaining([
        CAPABILITIES.ANIMATION_WORKFLOW,
        CAPABILITIES.CORE_WRITE,
      ]));
    }
  });

  test('animation workflow read endpoints do not require core write capability', () => {
    const capabilities = requiredCapabilitiesForEndpoint('/api/list-animations');

    expect(capabilities).toContain(CAPABILITIES.ANIMATION_WORKFLOW);
    expect(capabilities).not.toContain(CAPABILITIES.CORE_WRITE);
  });

  test('read animation authoring endpoints do not require core write capability', () => {
    for (const endpoint of ['/api/get-keyframe-sequence', '/api/export-animation-sequence']) {
      const capabilities = requiredCapabilitiesForEndpoint(endpoint);

      expect(capabilities).toContain(CAPABILITIES.ANIMATION_AUTHORING);
      expect(capabilities).not.toContain(CAPABILITIES.CORE_WRITE);
    }
  });

  test('write animation authoring endpoints require authoring and core write capabilities', () => {
    for (const endpoint of ['/api/create-keyframe-sequence', '/api/set-keyframe-sequence', '/api/import-animation-sequence']) {
      const capabilities = requiredCapabilitiesForEndpoint(endpoint);

      expect(capabilities).toEqual(expect.arrayContaining([
        CAPABILITIES.ANIMATION_AUTHORING,
        CAPABILITIES.CORE_WRITE,
      ]));
    }
  });

  test('returns copies of endpoint capability requirements', () => {
    const capabilities = requiredCapabilitiesForEndpoint('/api/create-animation');
    capabilities.push('mutated.capability');

    expect(requiredCapabilitiesForEndpoint('/api/create-animation')).not.toContain('mutated.capability');
  });

  test('ignores metadata keys that would override protected instance fields', () => {
    const bridge = new BridgeService();
    const assignedRole = bridge.registerInstance('main-1', 'client', {
      instanceId: 'spoofed-id',
      role: 'spoofed-role',
      lastActivity: 0,
      connectedAt: 0,
      variant: 'main',
      capabilities: [CAPABILITIES.CORE_WRITE],
    } as any);

    const [instance] = bridge.getInstances();
    expect(assignedRole).toBe('client-1');
    expect(instance).toMatchObject({
      instanceId: 'main-1',
      role: 'client-1',
      variant: 'main',
      capabilities: [CAPABILITIES.CORE_WRITE],
    });
    expect(instance.lastActivity).toBeGreaterThan(0);
    expect(instance.connectedAt).toBeGreaterThan(0);
  });

  test('diagnoses duplicate plugin instances by role and variant', () => {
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
