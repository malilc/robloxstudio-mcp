import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const repoRoot = path.resolve(__dirname, '../../../..');
const scriptPath = path.join(repoRoot, 'scripts', 'smoke-mcp.mjs');

function runSmoke(
  args: string[],
  options?: { env?: NodeJS.ProcessEnv },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options?.env ?? process.env,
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
      expect(stdoutReport.summary).toMatchObject({
        failed: 0,
      });
      expect(stdoutReport.checks.length).toBeGreaterThan(0);
      expect(stdoutReport.cleanup).toEqual(expect.any(Array));
      expect(fileReport).toEqual(stdoutReport);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test('dry-run supports suite selection and writes visual artifacts', async () => {
    const tempDir = await mkdtemp(path.join(tmpdir(), 'smoke-mcp-'));
    const artifactsDir = path.join(tempDir, 'artifacts');
    const reportPath = path.join(tempDir, 'report.json');

    try {
      const result = await runSmoke([
        '--mode', 'dry-run',
        '--suite', 'core,visual',
        '--artifacts', artifactsDir,
        '--json', reportPath,
      ]);
      expect(result).toMatchObject({ code: 0, stderr: '' });

      const stdoutReport = JSON.parse(result.stdout);
      const fileReport = JSON.parse(await readFile(reportPath, 'utf8'));

      expect(stdoutReport).toMatchObject({
        mode: 'dry-run',
        suites: ['core', 'visual'],
        artifactDir: path.resolve(artifactsDir),
        success: true,
      });
      expect(stdoutReport.summary).toMatchObject({
        failed: 0,
        blocked: 0,
      });
      expect(stdoutReport.checks.map((check: { suite: string }) => check.suite)).toEqual(
        expect.arrayContaining(['core', 'visual']),
      );
      expect(stdoutReport.artifacts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ suite: 'visual', kind: 'metadata', path: expect.any(String) }),
          expect.objectContaining({ suite: 'visual', kind: 'image', mimeType: 'image/png', path: expect.any(String) }),
          expect.objectContaining({ suite: 'visual', kind: 'contact-sheet', path: expect.any(String) }),
        ]),
      );

      for (const artifact of stdoutReport.artifacts) {
        expect(existsSync(artifact.path)).toBe(true);
      }
      expect(fileReport).toEqual(stdoutReport);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test('known unavailable live checks are blocked instead of failed', async () => {
    const env = {
      ...process.env,
      ROBLOX_OPEN_CLOUD_API_KEY: '',
      ROBLOSECURITY: '',
      ROBLOX_COOKIE: '',
    };

    const result = await runSmoke(['--mode', 'dry-run', '--suite', 'all'], { env });
    expect(result).toMatchObject({ code: 0, stderr: '' });

    const report = JSON.parse(result.stdout);
    const blockedChecks = report.checks.filter((check: { status: string }) => check.status === 'blocked');

    expect(report.summary).toMatchObject({
      failed: 0,
      blocked: expect.any(Number),
    });
    expect(blockedChecks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'simulate-mouse-input', status: 'blocked' }),
        expect.objectContaining({ name: 'simulate-keyboard-input', status: 'blocked' }),
        expect.objectContaining({ name: 'search-assets-auth', status: 'blocked' }),
        expect.objectContaining({ name: 'upload-asset-auth', status: 'blocked' }),
      ]),
    );
    expect(report.success).toBe(true);
  });
});
