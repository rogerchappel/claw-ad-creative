import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const creative = (id, adSet, format) => ({ id, adSet, format, primaryText: `Copy for ${id}`, primaryTextLong: 'Long copy.', headline: "It's a headline", description: 'Free' });
const manifest = {
  creatives: [
    creative('h1-status', 'r1-h1', '4:5'),
    creative('h1-status', 'r1-h1', '1:1'),
    creative('h1-card', 'r1-h1', '4:5'),
    creative('h2-status', 'r1-h2', '4:5'),
    { ...creative('car-card1', 'r1-h2', '1:1'), carousel: { id: 'car', position: 1 } }
  ]
};

async function setup(overrides = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'claw-upload-test-'));
  temporaryDirectories.push(root);
  for (const [adSet, id] of [['r1-h1', 'h1-status'], ['r1-h1', 'h1-card'], ['r1-h2', 'h2-status']]) {
    const folder = path.join(root, 'dist', '01 Test', adSet, id);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, `${id}_4x5_1080x1350.jpg`), 'JPG');
  }
  await writeFile(path.join(root, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(path.join(root, 'upload.json'), JSON.stringify({
    campaignFolder: '01 Test',
    manifest: 'manifest.json',
    distDir: 'dist',
    pageId: '111',
    appId: '222',
    appStoreUrl: 'https://apps.apple.com/app/id123',
    dailyBudgetCents: 3000,
    startTime: '2030-01-07T00:00:00+00:00',
    countries: ['US'],
    ...overrides
  }));
  // A stand-in for the Meta CLI: logs its arguments and prints a new ID.
  const cli = path.join(root, 'fake-meta');
  await writeFile(cli, `#!/bin/sh\necho "$@" >> "${path.join(root, 'calls.log')}"\ncount=$(wc -l < "${path.join(root, 'calls.log')}")\necho "{\\"id\\": \\"9000000000$count\\"}"\n`);
  await chmod(cli, 0o755);
  return root;
}

const upload = (root, extra = []) => spawnSync(process.execPath, ['scripts/upload-to-meta.mjs', '--config', path.join(root, 'upload.json'), ...extra], { encoding: 'utf8', env: { ...process.env, META_ADS_CLI: path.join(root, 'fake-meta') } });

test('dry run prints paused commands and calls nothing', async () => {
  const root = await setup();
  const result = upload(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2 ad sets, 3 ads, all PAUSED/);
  assert.match(result.stdout, /--objective OUTCOME_APP_PROMOTION --status PAUSED/);
  assert.match(result.stdout, /--optimization-goal APP_INSTALLS/);
  assert.match(result.stdout, /"user_os":\["iOS"\],"publisher_platforms":\["facebook","instagram"\]/);
  assert.match(result.stdout, /--skadnetwork-attribution/);
  assert.match(result.stdout, /Skipped 1 carousel/);
  await assert.rejects(readFile(path.join(root, 'calls.log')));
});

test('--preview explicitly prints without calling Meta or writing state', async () => {
  const root = await setup();
  const result = upload(root, ['--preview']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Explicit preview: nothing is being created/);
  assert.match(result.stdout, /--status PAUSED/);
  await assert.rejects(readFile(path.join(root, 'calls.log')));
  await assert.rejects(readFile(path.join(root, 'upload.state.json')));
});

test('--preview reports all invalid config and manifest problems with failure without side effects', async () => {
  const root = await setup({ pageId: 'REPLACE_PAGE', dailyBudgetCents: 0, countries: [], copy: 'invalid' });
  await writeFile(path.join(root, 'manifest.json'), JSON.stringify({ creatives: [{ id: 'missing-image', primaryText: '' }] }));
  const result = upload(root, ['--preview']);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Fix before --run:/);
  for (const problem of ['set "pageId"', 'dailyBudgetCents', 'countries', 'copy', 'missing image', 'no primary text']) {
    assert.ok(result.stdout.includes(problem), `preview should report ${problem}`);
  }
  await assert.rejects(readFile(path.join(root, 'calls.log')));
  await assert.rejects(readFile(path.join(root, 'upload.state.json')));
});

test('rejects conflicting modes and missing config path', () => {
  const conflicting = spawnSync(process.execPath, ['scripts/upload-to-meta.mjs', '--config', 'config.json', '--preview', '--run'], { encoding: 'utf8' });
  assert.equal(conflicting.status, 1);
  assert.match(conflicting.stderr, /use only one/);
  const missing = spawnSync(process.execPath, ['scripts/upload-to-meta.mjs', '--config', '--preview'], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /requires a file path/);
});

test('--validate only sends validate_only and never creates objects or writes state', async () => {
  const root = await setup();
  const result = upload(root, ['--validate']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Meta accepted the campaign settings/);
  const calls = (await readFile(path.join(root, 'calls.log'), 'utf8')).trim().split('\n');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /ads campaign create/);
  assert.match(calls[0], /--execution-options validate_only/);
  assert.doesNotMatch(calls.join('\n'), /ads (?:adset|creative|ad) create/);
  await assert.rejects(readFile(path.join(root, 'upload.state.json')));
});

