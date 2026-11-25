import { execSync, spawn } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import type { Skill, SkillToolHandler } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { CognitiveEngine } from '../../core/memory/cognitive-engine.js';
import { WorkspaceManager } from '../../core/runtime/workspace-manager.js';

function runPowerShellScript(script: string): string {
  const b64 = Buffer.from(script, 'utf16le').toString('base64');
  return execSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${b64}`, {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  }).trim();
}

const captureScreenTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'system_capture_screen',
    description: 'Capture a screenshot of Othmans desktop screen to inspect what is currently displayed.',
    parameters: {
      type: 'object',
      properties: {
        filename: {
          type: 'string',
          description: 'Optional filename (defaults to "desktop_view.png").',
        },
      },
    },
  },
};

const inspectWindowTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'system_inspect_active_window',
    description: 'Inspect the currently focused active window, app name, and title on Othmans desktop.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
};

const checkHardwareTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'system_check_hardware',
    description: 'Query laptop hardware status: RAM usage, C: drive free space, and battery status.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
};

const controlVolumeTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'system_control_volume',
    description: 'Set master audio volume level (0 to 100) on Windows.',
    parameters: {
      type: 'object',
      properties: {
        level: {
          type: 'number',
          description: 'Volume percentage (0 to 100).',
        },
      },
      required: ['level'],
    },
  },
};

const launchAppTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'system_launch_app',
    description: 'Launch a Windows application, executable, or file.',
    parameters: {
      type: 'object',
      properties: {
        app_name_or_command: {
          type: 'string',
          description: 'Application name or command (e.g. "notepad", "calc", "chrome", "code").',
        },
      },
      required: ['app_name_or_command'],
    },
  },
};

const listWindowsTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'system_list_windows',
    description: 'List all running application windows on the desktop.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
};

const handler: SkillToolHandler = async (toolName, args) => {
  const engine = CognitiveEngine.getInstance();
  const workspace = WorkspaceManager.getInstance();

  if (toolName === 'system_capture_screen') {
    const filename = args.filename || `desktop_${Date.now()}.png`;
    const outputPath = workspace.resolvePath(filename, true);
    try {
      const psScript = `
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
        $bitmap.Save('${outputPath.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)
        $graphics.Dispose()
        $bitmap.Dispose()
      `;
      runPowerShellScript(psScript);
      const stats = fs.statSync(outputPath);
      const url = `/artifacts/${encodeURIComponent(path.basename(outputPath))}`;
      return {
        success: true,
        savedPath: outputPath,
        previewUrl: url,
        markdownImage: `![Screenshot](${url})`,
        fileSizeBytes: stats.size,
        message: `Screenshot saved. Include this markdown in your reply so the user sees it: ![Screenshot](${url})`,
      };
    } catch (err: any) {
      return { success: false, error: `Could not capture screen: ${err.message}` };
    }
  }

  if (toolName === 'system_inspect_active_window') {
    try {
      const psScript = `
        Add-Type @"
          using System;
          using System.Runtime.InteropServices;
          using System.Text;
          public class Win32 {
            [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
            [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
            [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
          }
"@
        $hwnd = [Win32]::GetForegroundWindow()
        $sb = New-Object System.Text.StringBuilder 256
        [void][Win32]::GetWindowText($hwnd, $sb, 256)
        $pidOut = 0
        [void][Win32]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
        $p = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
        [PSCustomObject]@{
          WindowTitle = $sb.ToString()
          ProcessName = if ($p) { $p.ProcessName } else { "Unknown" }
        } | ConvertTo-Json -Compress
      `;
      const raw = runPowerShellScript(psScript);
      const parsed = JSON.parse(raw);
      const title = parsed.WindowTitle || 'Desktop';
      const proc = parsed.ProcessName || 'Explorer';
      engine.logBehavior(title, proc, `Active focus observed in ${proc}`);
      return { success: true, activeWindow: title, process: proc };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'system_check_hardware') {
    try {
      const psScript = `
        $os = Get-CimInstance Win32_OperatingSystem
        $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
        $freeRam = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
        $totalRam = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
        $usedRam = [math]::Round($totalRam - $freeRam, 2)
        $ramPct = [math]::Round(($usedRam / $totalRam) * 100, 1)
        $freeDisk = [math]::Round($disk.FreeSpace / 1GB, 1)
        $totalDisk = [math]::Round($disk.Size / 1GB, 1)
        $bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
        $batPct = if ($bat) { [int]$bat.EstimatedChargeRemaining } else { $null }
        [PSCustomObject]@{
          RamUsedGB = $usedRam
          RamTotalGB = $totalRam
          RamPercent = $ramPct
          DriveCFreeGB = $freeDisk
          DriveCTotalGB = $totalDisk
          BatteryPercent = $batPct
        } | ConvertTo-Json -Compress
      `;
      const raw = runPowerShellScript(psScript);
      const stats = JSON.parse(raw);
      return { success: true, stats };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'system_control_volume') {
    const level = Math.max(0, Math.min(100, Number(args.level)));
    try {
      const psScript = `
        $wsh = New-Object -ComObject WScript.Shell
        1..50 | ForEach-Object { $wsh.SendKeys([char]174) }
        $steps = [math]::Round(${level} / 2)
        1..$steps | ForEach-Object { $wsh.SendKeys([char]175) }
      `;
      runPowerShellScript(psScript);
      return { success: true, volumeLevel: level };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'system_launch_app') {
    try {
      const target = String(args.app_name_or_command || '').trim();
      if (!target || /[&|;><`$\r\n]/.test(target)) {
        return { success: false, error: 'Invalid or unsafe application target.' };
      }
      const encoded = Buffer.from(`Start-Process -FilePath '${target.replace(/'/g, "''")}'`, 'utf16le').toString('base64');
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      return { success: true, launched: target };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'system_list_windows') {
    try {
      const psScript = `
        Get-Process | Where-Object { $_.MainWindowTitle -ne "" } | Select-Object -Property ProcessName, MainWindowTitle | ConvertTo-Json -Compress
      `;
      const raw = runPowerShellScript(psScript);
      const list = raw ? JSON.parse(raw) : [];
      return { success: true, windows: Array.isArray(list) ? list : [list] };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  throw new Error(`Unknown tool: ${toolName}`);
};

export const systemEnvironmentSkill: Skill = {
  name: 'system-environment',
  displayName: 'System & Desktop Environment Controller',
  description: 'OS control, desktop vision/screenshots, active window observation, hardware vitals, audio and app launch.',
  triggers: [
    'system',
    'desktop',
    'screen',
    'see',
    'look',
    'view',
    'window',
    'hardware',
    'laptop',
    'pc',
    'ram',
    'battery',
    'volume',
    'sound',
    'app',
    'launch',
    'open',
    'شاشة',
    'سطح المكتب',
    'شايف',
    'شوف',
    'سكرين',
    'شوت',
    'لقطة',
    'صور',
    'تصوير',
    'نافذة',
    'جهاز',
    'لابتوب',
    'رام',
    'مساحة',
    'بطارية',
    'صوت',
    'برنامج',
    'افتح',
  ],
  tools: [
    captureScreenTool,
    inspectWindowTool,
    checkHardwareTool,
    controlVolumeTool,
    launchAppTool,
    listWindowsTool,
  ],
  handler,
};

export default systemEnvironmentSkill;
