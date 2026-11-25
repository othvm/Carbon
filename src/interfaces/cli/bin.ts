#!/usr/bin/env node
import * as path from 'node:path';
import * as fs from 'node:fs';
import { execFileSync, execSync } from 'node:child_process';
import dotenv from 'dotenv';
import { CARBON_ROOT } from '../../core/config/paths.js';

// Automatically locate Carbon project root (src/ or dist/ layouts both resolve here).
const carbonRoot = CARBON_ROOT;
// dotenv must run before any module reads process.env, and from the project
// root rather than the caller's directory.
dotenv.config({ path: path.join(carbonRoot, '.env') });
process.env.CARBON_ROOT = carbonRoot;
// Preserve the directory the user actually launched from (index.ts sets it
// first during import). Falling back to the project root keeps commands sane.
process.env.CARBON_ORIGINAL_CWD = process.env.CARBON_ORIGINAL_CWD || process.cwd();
process.chdir(carbonRoot);

import { CarbonCLI } from './repl.js';
import { CarbonControlCenter } from './control-center.js';
import { startDaemon } from '../../index.js';
import { CarbonMcpServer } from '../../core/mcp/mcp-server.js';
import { CarbonServiceManager } from '../../core/runtime/service-manager.js';
import { HUB_PORT } from '../../core/config/hub.js';

const arg = (process.argv[2] || '').toLowerCase();
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

