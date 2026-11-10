/**
 * 自由编辑的「我的贴纸」库：纯函数，不碰 DOM / localStorage 以外的东西。
 *
 * 为什么要存本地：用户上传一张贴纸，多半是想反复用（同一套表情、同一个 logo）。
 * 只塞到画布上，下次进来就得重传一遍。
 *
 * 存储口径：`localStorage` 单条 dataURL。贴纸是几十 KB 以内的小图（PNG / WebP / SVG），
 * 40 张封顶 —— 浏览器 / Electron 的 5MB 配额下够用，也不会让读取变慢。
 * 超限只提示「删几个旧的」，不静默丢弃。
 */

/** 一条自定义贴纸。`dataUrl` 是唯一内容，`id` 只用于删除定位。 */
export interface SavedSticker {
  id: string
  name: string
  dataUrl: string
  createdAt: number
}

/** 存储键：贴纸属于「这个人」，不跟项目走，所以不带 projectId。 */
export const STICKER_LIBRARY_KEY = 'comic-adjust-stickers'
/** 最多存几张：超过就按「新的在前」截断。 */
export const STICKER_LIBRARY_LIMIT = 40
/** 单张 dataURL 的字符上限（≈ 512KB 二进制）。再大就不是贴纸了，是会拖慢画布的大图。 */
export const STICKER_MAX_DATA_URL = 700_000

/**
 * 解析本地存的贴纸库。任何一处脏数据都不能让整个库消失：
 * 逐条校验，坏条目丢掉、好条目留下（localStorage 可能被手改、被旧版本写坏）。
 */
export function parseStickerLibrary(raw: string | null | undefined): SavedSticker[] {
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const list: SavedSticker[] = []
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Partial<SavedSticker>
    if (typeof entry.id !== 'string' || !entry.id) continue
    if (typeof entry.dataUrl !== 'string' || !entry.dataUrl.startsWith('data:image/')) continue
    list.push({
      id: entry.id,
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : '贴纸',
      dataUrl: entry.dataUrl,
      createdAt: Number(entry.createdAt) || 0,
    })
  }
  return list.slice(0, STICKER_LIBRARY_LIMIT)
}

/**
 * 加一张贴纸：**同一张图不重复存**（同一张表情贴两次也只占一条），新的排最前面。
 * 返回新数组，输入不被改写 —— 组件里直接赋回 ref 即可。
 */
export function addStickerToLibrary(
  list: SavedSticker[],
  sticker: SavedSticker,
  limit = STICKER_LIBRARY_LIMIT,
): SavedSticker[] {
  if (list.some((item) => item.dataUrl === sticker.dataUrl)) return list
  return [sticker, ...list].slice(0, limit)
}

/** 删一张：按 id 过滤。 */
export function removeStickerFromLibrary(list: SavedSticker[], id: string): SavedSticker[] {
  return list.filter((item) => item.id !== id)
}

/** 上传前的校验：返回错误文案，通过则返回 null。 */
export function validateStickerDataUrl(dataUrl: string, limit = STICKER_MAX_DATA_URL): string | null {
  if (!dataUrl.startsWith('data:image/')) return '只支持图片文件（PNG / WebP / SVG）'
  if (dataUrl.length > limit) return '贴纸太大了（超过 500KB），换一张更小的图'
  return null
}

/** 生成 id：时间戳 + 随机后缀，够 uniqueness 且可读。 */
export function nextStickerId(seed: number = Date.now(), random: number = Math.random()): string {
  const tail = Math.floor(random * 0x100000).toString(36).padStart(4, '0')
  return `st-${seed.toString(36)}-${tail}`
}
