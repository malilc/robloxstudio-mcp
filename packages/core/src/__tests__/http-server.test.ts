import request from 'supertest';
import { createHttpServer, resolveToolHandler } from '../http-server.js';
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { RobloxStudioTools } from '../tools/index.js';
import { BridgeService } from '../bridge-service.js';
import { Application } from 'express';

describe('HTTP Server', () => {
  let app: Application & any;
  let bridge: BridgeService;
  let tools: RobloxStudioTools;

  beforeEach(() => {
    bridge = new BridgeService();
    tools = new RobloxStudioTools(bridge);
    app = createHttpServer(tools, bridge);
  });

  afterEach(() => {
    bridge.clearAllPendingRequests();
  });

  describe('Health Check', () => {
    test('should return health status', async () => {
      const response = await request(app)
        .get('/health')
        .expect(200);

      expect(response.body).toMatchObject({
        status: 'ok',
        service: 'robloxstudio-mcp',
        pluginConnected: false,
        mcpServerActive: false
      });
    });
  });

  describe('Plugin Connection Management', () => {
    test('should handle plugin ready notification', async () => {
      const response = await request(app)
        .post('/ready')
        .send({ instanceId: 'test-1', role: 'edit' })
        .expect(200);

      expect(response.body).toMatchObject({ success: true, assignedRole: 'edit' });
      expect(app.isPluginConnected()).toBe(true);
    });

    test('/ready returns fallback serverVersion without serverConfig', async () => {
      const response = await request(app)
        .post('/ready')
        .send({ instanceId: 'test-1', role: 'edit' })
        .expect(200);

      expect(response.body.serverVersion).toBe('0.0.0');
    });

    test('should handle plugin disconnect', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);
      expect(app.isPluginConnected()).toBe(true);

      const response = await request(app)
        .post('/disconnect')
        .send({ instanceId: 'test-1' })
        .expect(200);

      expect(response.body).toEqual({ success: true });
      expect(app.isPluginConnected()).toBe(false);
    });

    test('should clear pending requests on disconnect', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);

      const p1 = bridge.sendRequest('/api/test1', {});
      const p2 = bridge.sendRequest('/api/test2', {});
      p1.catch(() => {});
      p2.catch(() => {});

      expect(bridge.getPendingRequest()).toBeTruthy();

      await request(app).post('/disconnect').send({ instanceId: 'test-1' }).expect(200);

      expect(bridge.getPendingRequest()).toBeNull();
    });

    test('should detect stale instances', () => {
      bridge.registerInstance('stale-1', 'edit');
      expect(app.isPluginConnected()).toBe(true);

      bridge.unregisterInstance('stale-1');
      expect(app.isPluginConnected()).toBe(false);
    });

    test('should report pluginConnected=false when instance is stale (lastActivity old)', () => {
      bridge.registerInstance('stale-1', 'edit');
      expect(app.isPluginConnected()).toBe(true);

      // Make the instance look stale by stubbing Date.now
      const originalDateNow = Date.now;
      try {
        Date.now = jest.fn(() => originalDateNow() + 10000);
        expect(app.isPluginConnected()).toBe(false);
      } finally {
        Date.now = originalDateNow;
      }
    });

    test('/health should reflect stale state', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);

      const originalDateNow = Date.now;
      try {
        Date.now = jest.fn(() => originalDateNow() + 10000);
        const response = await request(app).get('/health').expect(200);
        expect(response.body.pluginConnected).toBe(false);
      } finally {
        Date.now = originalDateNow;
      }
    });

    test('/ready stores capability-aware plugin metadata', async () => {
      await request(app).post('/ready').send({
        instanceId: 'main-1',
        role: 'edit',
        pluginVersion: '2.7.1',
        protocolVersion: 1,
        buildHash: 'abc123',
        variant: 'main',
        capabilities: ['core.write.v1', 'animation.workflow.v1'],
        routes: ['/api/create-animation'],
        readOnly: false,
      }).expect(200);

      const health = await request(app).get('/health').expect(200);
      expect(health.body.instances[0]).toMatchObject({
        instanceId: 'main-1',
        role: 'edit',
        pluginVersion: '2.7.1',
        protocolVersion: 1,
        buildHash: 'abc123',
        variant: 'main',
        readOnly: false,
      });
      expect(health.body.instances[0].capabilities).toContain('animation.workflow.v1');
      expect(health.body.instances[0].routes).toContain('/api/create-animation');
    });

    test('/health reports duplicate diagnostics', async () => {
      await request(app).post('/ready').send({
        instanceId: 'main-1',
        role: 'edit',
        variant: 'main',
        protocolVersion: 1,
        capabilities: ['core.write.v1'],
      }).expect(200);
      await request(app).post('/ready').send({
        instanceId: 'main-2',
        role: 'edit',
        variant: 'main',
        protocolVersion: 1,
        capabilities: ['core.write.v1'],
      }).expect(200);

      const health = await request(app).get('/health').expect(200);
      expect(health.body.warnings).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'duplicate_plugin_instances' }),
      ]));
    });
  });

  describe('Polling Endpoint', () => {
    test('should return 503 when MCP server is not active', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);

      const response = await request(app)
        .get('/poll')
        .expect(503);

      expect(response.body).toMatchObject({
        error: 'MCP server not connected',
        pluginConnected: true,
        mcpConnected: false,
        request: null
      });
    });

    test('should return pending request when MCP is active', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);
      app.setMCPServerActive(true);

      const pendingRequest = bridge.sendRequest('/api/test', { data: 'test' });
      pendingRequest.catch(() => {});

      const response = await request(app)
        .get('/poll')
        .expect(200);

      expect(response.body).toMatchObject({
        request: {
          endpoint: '/api/test',
          data: { data: 'test' }
        },
        mcpConnected: true,
        pluginConnected: true
      });
      expect(response.body.requestId).toBeTruthy();
    });

    test('should return null request when no pending requests', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);
      app.setMCPServerActive(true);

      const response = await request(app)
        .get('/poll')
        .expect(200);

      expect(response.body).toMatchObject({
        request: null,
        mcpConnected: true,
        pluginConnected: true
      });
    });

    test('/poll reports server version and current diagnostics', async () => {
      app = createHttpServer(tools, bridge, undefined, {
        name: 'robloxstudio-mcp',
        version: '2.7.1',
        tools: [],
      });
      await request(app).post('/ready').send({
        instanceId: 'main-1',
        role: 'edit',
        variant: 'main',
        protocolVersion: 1,
        capabilities: ['core.write.v1'],
      }).expect(200);
      await request(app).post('/ready').send({
        instanceId: 'main-2',
        role: 'edit',
        variant: 'main',
        protocolVersion: 1,
        capabilities: ['core.write.v1'],
      }).expect(200);
      app.setMCPServerActive(true);

      const response = await request(app)
        .get('/poll?instanceId=main-1')
        .expect(200);

      expect(response.body.serverVersion).toBe('2.7.1');
      expect(response.body.diagnostics).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'duplicate_plugin_instances' }),
      ]));
      expect(response.body.warnings).toEqual(response.body.diagnostics);
    });
  });

  describe('Response Handling', () => {
    test('should handle successful response', async () => {
      const responseData = { result: 'success' };

      const requestPromise = bridge.sendRequest('/api/test', {});
      const pendingRequest = bridge.getPendingRequest();

      const response = await request(app)
        .post('/response')
        .send({
          requestId: pendingRequest!.requestId,
          response: responseData
        })
        .expect(200);

      expect(response.body).toEqual({ success: true });

      const result = await requestPromise;
      expect(result).toEqual(responseData);
    });

    test('should handle error response', async () => {
      const error = 'Test error message';

      const requestPromise = bridge.sendRequest('/api/test', {});
      requestPromise.catch(() => {});
      const pendingRequest = bridge.getPendingRequest();

      const response = await request(app)
        .post('/response')
        .send({
          requestId: pendingRequest!.requestId,
          error: error
        })
        .expect(200);

      expect(response.body).toEqual({ success: true });

      await expect(requestPromise).rejects.toEqual(error);
    });
  });

  describe('Proxy Endpoint', () => {
    test('/proxy rejects unsupported capability before queueing request', async () => {
      bridge.registerInstance('legacy-1', 'edit');
      const sendSpy = jest.spyOn(bridge, 'sendRequest').mockResolvedValue({ result: 'unexpected' });

      const response = await request(app)
        .post('/proxy')
        .send({
          endpoint: '/api/create-animation',
          data: {},
          target: 'edit',
          proxyInstanceId: 'proxy-1',
        })
        .expect(500);

      expect(response.body.error).toMatch(/does not support .*animation\.workflow\.v1/);
      expect(sendSpy).not.toHaveBeenCalled();
      expect(bridge.getPendingRequestCount()).toBe(0);
    });

    test('/proxy queues capable request for selected instance', async () => {
      bridge.registerInstance('main-1', 'edit', {
        variant: 'main',
        protocolVersion: 1,
        capabilities: ['core.write.v1', 'animation.workflow.v1'],
        routes: ['/api/create-animation'],
      });
      app.setMCPServerActive(true);

      const proxyPromise = request(app)
        .post('/proxy')
        .send({
          endpoint: '/api/create-animation',
          data: { name: 'Wave' },
          target: 'edit',
          proxyInstanceId: 'proxy-1',
        })
        .then(response => response);

      await new Promise(resolve => setImmediate(resolve));

      const poll = await request(app)
        .get('/poll?instanceId=main-1')
        .expect(200);

      expect(poll.body.request).toMatchObject({
        endpoint: '/api/create-animation',
        data: { name: 'Wave' },
      });

      await request(app)
        .post('/response')
        .send({ requestId: poll.body.requestId, response: { result: 'ok' } })
        .expect(200);

      await expect(proxyPromise).resolves.toMatchObject({
        status: 200,
        body: { response: { result: 'ok' } },
      });
    });

    test('/proxy rejects animation workflow write without core write before queueing request', async () => {
      bridge.registerInstance('inspector-1', 'edit', {
        variant: 'inspector',
        protocolVersion: 1,
        capabilities: ['animation.workflow.v1'],
        routes: ['/api/create-animation'],
        readOnly: true,
      });
      const sendSpy = jest.spyOn(bridge, 'sendRequest').mockResolvedValue({ result: 'unexpected' });

      const response = await request(app)
        .post('/proxy')
        .send({
          endpoint: '/api/create-animation',
          data: { parentPath: 'game.Workspace' },
          target: 'edit',
          proxyInstanceId: 'proxy-1',
        })
        .expect(500);

      expect(response.body.error).toMatch(/does not support core\.write\.v1/);
      expect(sendSpy).not.toHaveBeenCalled();
      expect(bridge.getPendingRequestCount()).toBe(0);
    });
  });

  describe('MCP Server State Management', () => {
    test('should track MCP server activity', async () => {
      app.setMCPServerActive(true);
      expect(app.isMCPServerActive()).toBe(true);

      app.trackMCPActivity();

      expect(app.isMCPServerActive()).toBe(true);
    });

    test('should timeout MCP server after inactivity', async () => {
      app.setMCPServerActive(true);
      expect(app.isMCPServerActive()).toBe(true);

      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + 31000);

      expect(app.isMCPServerActive()).toBe(false);

      Date.now = originalDateNow;
    });
  });

  describe('Status Endpoint', () => {
    test('should return current status', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);
      app.setMCPServerActive(true);

      const response = await request(app)
        .get('/status')
        .expect(200);

      expect(response.body).toMatchObject({
        pluginConnected: true,
        mcpServerActive: true
      });
      expect(response.body.lastMCPActivity).toBeGreaterThan(0);
      expect(response.body.uptime).toBeGreaterThan(0);
    });

    test('/status should reflect stale state', async () => {
      await request(app).post('/ready').send({ instanceId: 'test-1', role: 'edit' }).expect(200);

      const originalDateNow = Date.now;
      try {
        Date.now = jest.fn(() => originalDateNow() + 10000);
        const response = await request(app).get('/status').expect(200);
        expect(response.body.pluginConnected).toBe(false);
      } finally {
        Date.now = originalDateNow;
      }
    });
  });

  describe('resolveToolHandler', () => {
    test('returns handler for a known tool', () => {
      const handler = resolveToolHandler('get_place_info');
      expect(handler).toBeDefined();
      expect(typeof handler).toBe('function');
    });

    test('returns handler when name is in allowedTools', () => {
      const allowed = new Set(['get_place_info']);
      const handler = resolveToolHandler('get_place_info', allowed);
      expect(handler).toBeDefined();
      expect(typeof handler).toBe('function');
    });

    test('throws McpError with migration message for a removed tool', () => {
      let caught: McpError | undefined;
      try {
        resolveToolHandler('get_script_analysis');
      } catch (e) {
        caught = e as McpError;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe(ErrorCode.MethodNotFound);
      expect(caught!.message).toMatch(/removed in v2\.7\.0/);
      expect(caught!.message).toMatch(/grep_scripts/);
    });

    test('throws "Unknown tool" McpError for a genuinely unknown name', () => {
      let caught: McpError | undefined;
      try {
        resolveToolHandler('totally_fake_xyz');
      } catch (e) {
        caught = e as McpError;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe(ErrorCode.MethodNotFound);
      expect(caught!.message).toMatch(/Unknown tool: totally_fake_xyz/);
    });

    test('respects allowedTools restriction (treats out-of-allowlist as unknown)', () => {
      const allowed = new Set(['get_place_info']);
      let caught: McpError | undefined;
      try {
        resolveToolHandler('get_services', allowed);
      } catch (e) {
        caught = e as McpError;
      }
      expect(caught).toBeDefined();
      expect(caught!.message).toMatch(/Unknown tool: get_services/);
    });

    test('allowedTools restriction also surfaces removed-tool message', () => {
      const allowed = new Set(['get_place_info']);
      let caught: McpError | undefined;
      try {
        resolveToolHandler('get_script_analysis', allowed);
      } catch (e) {
        caught = e as McpError;
      }
      expect(caught).toBeDefined();
      expect(caught!.message).toMatch(/removed in v2\.7\.0/);
    });
  });
});
