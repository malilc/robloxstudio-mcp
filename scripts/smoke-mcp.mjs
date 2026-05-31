#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const DEFAULT_URL = 'http://localhost:58741';
const MIN_EXPECTED_TOOL_COUNT = 88;
const DEFAULT_TIMEOUT_MS = 10000;
const SUITE_ORDER = ['core', 'read', 'write-safe', 'animation', 'visual', 'playtest', 'assets', 'input'];
const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lq2uEwAAAABJRU5ErkJggg==';

function parseArgs(argv) {
  const options = {
    mode: 'dry-run',
    url: DEFAULT_URL,
    jsonPath: undefined,
    suites: ['core'],
    artifactDir: undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    keepFixtures: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];

    if (arg === '--mode') {
      if (!value) throw new Error('--mode requires a value');
      if (value !== 'dry-run' && value !== 'live') {
        throw new Error('--mode must be "dry-run" or "live"');
      }
      options.mode = value;
      i += 1;
    } else if (arg === '--url') {
      if (!value) throw new Error('--url requires a value');
      options.url = value;
      i += 1;
    } else if (arg === '--json') {
      if (!value) throw new Error('--json requires a value');
      options.jsonPath = value;
      i += 1;
    } else if (arg === '--suite') {
      if (!value) throw new Error('--suite requires a value');
      options.suites = parseSuites(value);
      i += 1;
    } else if (arg === '--artifacts') {
      if (!value) throw new Error('--artifacts requires a value');
      options.artifactDir = path.resolve(value);
      i += 1;
    } else if (arg === '--timeout') {
      if (!value) throw new Error('--timeout requires a value');
      const timeoutMs = Number(value);
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new Error('--timeout must be a positive number of milliseconds');
      }
      options.timeoutMs = Math.floor(timeoutMs);
      i += 1;
    } else if (arg === '--keep-fixtures') {
      options.keepFixtures = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function parseSuites(value) {
  const requested = value.split(',').map(suite => suite.trim()).filter(Boolean);
  const expanded = requested.includes('all') ? SUITE_ORDER : requested;
  const unknown = expanded.filter(suite => !SUITE_ORDER.includes(suite));
  if (unknown.length > 0) {
    throw new Error(`Unknown suite(s): ${unknown.join(', ')}`);
  }
  return [...new Set(expanded)];
}

function printHelp() {
  process.stdout.write(`Usage: node scripts/smoke-mcp.mjs [options]

Options:
  --mode dry-run|live      Smoke mode. Defaults to dry-run.
  --suite <list|all>       Comma-separated suites: ${SUITE_ORDER.join(', ')}. Defaults to core.
  --url <url>              Base MCP server URL. Defaults to ${DEFAULT_URL}.
  --json <path>            Write the structured report JSON to a file.
  --artifacts <dir>        Save visual/tool artifacts under this directory.
  --timeout <ms>           Per-tool timeout in milliseconds. Defaults to ${DEFAULT_TIMEOUT_MS}.
  --keep-fixtures          Leave live smoke fixtures in Studio for inspection.
  -h, --help               Show this help.
`);
}

function recordCheck(report, name, status = 'passed', details = {}) {
  const check = {
    name,
    suite: details.suite ?? 'core',
    status,
    success: status !== 'failed',
    ...details,
  };
  report.checks.push(check);
  return check;
}

function createReport(options) {
  return {
    mode: options.mode,
    url: options.url,
    suites: options.suites,
    artifactDir: options.artifactDir,
    timeoutMs: options.timeoutMs,
    keepFixtures: options.keepFixtures,
    startedAt: new Date().toISOString(),
    finishedAt: undefined,
    success: false,
    summary: {
      total: 0,
      passed: 0,
      failed: 0,
      blocked: 0,
      skipped: 0,
    },
    checks: [],
    cleanup: [],
    artifacts: [],
  };
}

function summarizeReport(report) {
  const summary = {
    total: report.checks.length,
    passed: 0,
    failed: 0,
    blocked: 0,
    skipped: 0,
  };

  for (const check of report.checks) {
    if (check.status === 'failed') summary.failed += 1;
    else if (check.status === 'blocked') summary.blocked += 1;
    else if (check.status === 'skipped') summary.skipped += 1;
    else summary.passed += 1;
  }

  report.summary = summary;
  report.success = summary.failed === 0 && report.cleanup.every(step => step.success !== false);
}

export function parseTextJsonToolResult(result) {
  const textItem = result?.content?.find((item) => item?.type === 'text' && typeof item.text === 'string');
  if (!textItem) {
    throw new Error('Tool result did not include text JSON content');
  }

  try {
    return JSON.parse(textItem.text);
  } catch (error) {
    throw new Error(`Tool result text was not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function mcpEndpointFromBaseUrl(url) {
  return `${url.replace(/\/mcp\/?$/, '').replace(/\/$/, '')}/mcp`;
}

function sanitizeName(value) {
  return String(value).replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'artifact';
}

function imageExtension(mimeType) {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/jpeg') return 'jpg';
  return 'bin';
}

async function writeToolArtifacts(report, suite, toolName, result) {
  if (!report.artifactDir) {
    recordCheck(report, `${sanitizeName(toolName)}-artifacts`, 'skipped', {
      suite,
      reason: 'No --artifacts directory was provided',
    });
    return;
  }

  const artifactBase = path.join(report.artifactDir, sanitizeName(suite), sanitizeName(toolName));
  await mkdir(artifactBase, { recursive: true });
  const artifacts = [];

  const textItem = result?.content?.find(item => item?.type === 'text' && typeof item.text === 'string');
  if (textItem) {
    const metadataPath = path.join(artifactBase, 'metadata.json');
    await writeFile(metadataPath, `${JSON.stringify(JSON.parse(textItem.text), null, 2)}\n`, 'utf8');
    artifacts.push({
      suite,
      tool: toolName,
      kind: 'metadata',
      path: metadataPath,
      bytes: Buffer.byteLength(textItem.text),
    });
  }

  let imageIndex = 0;
  for (const item of result?.content ?? []) {
    if (item?.type !== 'image' || typeof item.data !== 'string') continue;
    imageIndex += 1;
    const mimeType = item.mimeType ?? 'application/octet-stream';
    const imagePath = path.join(artifactBase, `frame-${String(imageIndex).padStart(2, '0')}.${imageExtension(mimeType)}`);
    const imageBuffer = Buffer.from(item.data, 'base64');
    await writeFile(imagePath, imageBuffer);
    artifacts.push({
      suite,
      tool: toolName,
      kind: 'image',
      mimeType,
      path: imagePath,
      bytes: imageBuffer.length,
    });
  }

  const imageArtifacts = artifacts.filter(artifact => artifact.kind === 'image');
  if (imageArtifacts.length > 0) {
    const contactSheetPath = path.join(artifactBase, 'contact-sheet.html');
    const html = renderContactSheetHtml(toolName, imageArtifacts);
    await writeFile(contactSheetPath, html, 'utf8');
    artifacts.push({
      suite,
      tool: toolName,
      kind: 'contact-sheet',
      path: contactSheetPath,
      bytes: Buffer.byteLength(html),
    });
  }

  report.artifacts.push(...artifacts);
  recordCheck(report, `${sanitizeName(toolName)}-artifacts`, artifacts.length > 0 ? 'passed' : 'skipped', {
    suite,
    artifactCount: artifacts.length,
    artifactDir: artifactBase,
  });
}

function renderContactSheetHtml(toolName, imageArtifacts) {
  const title = escapeHtml(`${toolName} visual review`);
  const cells = imageArtifacts.map((artifact, index) => {
    const relativePath = `./${escapeHtml(path.basename(artifact.path))}`;
    return `<figure><img src="${relativePath}" alt="Frame ${index + 1}"><figcaption>Frame ${index + 1}</figcaption></figure>`;
  }).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 24px; background: #f7f7f4; color: #1f2933; }
    h1 { font-size: 20px; margin: 0 0 16px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
    figure { margin: 0; padding: 8px; background: #fff; border: 1px solid #d8d8d0; border-radius: 6px; }
    img { display: block; width: 100%; height: auto; image-rendering: auto; }
    figcaption { font-size: 12px; margin-top: 6px; color: #52606d; }
  </style>
</head>
<body>
  <h1>${title}</h1>
  <main class="grid">
${cells}
  </main>
</body>
</html>
`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function callToolJson(client, name, args, timeoutMs) {
  const result = await client.callTool(
    { name, arguments: args },
    undefined,
    { timeout: timeoutMs },
  );
  return { result, data: parseTextJsonToolResult(result) };
}

function hasAssetAuth(env = process.env) {
  return Boolean(env.ROBLOX_OPEN_CLOUD_API_KEY || env.ROBLOSECURITY || env.ROBLOX_COOKIE);
}

function recordAssetBlockers(report) {
  if (!hasAssetAuth()) {
    for (const name of ['search-assets-auth', 'get-asset-details-auth', 'get-asset-thumbnail-auth', 'upload-asset-auth']) {
      recordCheck(report, name, 'blocked', {
        suite: 'assets',
        reason: 'Requires ROBLOX_OPEN_CLOUD_API_KEY, ROBLOSECURITY, or ROBLOX_COOKIE',
      });
    }
  }
}

function recordInputBlockers(report) {
  recordCheck(report, 'simulate-mouse-input', 'blocked', {
    suite: 'input',
    reason: 'Roblox VirtualInputManager requires RobloxScript security in current Studio context',
  });
  recordCheck(report, 'simulate-keyboard-input', 'blocked', {
    suite: 'input',
    reason: 'Roblox VirtualInputManager requires RobloxScript security in current Studio context',
  });
}

async function runDryRun(report) {
  for (const suite of report.suites) {
    if (suite === 'core') {
      recordCheck(report, 'report-shape', 'passed', {
        suite,
        fields: ['mode', 'url', 'suites', 'startedAt', 'finishedAt', 'success', 'summary', 'checks', 'cleanup', 'artifacts'],
      });

      const parsed = parseTextJsonToolResult({
        content: [{ type: 'text', text: JSON.stringify({ dryRun: true, count: 1 }) }],
      });

      recordCheck(report, 'parse-text-json-tool-result', parsed.dryRun === true && parsed.count === 1 ? 'passed' : 'failed', {
        suite,
      });
    } else if (suite === 'visual') {
      const sampleResult = {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              success: true,
              status: 'warn',
              semanticStatus: 'needs_ai_review',
              frameCount: 1,
              frames: [{ index: 0, timestamp: 0, width: 1, height: 1 }],
            }),
          },
          {
            type: 'image',
            mimeType: 'image/png',
            data: SAMPLE_PNG_BASE64,
          },
        ],
      };

      await writeToolArtifacts(report, suite, 'evaluate-animation-sample', sampleResult);
      recordCheck(report, 'visual-review-sample', 'passed', {
        suite,
        imageCount: 1,
      });
    } else if (suite === 'assets') {
      recordAssetBlockers(report);
    } else if (suite === 'input') {
      recordInputBlockers(report);
    } else {
      recordCheck(report, `${suite}-suite-live-only`, 'skipped', {
        suite,
        reason: 'Suite requires live Roblox Studio MCP connection',
      });
    }
  }
}

