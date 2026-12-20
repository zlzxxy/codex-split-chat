const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const missingCli = '未找到 Codex CLI。请安装 OpenAI 的 Codex 扩展，或在设置 codexDual.executable 中填写 CLI 的绝对路径。';

function cliError(error) {
  return error.code === 'ENOENT' ? missingCli : error.message || String(error);
}

async function isFile(filename) {
  try {
    return (await fs.stat(filename)).isFile();
  } catch {
    return false;
  }
}

// The MSIX installation path contains a version and changes on desktop updates.
// Query the current user's registered package without crawling WindowsApps.
async function windowsDesktopRoot() {
  const powershell = path.win32.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const query = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | ' +
      "Where-Object { $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' } | " +
      'Select-Object -First 1 -ExpandProperty InstallLocation'
  ].join('; ');
  const { stdout } = await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', query],
    { windowsHide: true, timeout: 8000 });
  return stdout.trim();
}

async function resolveCodex({
  configured = '', extensionPath, platform = process.platform, arch = process.arch,
  searchPath = process.env.PATH || '', desktopRoot = windowsDesktopRoot, exists = isFile
} = {}) {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const filename = windows ? 'codex.exe' : 'codex';
  const manual = configured.trim();
  if (manual) {
    if (!paths.isAbsolute(manual) || !await exists(manual)) {
      throw new Error('设置 codexDual.executable 指向的文件无效。请填写 Codex CLI 的绝对路径，或清空该设置以自动查找。');
    }
    return { executable: manual, source: '手动设置' };
  }

  const os = { win32: 'windows', darwin: 'macos', linux: 'linux' }[platform];
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[arch];
  if (extensionPath && os && cpu) {
    const executable = paths.join(extensionPath, 'bin', os + '-' + cpu, filename);
    if (await exists(executable)) return { executable, source: 'OpenAI Codex 扩展' };
  }
  if (!windows) return { executable: filename, source: 'PATH' };

  // Never pick up codex.exe from the working directory via a bare Windows spawn.
  for (const entry of searchPath.split(';')) {
    const folder = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!paths.isAbsolute(folder)) continue;
    const executable = paths.join(folder, filename);
    if (await exists(executable)) return { executable, source: 'PATH' };
  }

  let root;
  try {
    root = await desktopRoot();
  } catch {
    throw new Error('无法查询 Windows 上的 Codex 桌面版。' + missingCli);
  }
  if (root && /^[A-Za-z]:\\/.test(root) && !/[\r\n]/.test(root)) {
    const executable = paths.join(root, 'app', 'resources', filename);
    if (await exists(executable)) return { executable, source: 'Windows Codex 桌面版' };
  }
  throw new Error(missingCli);
}

module.exports = { resolveCodex, cliError };
