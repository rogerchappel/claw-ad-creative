import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
test('validate.sh fails when a required validation file is missing', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'validate-required-file-'));
  try {
    for (const path of ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md']) {
      await cp(join(root, path), join(fixture, path));
    }
    await mkdir(join(fixture, '.github'), { recursive: true });
    await cp(join(root, '.github/pull_request_template.md'), join(fixture, '.github/pull_request_template.md'));
    await mkdir(join(fixture, 'docs'));
    await mkdir(join(fixture, 'scripts'));
    await cp(join(root, 'scripts/validate.sh'), join(fixture, 'scripts/validate.sh'));
    await mkdir(join(fixture, 'scripts/required'));
    await cp(join(root, 'scripts/validate.sh'), join(fixture, 'scripts/required/validate.sh'));
    await (await import('node:fs/promises')).rm(join(fixture, 'scripts/required/validate.sh'));
    const result = spawnSync('bash', ['scripts/required/validate.sh'], { cwd: fixture, encoding: 'utf8' });
    assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /missing required file: scripts\/validate\.sh/);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
