const assert = require('node:assert/strict');
const test = require('node:test');
const { resolveCodex } = require('../src/codex-executable');

const store = 'D:\\程序 Files\\WindowsApps\\OpenAI.Codex_26.1_x64__2p2nqsd0c76g0';
const desktop = store + '\\app\\resources\\codex.exe';
const fixtures = {
  platform: 'win32', arch: 'x64', searchPath: '',
  desktopRoot: async () => store,
  exists: async name => name === desktop
};

test('Windows desktop only, without the VS Code extension or CLI on PATH', async () => {
  assert.deepEqual(await resolveCodex(fixtures), { executable: desktop, source: 'Windows Codex 桌面版' });
  const updated = store.replace('26.1', '27.2');
  const result = await resolveCodex({
    ...fixtures, desktopRoot: async () => updated,
    exists: async name => name === updated + '\\app\\resources\\codex.exe'
  });
  assert.equal(result.executable, updated + '\\app\\resources\\codex.exe');
});

test('manual path, official extension and PATH keep their priority over desktop', async () => {
  const cli = 'D:\\tools\\codex.exe';
  const official = 'C:\\ext\\bin\\windows-x86_64\\codex.exe';
  const manual = 'C:\\manual\\codex.exe';
  const options = {
    ...fixtures, extensionPath: 'C:\\ext', searchPath: ';;.;relative;"D:\\tools"',
    exists: async name => [cli, official, manual, 'codex.exe'].includes(name),
    desktopRoot: async () => { throw new Error('unnecessary desktop lookup'); }
  };
  assert.equal((await resolveCodex({ ...options, configured: manual })).executable, manual);
  assert.equal((await resolveCodex(options)).executable, official);
  assert.equal((await resolveCodex({ ...options, extensionPath: 'C:\\missing' })).executable, cli);
  await assert.rejects(resolveCodex({ ...options, configured: 'C:\\gone.exe' }), /清空/);
  await assert.rejects(resolveCodex({ ...options, configured: 'codex.exe' }), /绝对路径/);
});

test('missing desktop CLI and blocked package lookup explain how to configure the executable', async () => {
  await assert.rejects(resolveCodex({ ...fixtures, exists: async () => false }), /未找到 Codex CLI/);
  for (const root of ['', 'relative', 'C:\\bad\nD:\\bad']) {
    await assert.rejects(resolveCodex({ ...fixtures, desktopRoot: async () => root, exists: async () => true }), /codexDual.executable/);
  }
  await assert.rejects(resolveCodex({
    ...fixtures, desktopRoot: async () => { throw new Error('access denied'); }
  }), /无法查询 Windows.*codexDual.executable/);
});

test('non-Windows hosts retain native lookup without PowerShell', async () => {
  const options = { ...fixtures, platform: 'darwin', arch: 'arm64', exists: async () => true };
  assert.equal((await resolveCodex(options)).executable, 'codex');
  assert.equal((await resolveCodex({ ...options, extensionPath: '/ext' })).executable,
    '/ext/bin/macos-aarch64/codex');
});

test('WSL runs the workspace extension and uses native binaries in priority order', async () => {
  assert.deepEqual(require('../package.json').extensionKind, ['workspace']);
  const manual = '/home/dev/my tools/codex';
  const cli = '/usr/local/bin/codex';
  for (const [arch, target] of [['x64', 'x86_64'], ['arm64', 'aarch64']]) {
    const bundled = '/remote/bin/linux-' + target + '/codex';
    const options = {
      platform: 'linux', wsl: true, arch, extensionPath: '/remote',
      searchPath: ':.:relative:/usr/local/bin:/usr/bin',
      exists: async name => [manual, cli, bundled, 'codex'].includes(name),
      desktopRoot: () => assert.fail('WSL should not look up the Windows desktop app')
    };
    assert.equal((await resolveCodex({ ...options, configured: manual })).executable, manual);
    assert.equal((await resolveCodex(options)).executable, bundled);
    assert.deepEqual(await resolveCodex({ ...options, extensionPath: 'C:\\Windows' }), {
      source: 'PATH', executable: cli
    });
    await assert.rejects(resolveCodex({ ...options, configured: '/mnt/c/tools/codex.exe', exists: async () => true }), /Linux CLI/);
    await assert.rejects(resolveCodex({ ...options, exists: async () => false }), /WSL.*codexDual.executable/);
  }
});