function installWindowsStartup(): void {
  const storageDir = path.join(carbonRoot, 'storage');
  fs.mkdirSync(storageDir, { recursive: true });
  const vbsPath = path.join(storageDir, 'carbon-service.vbs');
  const tsxBin = path.join(carbonRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const entryTs = path.join(carbonRoot, 'src', 'interfaces', 'cli', 'bin.ts');
  const nodeExe = process.execPath;
  const wscriptExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');

  if (!fs.existsSync(tsxBin)) {
    throw new Error(`tsx is not installed at ${tsxBin}. Run "pnpm install" first.`);
  }

  // WScript launches node with a hidden window (0) so there is never a console flash.
  const vbsContent = [
    'Set WshShell = CreateObject("WScript.Shell")',
    `WshShell.CurrentDirectory = "${carbonRoot.replace(/"/g, '""')}"`,
    `WshShell.Run """${nodeExe}"" ""${tsxBin}"" ""${entryTs}"" service", 0, False`,
  ].join('\r\n');
  fs.writeFileSync(vbsPath, vbsContent, 'utf-8');

  execFileSync(
    'reg.exe',
    ['add', RUN_KEY, '/v', 'CarbonService', '/t', 'REG_SZ', '/d', `"${wscriptExe}" "${vbsPath}"`, '/f'],
    { stdio: 'pipe', windowsHide: true }
  );
  console.log(`[Carbon] Windows 24/7 silent startup registered (CarbonService -> ${vbsPath})`);
  console.log(`[Carbon] Hub port: ${HUB_PORT} (set CARBON_PORT in .env to change it).`);
}

function uninstallWindowsStartup(): void {
  try {
    execFileSync('reg.exe', ['delete', RUN_KEY, '/v', 'CarbonService', '/f'], {
      stdio: 'pipe',
      windowsHide: true,
    });
    console.log('[Carbon] Windows startup entry CarbonService removed.');
  } catch {
    console.log('[Carbon] CarbonService was not registered in Windows startup.');
  }
}

function installDesktopShortcut(): void {
  const icoPath = path.join(carbonRoot, 'src', 'core', 'identity', 'carbon.ico');
  const script = [
    '$sh = New-Object -ComObject WScript.Shell',
    "$desk = [Environment]::GetFolderPath('Desktop')",
    "foreach ($name in @('Carbon.lnk', 'Carbon Control.lnk')) {",
    '  $lnk = $sh.CreateShortcut((Join-Path $desk $name))',
    "  $lnk.TargetPath = 'pwsh.exe'",
    "  $lnk.Arguments = '-NoProfile -ExecutionPolicy Bypass -Command carbon control'",
    `  $lnk.WorkingDirectory = '${carbonRoot.replace(/'/g, "''")}'`,
    fs.existsSync(icoPath) ? `  $lnk.IconLocation = '${icoPath.replace(/'/g, "''")},0'` : '',
    "  $lnk.Description = 'Carbon Control Center (Start / Stop Service & CLI)'",
    '  $lnk.Save()',
    '  Write-Output $lnk.FullName',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const out = execSync(`powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand ${encoded}`, {
    encoding: 'utf-8',
    windowsHide: true,
  });
  console.log(`[Carbon] Desktop shortcuts updated:\n${out.trim()}`);
}

if (arg === 'service' || arg === 'hub') {
  startDaemon({ overlayMode: 'hidden', wakeWord: true, warmModelOnBoot: false }).catch((err) => {
    console.error('Fatal Service Error:', err);
    process.exit(1);
  });
} else if (arg === 'desktop' || arg === 'overlay' || arg === 'bar' || arg === 'start') {
  startDaemon({ overlayMode: 'bar', wakeWord: true, warmModelOnBoot: false }).catch((err) => {
    console.error('Fatal Daemon Error:', err);
    process.exit(1);
  });
} else if (arg === 'voice') {
  startDaemon({ overlayMode: 'voice', wakeWord: true, warmModelOnBoot: false }).catch((err) => {
    console.error('Fatal Daemon Error:', err);
    process.exit(1);
  });
} else if (arg === 'mcp-server' || arg === 'mcp') {
  CarbonMcpServer.getInstance().startStdio().catch((err) => {
    console.error('Fatal MCP Server Error:', err);
    process.exit(1);
  });
} else if (arg === 'control' || arg === 'dashboard') {
  new CarbonControlCenter(carbonRoot).startInteractive().catch((err) => {
    console.error('Fatal Control Center Error:', err);
    process.exit(1);
  });
} else if (arg === 'on' || arg === 'service-on') {
  new CarbonServiceManager(carbonRoot)
    .start()
    .then((result) => {
      console.log(result.ok ? `[Carbon] ${result.message}` : `[Carbon] FAILED: ${result.message}`);
      process.exit(result.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error('[Carbon] Failed to start service:', err);
      process.exit(1);
    });
} else if (arg === 'off' || arg === 'stop' || arg === 'kill') {
  new CarbonServiceManager(carbonRoot)
    .stop()
    .then((result) => {
      console.log(result.ok ? `[Carbon] ${result.message}` : `[Carbon] WARNING: ${result.message}`);
      process.exit(result.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error('[Carbon] Failed to stop service:', err);
      process.exit(1);
    });
} else if (arg === 'restart') {
  new CarbonServiceManager(carbonRoot)
    .restart()
    .then((result) => {
      console.log(result.ok ? `[Carbon] ${result.message}` : `[Carbon] FAILED: ${result.message}`);
      process.exit(result.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error('[Carbon] Failed to restart service:', err);
      process.exit(1);
    });
} else if (arg === 'status') {
  new CarbonServiceManager(carbonRoot)
    .status()
    .then((status) => {
      console.log(`Hub        : ${status.online ? 'ONLINE' : 'OFFLINE'}`);
      console.log(`Port       : ${status.port}`);
      console.log(`PID file   : ${status.pid ?? '-'}${status.pidAlive ? ' (alive)' : ''}`);
      console.log(`Port owner : ${status.listenerPids.length ? status.listenerPids.join(', ') : 'none'}`);
      process.exit(status.online ? 0 : 3);
    })
    .catch((err) => {
      console.error('[Carbon] Failed to read status:', err);
      process.exit(1);
    });
} else if (arg === 'install-startup') {
  installWindowsStartup();
} else if (arg === 'uninstall-startup') {
  uninstallWindowsStartup();
} else if (arg === 'desktop-shortcut') {
  installDesktopShortcut();
} else {
  const cli = new CarbonCLI();
  cli.start().catch((err) => {
    console.error('Fatal CLI Error:', err);
    process.exit(1);
  });
}
