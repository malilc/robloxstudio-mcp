import {
  CAPABILITIES,
  diagnosePluginInstances,
  normalizeReadyPayload,
  requiredCapabilitiesForEndpoint,
} from '../plugin-capabilities.js';
import { BridgeService } from '../bridge-service.js';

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
  });

  test('diagnoses duplicate write-capable edit plugins', () => {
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