test('--run requires explicit creation confirmation before calling Meta', async () => {
  const root = await setup();
  const result = upload(root, ['--run']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires --confirm-create/);
  await assert.rejects(readFile(path.join(root, 'calls.log')));
  await assert.rejects(readFile(path.join(root, 'upload.state.json')));
  assert.equal(upload(root, ['--confirm-create']).status, 1);
  await assert.rejects(readFile(path.join(root, 'calls.log')));
});

test('--run without --confirm-create exits before calling Meta or writing state', async () => {
  const root = await setup();
  const result = upload(root, ['--run']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--run requires --confirm-create/);
  await assert.rejects(readFile(path.join(root, 'calls.log')));
  await assert.rejects(readFile(path.join(root, 'upload.state.json')));
});

test('--run creates each object once and resumes from saved state', async () => {
  const root = await setup();
  const first = upload(root, ['--run', '--confirm-create']);
  assert.equal(first.status, 0, first.stderr);
  const calls = (await readFile(path.join(root, 'calls.log'), 'utf8')).trim().split('\n');
  assert.equal(calls.length, 9); // 1 campaign, 2 ad sets, 3 creatives, 3 ads
  assert.ok(calls.every((line) => !/create/.test(line) || /ads creative create|--status PAUSED/.test(line)));
  const state = JSON.parse(await readFile(path.join(root, 'upload.state.json'), 'utf8'));
  assert.equal(Object.keys(state).length, 9);

  const second = upload(root, ['--run', '--confirm-create']);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /already made: campaign/);
  assert.equal((await readFile(path.join(root, 'calls.log'), 'utf8')).trim().split('\n').length, 9);
});

test('--run refuses placeholders and missing images', async () => {
  const root = await setup({ pageId: 'REPLACE_WITH_FACEBOOK_PAGE_ID', imageSize: '9x16_1080x1920' });
  const result = upload(root, ['--run', '--confirm-create']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /set "pageId"/);
  assert.match(result.stderr, /missing image/);
  await assert.rejects(readFile(path.join(root, 'calls.log')));
});

test('app event optimisation needs an event type', async () => {
  const root = await setup({ optimizationGoal: 'OFFSITE_CONVERSIONS' });
  assert.match(upload(root, ['--run', '--confirm-create']).stderr, /customEventType/);
  const withEvent = await setup({ optimizationGoal: 'OFFSITE_CONVERSIONS', customEventType: 'PURCHASE' });
  assert.match(upload(withEvent).stdout, /"custom_event_type":"PURCHASE"/);
});

test('rejects unknown options', () => {
  const result = spawnSync(process.execPath, ['scripts/upload-to-meta.mjs', '--publish'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unknown option --publish/);
});

test('refuses an iOS campaign that is not marked iOS 14+', async () => {
  const root = await setup({ skadnetworkAttribution: false });
  const result = upload(root, ['--preview']);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /"skadnetworkAttribution" must be true for iOS/);
});

test('--run resumes after the CLI fails following a persisted object ID', async () => {
  const root = await setup();
  const cli = path.join(root, 'fake-meta');
  await writeFile(cli, `#!/bin/sh\ncount=$(wc -l < "${path.join(root, 'calls.log')}")\necho "$@" >> "${path.join(root, 'calls.log')}"\nif [ "$count" -eq 2 ]; then echo interrupted >&2; exit 17; fi\necho "{\\"id\\": \\"9000000000$count\\"}"\n`);
  await chmod(cli, 0o755);

  const interrupted = upload(root, ['--run', '--confirm-create']);
  assert.equal(interrupted.status, 1);
  const statePath = path.join(root, 'upload.state.json');
  const saved = JSON.parse(await readFile(statePath, 'utf8'));
  assert.deepEqual(Object.keys(saved), ['campaign', 'adset:r1-h1']);
  const beforeResume = (await readFile(path.join(root, 'calls.log'), 'utf8')).trim().split('\n');
  assert.equal(beforeResume.length, 3);

  const resumed = upload(root, ['--run', '--confirm-create']);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(resumed.stdout, /already made: campaign/);
  assert.match(resumed.stdout, /already made: ad set r1-h1/);
  const afterResume = (await readFile(path.join(root, 'calls.log'), 'utf8')).trim().split('\n');
  assert.equal(afterResume.length, 10);
  assert.equal(afterResume.filter((line) => /campaign create/.test(line)).length, 1);
  assert.equal(afterResume.filter((line) => /adset create/.test(line)).length, 2);
  assert.equal(Object.keys(JSON.parse(await readFile(statePath, 'utf8'))).length, 9);
});
