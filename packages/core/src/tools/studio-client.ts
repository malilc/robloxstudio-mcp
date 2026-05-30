import { BridgeService } from '../bridge-service.js';
import { checkPluginHealth, PluginStatus } from '../plugin-health.js';
import { requiredCapabilitiesForEndpoint } from '../plugin-capabilities.js';

export class StudioHttpClient {
  private bridge: BridgeService;

  constructor(bridge: BridgeService) {
    this.bridge = bridge;
  }

  async request(endpoint: string, data: any, target = 'edit', targetInstanceIdOverride?: string): Promise<any> {
    const isLocalBridge = this.bridge.isLocal();

    if (isLocalBridge) {
      const health = checkPluginHealth(this.bridge, target);

      if (health.status === PluginStatus.NOT_CONNECTED) {
        throw new Error(
          'Studio plugin not connected. Open Roblox Studio and ensure the MCP plugin shows "Connected" in the toolbar (enable HTTP requests in Game Settings > Security if needed).'
        );
      }
      if (health.status === PluginStatus.STALE) {
        throw new Error(
          `Studio plugin became unresponsive (last poll ${health.msSinceLastActivity!}ms ago). Verify Studio is not frozen, check the plugin toolbar status, and try reactivating the plugin.`
        );
      }
    }

    const required = requiredCapabilitiesForEndpoint(endpoint);
    const selection = isLocalBridge
      ? this.bridge.selectInstanceForRequest(target, required)
      : {};
    if (selection.error) throw new Error(selection.error);

    try {
      const targetInstanceId =
        targetInstanceIdOverride ?? (required.length > 0 || selection.instance?.variant !== 'legacy'
          ? selection.instance?.instanceId
          : undefined);
      const response = isLocalBridge
        ? await this.bridge.sendRequest(endpoint, data, target, targetInstanceId)
        : arguments.length >= 4
          ? await this.bridge.sendRequest(endpoint, data, target, targetInstanceIdOverride)
          : await this.bridge.sendRequest(endpoint, data, target);
      if (response && typeof response.error === 'string' && response.error.startsWith('Unknown endpoint:')) {
        throw new Error(`Studio plugin target "${target}" does not support route "${endpoint}". Restart Studio and install the latest MCP plugin artifact.`);
      }
      return response;
    } catch (error) {
      if (error instanceof Error && /^(Proxy r|R)equest timeout$/.test(error.message)) {
        throw new Error(
          `Studio plugin handler timed out after 30s on endpoint "${endpoint}". The operation may be too large or Studio is processing. Try a narrower scope (e.g., specific path instead of full tree).`
        );
      }
      throw error;
    }
  }
}
