import { v4 as uuidv4 } from 'uuid';
import type { PluginReadyMetadata } from './plugin-capabilities.js';

export interface PluginInstance extends PluginReadyMetadata {
  instanceId: string;
  role: string;
  lastActivity: number;
  connectedAt: number;
}

interface PendingRequest {
  id: string;
  endpoint: string;
  data: any;
  target: string;
  targetInstanceId?: string;
  timestamp: number;
  resolve: (value: any) => void;
  reject: (error: any) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

export interface DispatchSelection {
  instance?: PluginInstance;
  error?: string;
}

const STALE_INSTANCE_MS = 30000;

export class BridgeService {
  private pendingRequests: Map<string, PendingRequest> = new Map();
  private instances: Map<string, PluginInstance> = new Map();
  private nextClientIndex = 1;
  private requestTimeout = 30000;

  registerInstance(instanceId: string, role: string, metadata: PluginReadyMetadata = {}): string {
    let assignedRole = role;
    if (role === 'client') {
      assignedRole = `client-${this.nextClientIndex}`;
      this.nextClientIndex++;
    }

    this.instances.set(instanceId, {
      instanceId,
      role: assignedRole,
      lastActivity: Date.now(),
      connectedAt: Date.now(),
      pluginVersion: metadata.pluginVersion,
      buildHash: metadata.buildHash,
      capabilities: metadata.capabilities ?? [],
      routes: metadata.routes ?? [],
      variant: metadata.variant ?? 'legacy',
      protocolVersion: metadata.protocolVersion ?? 0,
      readOnly: metadata.readOnly ?? false,
    });

    return assignedRole;
  }

  unregisterInstance(instanceId: string) {
    this.instances.delete(instanceId);

    for (const [id, req] of this.pendingRequests.entries()) {
      if (req.targetInstanceId === instanceId) {
        clearTimeout(req.timeoutId);
        this.pendingRequests.delete(id);
        req.reject(new Error(`Target instance "${instanceId}" disconnected`));
        continue;
      }

      const targetRole = req.target;
      const hasHandler = Array.from(this.instances.values()).some(i => i.role === targetRole);
      if (!hasHandler) {
        clearTimeout(req.timeoutId);
        this.pendingRequests.delete(id);
        req.reject(new Error(`Target instance "${targetRole}" disconnected`));
      }
    }
  }

  getInstances(): PluginInstance[] {
    return Array.from(this.instances.values());
  }

  /**
   * True when this bridge owns the instance registry (primary mode).
   * False for proxies that forward to a primary — they have no local instance state.
   */
  isLocal(): boolean {
    return true;
  }

  getPendingRequestCount(): number {
    return this.pendingRequests.size;
  }

  selectInstanceForRequest(target: string, requiredCapabilities: string[] = [], endpoint?: string): DispatchSelection {
    const candidates = this.getInstances().filter(i => i.role === target);
    if (candidates.length === 0) return { error: `No connected plugin target: ${target}` };

    const responsive = candidates.filter(i => Date.now() - i.lastActivity < 5000);
    if (responsive.length === 0) return { error: `Studio plugin target "${target}" became unresponsive` };

    let capable = requiredCapabilities.length === 0
      ? responsive
      : responsive.filter(i => requiredCapabilities.every(cap => (i.capabilities ?? []).includes(cap)));

    if (capable.length === 0) {
      return { error: `Studio plugin target "${target}" does not support ${requiredCapabilities.join(', ')}` };
    }

    if (endpoint) {
      const routeCapable = capable.filter(i => {
        const routes = i.routes ?? [];
        return routes.length === 0 || routes.includes(endpoint);
      });

      if (routeCapable.length === 0) {
        return { error: `Studio plugin target "${target}" does not support route "${endpoint}". Restart Studio and install the latest MCP plugin artifact.` };
      }

      capable = routeCapable;
    }

    const main = capable.filter(i => (i.variant ?? 'legacy') === 'main' && i.readOnly !== true);
    const selectedPool = main.length > 0 ? main : capable;
    if (selectedPool.length > 1 && requiredCapabilities.some(cap => cap.includes('write') || cap.includes('animation') || cap.includes('playtest'))) {
      return { error: `Multiple capable plugin instances are connected for target "${target}". Disable duplicate plugins and reconnect.` };
    }

    return { instance: selectedPool[0] };
  }

  updateInstanceActivity(instanceId: string) {
    const inst = this.instances.get(instanceId);
    if (inst) {
      inst.lastActivity = Date.now();
    }
  }

  cleanupStaleInstances() {
    const now = Date.now();
    for (const [id, inst] of this.instances.entries()) {
      if (now - inst.lastActivity > STALE_INSTANCE_MS) {
        this.unregisterInstance(id);
      }
    }
  }

  async sendRequest(endpoint: string, data: any, target = 'edit', targetInstanceId?: string): Promise<any> {
    const requestId = uuidv4();

    return new Promise((resolve, reject) => {

      const timeoutId = setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          this.pendingRequests.delete(requestId);
          reject(new Error('Request timeout'));
        }
      }, this.requestTimeout);

      const request: PendingRequest = {
        id: requestId,
        endpoint,
        data,
        target,
        targetInstanceId,
        timestamp: Date.now(),
        resolve,
        reject,
        timeoutId
      };

      this.pendingRequests.set(requestId, request);
    });
  }

  getPendingRequest(callerRole = 'edit', callerInstanceId?: string): { requestId: string; request: { endpoint: string; data: any } } | null {

    let oldestRequest: PendingRequest | null = null;

    for (const request of this.pendingRequests.values()) {
      if (request.targetInstanceId !== undefined) {
        if (request.targetInstanceId !== callerInstanceId) continue;
      } else if (request.target !== callerRole) {
        continue;
      }
      if (!oldestRequest || request.timestamp < oldestRequest.timestamp) {
        oldestRequest = request;
      }
    }

    if (oldestRequest) {
      return {
        requestId: oldestRequest.id,
        request: {
          endpoint: oldestRequest.endpoint,
          data: oldestRequest.data
        }
      };
    }

    return null;
  }

  resolveRequest(requestId: string, response: any) {
    const request = this.pendingRequests.get(requestId);
    if (request) {
      clearTimeout(request.timeoutId);
      this.pendingRequests.delete(requestId);
      request.resolve(response);
    }
  }

  rejectRequest(requestId: string, error: any) {
    const request = this.pendingRequests.get(requestId);
    if (request) {
      clearTimeout(request.timeoutId);
      this.pendingRequests.delete(requestId);
      request.reject(error);
    }
  }

  cleanupOldRequests() {
    const now = Date.now();
    for (const [id, request] of this.pendingRequests.entries()) {
      if (now - request.timestamp > this.requestTimeout) {
        clearTimeout(request.timeoutId);
        this.pendingRequests.delete(id);
        request.reject(new Error('Request timeout'));
      }
    }
  }

  clearAllPendingRequests() {
    for (const [, request] of this.pendingRequests.entries()) {
      clearTimeout(request.timeoutId);
      request.reject(new Error('Connection closed'));
    }
    this.pendingRequests.clear();
  }
}
