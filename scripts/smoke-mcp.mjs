#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const DEFAULT_URL = 'http://localhost:58741';
const MIN_EXPECTED_TOOL_COUNT = 50;

function parseArgs(argv) {
  const options = {
    mode: 'dry-run',
    url: DEFAULT_URL,
    jsonPath: undefined,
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
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function printHelp() {
  process.stdout.write(`Usage: node scripts/smoke-mcp.mjs [options]

Options:
  --mode dry-run|live   Smoke mode. Defaults to dry-run.
  --url <url>           Base MCP server URL. Defaults to ${DEFAULT_URL}.
  --json <path>         Write the structured report JSON to a file.
  -h, --help            Show this help.
`);
}

function makeCheck(name, success, details = {}) {
  return {
    name,
    success,
    ...details,
  };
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

function createReport(mode, url) {
  return {
    mode,
    url,
    startedAt: new Date().toISOString(),
    finishedAt: undefined,
    success: false,
    checks: [],
    cleanup: [],
  };
}

async function runDryRun(report) {
  report.checks.push(makeCheck('report-shape', true, {
    fields: ['mode', 'url', 'startedAt', 'finishedAt', 'success', 'checks', 'cleanup'],
  }));

  const parsed = parseTextJsonToolResult({
    content: [{ type: 'text', text: JSON.stringify({ dryRun: true, count: 1 }) }],
  });

  report.checks.push(makeCheck('parse-text-json-tool-result', parsed.dryRun === true && parsed.count === 1));
}

async function runLive(report) {
  const endpoint = mcpEndpointFromBaseUrl(report.url);
  let client;

  try {
    client = new Client({ name: 'robloxstudio-mcp-smoke', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(endpoint));
    await client.connect(transport);
    report.checks.push(makeCheck('connect', true, { endpoint }));

    const toolsResult = await client.listTools({}, { timeout: 10000 });
    const toolCount = toolsResult.tools.length;
    report.checks.push(makeCheck('list-tools', toolCount >= MIN_EXPECTED_TOOL_COUNT, {
      count: toolCount,
      minimum: MIN_EXPECTED_TOOL_COUNT,
    }));

    if (toolCount < MIN_EXPECTED_TOOL_COUNT) {
      throw new Error(`Expected at least ${MIN_EXPECTED_TOOL_COUNT} tools, received ${toolCount}`);
    }

    const instancesResult = await client.callTool(
      { name: 'get_connected_instances', arguments: {} },
      undefined,
      { timeout: 10000 },
    );
    const instances = parseTextJsonToolResult(instancesResult);
    const instanceCount = typeof instances.count === 'number'
      ? instances.count
      : Array.isArray(instances.instances)
        ? instances.instances.length
        : 0;

    report.checks.push(makeCheck('get-connected-instances', instanceCount > 0, {
      count: instanceCount,
    }));

    if (instanceCount <= 0) {
      throw new Error('Expected at least one connected Roblox Studio plugin instance');
    }
  } finally {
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

  const report = createReport(options.mode, options.url);

  try {
    if (options.mode === 'dry-run') {
      await runDryRun(report);
    } else {
      await runLive(report);
    }

    report.success = report.checks.every((check) => check.success)
      && report.cleanup.every((step) => step.success);
    return report.success ? 0 : 1;
  } catch (error) {
    report.success = false;
    report.error = error instanceof Error ? error.message : String(error);
    return 1;
  } finally {
    report.finishedAt = new Date().toISOString();
    await writeReport(report, options.jsonPath);
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
