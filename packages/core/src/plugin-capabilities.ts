import type { PluginInstance } from './bridge-service.js';
import { TOOL_DEFINITIONS } from './tools/definitions.js';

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
  '/api/capture-animation-frames': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/evaluate-animation': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/stop-animation-preview': [CAPABILITIES.ANIMATION_WORKFLOW],
  '/api/analyze-animation-rig': [CAPABILITIES.RIG_ANALYSIS],
  '/api/create-keyframe-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/get-keyframe-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/set-keyframe-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/add-animation-keyframe': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/update-animation-keyframe': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/remove-animation-keyframe': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/add-animation-pose': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/update-animation-pose': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/remove-animation-pose': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/export-animation-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/import-animation-sequence': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/create-animation-template': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/bake-keyframe-sequence-to-animation': [CAPABILITIES.ANIMATION_AUTHORING],
  '/api/wait-for-playtest-targets': [CAPABILITIES.PLAYTEST_ORCHESTRATION],
};

const ENDPOINT_TO_TOOL_NAME: Record<string, string> = {
  '/api/file-tree': 'get_file_tree',
  '/api/search-files': 'search_files',
  '/api/place-info': 'get_place_info',
  '/api/services': 'get_services',
  '/api/search-objects': 'search_objects',
  '/api/instance-properties': 'get_instance_properties',
  '/api/instance-children': 'get_instance_children',
  '/api/search-by-property': 'search_by_property',
  '/api/class-info': 'get_class_info',
  '/api/project-structure': 'get_project_structure',
  '/api/set-property': 'set_property',
  '/api/set-properties': 'set_properties',
  '/api/mass-set-property': 'mass_set_property',
  '/api/mass-get-property': 'mass_get_property',
  '/api/create-object': 'create_object',
  '/api/mass-create-objects': 'mass_create_objects',
  '/api/delete-object': 'delete_object',
  '/api/smart-duplicate': 'smart_duplicate',
  '/api/mass-duplicate': 'mass_duplicate',
  '/api/get-script-source': 'get_script_source',
  '/api/set-script-source': 'set_script_source',
  '/api/edit-script-lines': 'edit_script_lines',
  '/api/insert-script-lines': 'insert_script_lines',
  '/api/delete-script-lines': 'delete_script_lines',
  '/api/grep-scripts': 'grep_scripts',
  '/api/set-attribute': 'set_attribute',
  '/api/get-attributes': 'get_attributes',
  '/api/delete-attribute': 'delete_attribute',
  '/api/get-tags': 'get_tags',
  '/api/add-tag': 'add_tag',
  '/api/remove-tag': 'remove_tag',
  '/api/get-tagged': 'get_tagged',
  '/api/get-selection': 'get_selection',
  '/api/execute-luau': 'execute_luau',
  '/api/start-playtest': 'start_playtest',
  '/api/wait-for-playtest-targets': 'wait_for_playtest_targets',
  '/api/get-playtest-targets': 'get_playtest_targets',
  '/api/stop-playtest': 'stop_playtest',
  '/api/get-playtest-output': 'get_playtest_output',
  '/api/undo': 'undo',
  '/api/redo': 'redo',
  '/api/export-build': 'export_build',
  '/api/create-build': 'create_build',
  '/api/generate-build': 'generate_build',
  '/api/import-build': 'import_build',
  '/api/search-materials': 'search_materials',
  '/api/import-scene': 'import_scene',
  '/api/create-animation': 'create_animation',
  '/api/list-animations': 'list_animations',
  '/api/bind-animation': 'bind_animation',
  '/api/validate-animation-rig': 'validate_animation_rig',
  '/api/analyze-animation-rig': 'analyze_animation_rig',
  '/api/preview-animation': 'preview_animation',
  '/api/capture-animation-frames': 'capture_animation_frames',
  '/api/evaluate-animation': 'evaluate_animation',
  '/api/stop-animation-preview': 'stop_animation_preview',
  '/api/create-keyframe-sequence': 'create_keyframe_sequence',
  '/api/get-keyframe-sequence': 'get_keyframe_sequence',
  '/api/set-keyframe-sequence': 'set_keyframe_sequence',
  '/api/add-animation-keyframe': 'add_animation_keyframe',
  '/api/update-animation-keyframe': 'update_animation_keyframe',
  '/api/remove-animation-keyframe': 'remove_animation_keyframe',
  '/api/add-animation-pose': 'add_animation_pose',
  '/api/update-animation-pose': 'update_animation_pose',
  '/api/remove-animation-pose': 'remove_animation_pose',
  '/api/export-animation-sequence': 'export_animation_sequence',
  '/api/import-animation-sequence': 'import_animation_sequence',
  '/api/create-animation-template': 'create_animation_template',
  '/api/bake-keyframe-sequence-to-animation': 'bake_keyframe_sequence_to_animation',
  '/api/insert-asset': 'insert_asset',
  '/api/preview-asset': 'preview_asset',
  '/api/upload-asset': 'upload_asset',
  '/api/capture-screenshot': 'capture_screenshot',
  '/api/simulate-mouse-input': 'simulate_mouse_input',
  '/api/simulate-keyboard-input': 'simulate_keyboard_input',
  '/api/character-navigation': 'character_navigation',
  '/api/clone-object': 'clone_object',
  '/api/get-descendants': 'get_descendants',
  '/api/compare-instances': 'compare_instances',
  '/api/get-output-log': 'get_output_log',
  '/api/bulk-set-attributes': 'bulk_set_attributes',
  '/api/find-and-replace-in-scripts': 'find_and_replace_in_scripts',
};

const TOOL_CATEGORY_BY_NAME = new Map(TOOL_DEFINITIONS.map(tool => [tool.name, tool.category]));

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
  const capabilities = new Set<string>();
  const toolName = ENDPOINT_TO_TOOL_NAME[endpoint];
  if (toolName && TOOL_CATEGORY_BY_NAME.get(toolName) === 'write') {
    capabilities.add(CAPABILITIES.CORE_WRITE);
  }
  for (const capability of ENDPOINT_CAPABILITIES[endpoint] ?? []) {
    capabilities.add(capability);
  }
  return [...capabilities];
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