async function runLive(report) {
  const endpoint = mcpEndpointFromBaseUrl(report.url);
  let client;
  let fixture;

  try {
    client = new Client({ name: 'robloxstudio-mcp-smoke', version: '2.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(endpoint));
    await client.connect(transport);

    const wants = suite => report.suites.includes(suite);

    if (wants('core')) {
      recordCheck(report, 'connect', 'passed', { suite: 'core', endpoint });

      const toolsResult = await client.listTools({}, { timeout: report.timeoutMs });
      const toolCount = toolsResult.tools.length;
      recordCheck(report, 'list-tools', toolCount >= MIN_EXPECTED_TOOL_COUNT ? 'passed' : 'failed', {
        suite: 'core',
        count: toolCount,
        minimum: MIN_EXPECTED_TOOL_COUNT,
      });

      const { data: instances } = await callToolJson(client, 'get_connected_instances', {}, report.timeoutMs);
      const instanceCount = typeof instances.count === 'number'
        ? instances.count
        : Array.isArray(instances.instances)
          ? instances.instances.length
          : 0;

      recordCheck(report, 'get-connected-instances', instanceCount > 0 ? 'passed' : 'failed', {
        suite: 'core',
        count: instanceCount,
      });
    }

    if (wants('read')) {
      await runReadSuite(report, client);
    }

    if (wants('write-safe')) {
      await runWriteSafeSuite(report, client);
    }

    if (wants('assets')) {
      recordAssetBlockers(report);
    }

    if (wants('input')) {
      recordInputBlockers(report);
    }

    if (wants('animation') || wants('visual')) {
      fixture = await createAnimationFixture(report, client);
    }

    if (wants('animation')) {
      await runAnimationSuite(report, client, fixture);
    }

    if (wants('visual')) {
      await runVisualSuite(report, client, fixture);
    }

    if (wants('playtest')) {
      recordCheck(report, 'playtest-suite-manual', 'skipped', {
        suite: 'playtest',
        reason: 'Playtest orchestration can start/stop Studio sessions and is intentionally skipped by default smoke live runs',
      });
    }
  } finally {
    if (client && fixture && !report.keepFixtures) {
      await cleanupAnimationFixture(report, client, fixture);
    } else if (fixture && report.keepFixtures) {
      report.cleanup.push({
        name: 'keep-fixtures',
        success: true,
        fixture,
      });
    }

    if (client) {
      try {
        await client.close();
        report.cleanup.push({ name: 'close-client', success: true });
      } catch (error) {
        report.cleanup.push({
          name: 'close-client',
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}

async function runReadSuite(report, client) {
  const readChecks = [
    ['get-place-info', 'get_place_info', {}],
    ['get-services', 'get_services', {}],
    ['get-selection', 'get_selection', {}],
  ];

  for (const [checkName, toolName, args] of readChecks) {
    try {
      const { data } = await callToolJson(client, toolName, args, report.timeoutMs);
      recordCheck(report, checkName, data?.error ? 'failed' : 'passed', {
        suite: 'read',
        tool: toolName,
        error: data?.error,
      });
    } catch (error) {
      recordCheck(report, checkName, 'failed', {
        suite: 'read',
        tool: toolName,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

async function runWriteSafeSuite(report, client) {
  try {
    const { data } = await callToolJson(client, 'execute_luau', {
      code: 'return "smoke-ok"',
    }, report.timeoutMs);

    recordCheck(report, 'execute-luau-return', data?.success === true && data?.returnValue === 'smoke-ok' ? 'passed' : 'failed', {
      suite: 'write-safe',
      tool: 'execute_luau',
      returnValue: data?.returnValue,
      error: data?.error,
    });
  } catch (error) {
    recordCheck(report, 'execute-luau-return', 'failed', {
      suite: 'write-safe',
      tool: 'execute_luau',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function createAnimationFixture(report, client) {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const folderName = `__MCP_Smoke_${suffix}`;
  const rigName = `__MCP_Smoke_Rig_${suffix}`;
  const code = `
local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local folderName = "${folderName}"
local rigName = "${rigName}"

local oldFolder = ReplicatedStorage:FindFirstChild(folderName)
if oldFolder then oldFolder:Destroy() end
local oldRig = workspace:FindFirstChild(rigName)
if oldRig then oldRig:Destroy() end

local folder = Instance.new("Folder")
folder.Name = folderName
folder.Parent = ReplicatedStorage

local animation = Instance.new("Animation")
animation.Name = "DanceAnimation"
animation.AnimationId = "rbxassetid://507771019"
animation.Parent = folder

local description = Instance.new("HumanoidDescription")
local rig = Players:CreateHumanoidModelFromDescription(description, Enum.HumanoidRigType.R15)
rig.Name = rigName
rig.Parent = workspace
rig:MoveTo(Vector3.new(0, 5, 0))

return HttpService:JSONEncode({
  folderName = folderName,
  rigName = rigName,
  folderPath = "game.ReplicatedStorage." .. folderName,
  animationPath = "game.ReplicatedStorage." .. folderName .. ".DanceAnimation",
  rigPath = "game.Workspace." .. rigName
})
`;

  const { data } = await callToolJson(client, 'execute_luau', { code }, Math.max(report.timeoutMs, 20000));
  if (data?.success !== true || typeof data.returnValue !== 'string') {
    recordCheck(report, 'animation-fixture-create', 'failed', {
      suite: 'animation',
      tool: 'execute_luau',
      error: data?.error ?? 'Fixture code did not return JSON metadata',
    });
    throw new Error(data?.error ?? 'Animation fixture creation failed');
  }

  const fixture = JSON.parse(data.returnValue);
  recordCheck(report, 'animation-fixture-create', 'passed', {
    suite: 'animation',
    fixture,
  });
  report.cleanup.push({
    name: 'animation-fixture-created',
    success: true,
    fixture,
  });
  return fixture;
}

async function cleanupAnimationFixture(report, client, fixture) {
  const code = `
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local folder = ReplicatedStorage:FindFirstChild("${fixture.folderName}")
if folder then folder:Destroy() end
local rig = workspace:FindFirstChild("${fixture.rigName}")
if rig then rig:Destroy() end
return "cleanup-ok"
`;

  try {
    const { data } = await callToolJson(client, 'execute_luau', { code }, report.timeoutMs);
    report.cleanup.push({
      name: 'cleanup-animation-fixture',
      success: data?.success === true && data?.returnValue === 'cleanup-ok',
      fixture,
      error: data?.error,
    });
  } catch (error) {
    report.cleanup.push({
      name: 'cleanup-animation-fixture',
      success: false,
      fixture,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function runAnimationSuite(report, client, fixture) {
  if (!fixture) {
    recordCheck(report, 'capture-animation-frames', 'skipped', {
      suite: 'animation',
      reason: 'Animation fixture was not created',
    });
    return;
  }

  try {
    const { result, data } = await callToolJson(client, 'capture_animation_frames', {
      animationPath: fixture.animationPath,
      rigPath: fixture.rigPath,
      frameCount: 3,
      duration: 1,
      maxWidth: 256,
      maxHeight: 256,
      cameraMode: 'fit_rig',
    }, Math.max(report.timeoutMs, 30000));

    const imageCount = result.content.filter(item => item?.type === 'image').length;
    recordCheck(report, 'capture-animation-frames', data?.success === true && imageCount > 0 ? 'passed' : 'failed', {
      suite: 'animation',
      tool: 'capture_animation_frames',
      frameCount: data?.frameCount,
      imageCount,
      error: data?.error,
    });
    await writeToolArtifacts(report, 'animation', 'capture_animation_frames', result);
  } catch (error) {
    recordCheck(report, 'capture-animation-frames', 'failed', {
      suite: 'animation',
      tool: 'capture_animation_frames',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function runVisualSuite(report, client, fixture) {
  if (!fixture) {
    recordCheck(report, 'evaluate-animation', 'skipped', {
      suite: 'visual',
      reason: 'Animation fixture was not created',
    });
    return;
  }

  try {
    const { result, data } = await callToolJson(client, 'evaluate_animation', {
      animationPath: fixture.animationPath,
      rigPath: fixture.rigPath,
      expectedDescription: 'dance animation with visible body movement',
      frameCount: 3,
      duration: 1,
      maxWidth: 256,
      maxHeight: 256,
      cameraMode: 'fit_rig',
    }, Math.max(report.timeoutMs, 30000));

    const imageCount = result.content.filter(item => item?.type === 'image').length;
    recordCheck(report, 'evaluate-animation', data?.success === true && imageCount > 0 ? 'passed' : 'failed', {
      suite: 'visual',
      tool: 'evaluate_animation',
      evaluationStatus: data?.status,
      technicalStatus: data?.technicalStatus,
      semanticStatus: data?.semanticStatus,
      imageCount,
      error: data?.error,
    });
    await writeToolArtifacts(report, 'visual', 'evaluate_animation', result);
  } catch (error) {
    recordCheck(report, 'evaluate-animation', 'failed', {
      suite: 'visual',
      tool: 'evaluate_animation',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function writeReport(report, jsonPath) {
  const output = `${JSON.stringify(report, null, 2)}\n`;
  if (jsonPath) {
    await mkdir(path.dirname(path.resolve(jsonPath)), { recursive: true });
    await writeFile(jsonPath, output, 'utf8');
  }
  process.stdout.write(output);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return 0;
  }

  const report = createReport(options);

  try {
    if (options.mode === 'dry-run') {
      await runDryRun(report);
    } else {
      await runLive(report);
    }
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  } finally {
    report.finishedAt = new Date().toISOString();
    summarizeReport(report);
    await writeReport(report, options.jsonPath);
  }

  return report.success ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
