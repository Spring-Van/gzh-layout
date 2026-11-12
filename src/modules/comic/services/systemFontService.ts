/**
 * 本机已安装字体族名。
 *
 * 主进程按平台枚举并缓存，渲染层再缓存一次 promise —— 水印 / 页码面板反复开关时
 * 不会每次都去拉一次 PowerShell。
 *
 * 枚举失败（非 Electron、命令不可用）返回空数组，调用方回落到内置字体栈，
 * 不影响功能，只是没法保证每个选项都真实存在。
 */

import { comicLongExport } from '@/api/comic'

let cache: Promise<string[]> | null = null

/**
 * 常见中文字体族名关键字。
 *
 * Windows 装完 Office 动辄两三百个字体，绝大多数是拉丁装饰字体，对漫画水印没用。
 * 下拉默认只显示这些关键字命中的字体；其余字体走「手动输入字体名」，自由填写不受限。
 *
 * 只挑中文字体：日文（Yu Gothic / MS Gothic）和韩文（Malgun Gothic）也带汉字字形，
 * 但简中字形往往不是用户想要的，默认不进下拉。
 */
const CHINESE_FONT_HINTS = [
  'yahei', 'jhenghei', 'simsun', 'simhei', 'kaiti', 'fangsong', 'songti', 'heiti',
  'dengxian', 'youyuan', 'yuanti', 'lisu', 'mingliu', 'stxingkai', 'stcaiyun',
  'stxinwei', 'stzhongsong', 'pingfang', 'hiragino', 'noto sans sc', 'noto serif sc',
  'source han', 'cjk', 'wenquanyi', 'wenkai', 'lxgw', 'smiley sans', 'zcool',
  'alibaba', 'harmonyos', 'misans', 'oppo sans', 'douyin', 'fz',
]

/** 字体族名是否像中文字体（族名本身含汉字，或命中常见中文字体关键字） */
export function isChineseFontFamily(name: string): boolean {
  if (/[\u3400-\u9FFF]/.test(name)) return true
  const lower = name.toLowerCase()
  return CHINESE_FONT_HINTS.some((hint) => lower.includes(hint))
}

/** 读取本机字体族名（已按中文排序并去重） */
export function loadSystemFonts(): Promise<string[]> {
  cache ??= fetchSystemFonts()
  return cache
}

async function fetchSystemFonts(): Promise<string[]> {
  try {
    const list = await comicLongExport.listFonts()
    if (!Array.isArray(list)) return []
    return [...new Set(list.map((name) => String(name).trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  } catch {
    // 失败不缓存：下次打开面板还能再试（主进程可能只是还没就绪）
    cache = null
    return []
  }
}
