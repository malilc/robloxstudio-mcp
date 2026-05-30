import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const repoRoot = path.resolve(__dirname, '../../../..');
const scriptPath = path.join(repoRoot, 'scripts', 'smoke-mcp.mjs');

function runSmoke(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

describe('smoke MCP harness', () => {
  test('script exists', () => {
    expect(existsSync(scriptPath)).toBe(true);
  });

  test('dry-run emits successful report and writes optional JSON output', async () => {
    const tempDir = await mkdtemp(path.join(tmpdir(), 'smoke-mcp-'));
    const reportPath = path.join(tempDir, 'report.json');

    try {
      const result = await runSmoke(['--mode', 'dry-run', '--json', reportPath]);
      expect(result).toMatchObject({ code: 0, stderr: '' });

      const stdoutReport = JSON.parse(result.stdout);
      const fileReport = JSON.parse(await readFile(reportPath, 'utf8'));

      expect(stdoutReport).toMatchObject({
        mode: 'dry-run',
        url: 'http://localhost:58741',
        success: true,
      });
      expect(stdoutReport.checks.length).toBeGreaterThan(0);
      expect(stdoutReport.cleanup).toEqual(expect.any(Array));
      expect(fileReport).toEqual(stdoutReport);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
