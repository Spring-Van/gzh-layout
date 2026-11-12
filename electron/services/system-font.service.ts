/**
 * 本机字体枚举（长篇导出的水印 / 页码字体下拉用）。
 *
 * 为什么不在渲染层列：`document.fonts` 只有已加载的 web 字体，拿不到系统字体；
 * 硬编码一份「常见字体」又会出现「列表里有、机器上没装，选了静默回退」的问题。
 * 主进程按平台枚举真实安装的字体族名，渲染层只负责展示。
 *
 * 字体族名统一取字体的英文名（Windows 的 GDI+ 默认给英文族名）：
 * Chromium 预览与 sharp/librsvg 导出都按这个名字匹配，两边才能一致。
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** 枚举一次就够，后续直接吃缓存（首次拉起 PowerShell 有几百毫秒开销） */
let cache: Promise<string[]> | null = null;

/** 读本机字体族名；失败返回空数组，调用方回落到内置字体栈 */
export function listSystemFonts(): Promise<string[]> {
  if (!cache) {
    cache = collectFontFamilies().then((list) => {
      // 空列表多半是枚举失败而不是真的没字体，别把失败也缓存住
      if (!list.length) cache = null;
      return list;
    }).catch(() => {
      cache = null;
      return [];
    });
  }
  return cache;
}

async function collectFontFamilies(): Promise<string[]> {
  const raw = process.platform === 'win32'
    ? await listWindowsFonts()
    : process.platform === 'darwin'
      ? await listMacFonts()
      : await listFcFonts();
  return [...new Set(raw.map((name) => name.trim()).filter(Boolean))];
}

/**
 * Windows：GDI+ 的 InstalledFontCollection 给的是真实字体族名。
 *
 * 输出统一转 UTF-8，否则中文族名在管道里会变成乱码。
 */
async function listWindowsFonts(): Promise<string[]> {
  // 用 Select-Object -ExpandProperty 而不是 `$_`：后者一旦经过外层 shell 会被吃掉
  const script = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; '
    + 'Add-Type -AssemblyName System.Drawing; '
    + '(New-Object System.Drawing.Text.InstalledFontCollection).Families | Select-Object -ExpandProperty Name';
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeout: 15_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
  );
  return stdout.split(/\r?\n/);
}

/** Linux：fontconfig 一行可能是「族名,样式名」，取前半部分 */
async function listFcFonts(): Promise<string[]> {
  const { stdout } = await execFileAsync('fc-list', [':', 'family'], {
    timeout: 15_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout.split(/\r?\n/).flatMap((line) => line.split(','));
}

/** macOS：优先 fontconfig（如果装了），否则用 system_profiler 的字体报告 */
async function listMacFonts(): Promise<string[]> {
  try {
    return await listFcFonts();
  } catch {
    const { stdout } = await execFileAsync('system_profiler', ['SPFontsDataType', '-json'], {
      timeout: 30_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout) as {
      SPFontsDataType?: Array<{ typefaces?: Array<{ family?: string }> }>;
    };
    return (parsed.SPFontsDataType ?? []).flatMap(
      (item) => (item.typefaces ?? []).map((face) => face.family ?? ''),
    );
  }
}
