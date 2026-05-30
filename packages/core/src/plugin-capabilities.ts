import type { PluginInstance } from './bridge-service.js';

export const CAPABILITIES = {
  CORE_READ: 'core.read.v1',
  CORE_WRITE: 'core.write.v1',
  DIAGNOSTICS: 'plugin.diagnostics.v1',
  ANIMATION_WORKFLOW: 'animation.workflow.v1',
  ANIMATION_AUTHORING: 'animation.authoring.v1',
  RIG_ANALYSIS: 'rig.analysis.v1',
  PLAYTEST_ORCHESTRATION: 'playtest.orchestration.v1',
  SMOKE_LIVE: 'smoke.live.v1',
} as const;

export type PluginVariant = 'main' | 'inspector' | 'legacy';

export interface PluginReadyMetadata {
  variant?: PluginVariant;
  pluginVersion?: string;
  protocolVersion?: number;
  buildHash?: string;
  capabilities?: string[];
  routes?: string[];
  readOnly?: boolean;
}

export interface NormalizedReadyPayload extends Required<Omit<PluginReadyMetadata, 'pluginVersion' | 'buildHash'>> {
  instanceId: string;
  requestedRole: string;
  pluginVersion?: string;
  buildHash?: string;
}

export interface PluginDiagnostic {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  instanceIds?: string[];
}

const ENDPOINT_CAPABILITIES: Record<string, readonly string[]> = {
  '/api/create-animation': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/list-animations': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/bind-animation': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/validate-animation-rig': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/preview-animation': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/stop-animation-preview': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/analyze-animation-rig': [CAPABILITIES.RIG_ANALYSIS],
  '/api/create-keyframe-sequence': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/get-keyframe-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/set-keyframe-sequence': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/add-animation-keyframe': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/update-animation-keyframe': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/remove-animation-keyframe': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/add-animation-pose': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/update-animation-pose': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/remove-animation-pose': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/export-animation-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/import-animation-sequence': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/create-animation-template': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/bake-keyframe-sequence-to-animation': [CAPABILITIES.CORE_WRITE, CAPABILITIES.ANIMATION_AUTHORING],
  '/api/wait-for-playtest-targets': [CAPABILITIES.PLAYTEST_ORCHESTRATION],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function normalizeReadyPayload(body: unknown, _serverVersion: string): NormalizedReadyPayload {
  const payload = isRecord(body) ? body : {};
  const variant = payload.variant === 'main' || payload.variant === 'inspector' ? payload.variant : 'legacy';
  return {
    instanceId: String(payload.instanceId ?? 'legacy'),
    requestedRole: String(payload.role ?? 'edit'),
    pluginVersion: typeof payload.pluginVersion === 'string' ? payload.pluginVersion : undefined,
    protocolVersion: typeof payload.protocolVersion === 'number' ? payload.protocolVersion : 0,
    buildHash: typeof payload.buildHash === 'string' ? payload.buildHash : undefined,
    variant,
    capabilities: Array.isArray(payload.capabilities) ? payload.capabilities.filter((v: unknown): v is string => typeof v === 'string') : [],
    routes: Array.isArray(payload.routes) ? payload.routes.filter((v: unknown): v is string => typeof v === 'string') : [],
    readOnly: payload.readOnly === true || variant === 'inspector',
  };
}

export function requiredCapabilitiesForEndpoint(endpoint: string): string[] {
  return [...(ENDPOINT_CAPABILITIES[endpoint] ?? [])];
}

export function diagnosePluginInstances(instances: PluginInstance[]): PluginDiagnostic[] {
  const diagnostics: PluginDiagnostic[] = [];
  const byRoleVariant = new Map<string, PluginInstance[]>();

  for (const inst of instances) {
    const variant = inst.variant ?? 'legacy';
    const key = `${inst.role}:${variant}`;
    const bucket = byRoleVariant.get(key) ?? [];
    bucket.push(inst);
    byRoleVariant.set(key, bucket);
  }

  for (const [key, bucket] of byRoleVariant) {
    if (bucket.length <= 1) continue;
    const [role, variant] = key.split(':');
    diagnostics.push({
      code: 'duplicate_plugin_instances',
      severity: variant === 'main' ? 'warning' : 'info',
      message: `Multiple ${variant} plugin instances are connected for role "${role}". Disable duplicate .rbxmx files and restart Studio if write tools behave inconsistently.`,
      instanceIds: bucket.map(i => i.instanceId),
    });
  }

  return diagnostics;
}
