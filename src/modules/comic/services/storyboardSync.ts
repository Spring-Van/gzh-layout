import { v4 as uuidv4 } from 'uuid'
import {
  mergeParagraphUp,
  parseParagraphs,
  removeParagraph,
  serializeParagraphs,
  setParagraphText,
  splitParagraph,
} from '@comic/utils/scriptParagraphs'
import type {
  LongProjectChapterDoc,
  LongProjectPanelArtwork,
  LongProjectStoryboardPanel,
  LongProjectStoryboardRun,
} from '@comic/types'

/**
 * 剧本 ⇄ 分镜 的行同步（2026-11-25 定稿）。
 *
 * 🔴 模型：**剧本是唯一文本事实来源**，分镜是剧本行的投影。
 *   - 一行剧本 = 一个分镜页，`panel.scriptLine` 记行号、`panel.content` 就是那一行的文本；
 *   - 分镜不再有自己的文本协议（没有 `画面：` / `对白：` / `出场资产：` 页块，没有 cells）；
 *   - 分镜里的增删拆合都是**改剧本行**，改完再同步；
 *   - 画面语言由「提示词 → 批量推导画面」从这一行文本翻译，写 `artwork.imagePrompt`。
 *
 * 为什么不按行号硬对位：剧本行没有稳定 id（`parseParagraphs` 的 `p0/p1` 是渲染 id，不落库），
 * 而合并/拆分会让后面所有行整体位移。按索引认页的话，插入一行就会让后面每一页的图和描述错配。
 * 因此对位是**文本优先、行号兜底**：
 *   ① 行文本与某页当前的 content 逐字相同 → 认这一页（保住图与描述）；
 *   ② 认不到再按 `scriptLine` 最近的未认领页兜底（改字、合并后的新行都靠它保住图）；
 *   ③ 都认不到才新建（拆分出来的后半段就是新页）。
 */

export interface ScriptLine {
  /** 在剧本里的行号（0 起，空行不计） */
  index: number
  text: string
}

/** 剧本正文 → 行数组（与剧本页签的卡片口径完全一致：逐行切、空行不产）。 */
export function readScriptLines(content: string): ScriptLine[] {
  return parseParagraphs(content).paragraphs.map((paragraph, index) => ({ index, text: paragraph.text }))
}

/**
 * 提示词里的行号分隔符：剧本渲染成 `12｜正文`。
 *
 * 为什么要把行号印进正文（2026-11-26）：只给一句「第 N 个非空行 = 分镜 N」的说明头，
 * 模型会**按情节段落估**位置而不是真的数行 —— 真实数据里 50 行剧本，高中段实际 14~25
 * 被写成 18~31、办公室实际 37~41 写成 42~46，整体漂 4~6 行。出处一错，
 * 绑定的资产就跟分镜完全对不上。印上行号后模型只需引用看得见的数字。
 *
 * 用全角竖线而不是 `[12] / #12 / 12.`：中文正文里几乎不出现全角竖线，
 * 而模板里「键=值｜键=值」已把「竖线前是标签」的读法教给模型，正好同构。
 */
export const SCRIPT_LINE_SEPARATOR = '｜'

/** 一行剧本 → 提示词里的带号形态（行号从 1 起，与 `panel.scriptLine` 同口径）。 */
export function formatScriptLineWithNumber(line: ScriptLine): string {
  return `${line.index + 1}${SCRIPT_LINE_SEPARATOR}${line.text.trim()}`
}

/**
 * 剥掉原句开头被模型顺手抄进来的行号（`12｜把外套甩在椅背上` → `把外套甩在椅背上`）。
 *
 * 行号是给模型看的坐标，不属于原文。不剥就会出现「出处里每条原句都少一个字」的假象：
 * 归一化后仍带 `12｜`，全章任何一行都匹配不上 → 出处整条作废 → 绑定全空。
 * 也兼容 `分镜 12｜`、`第12行｜`、半角 `|` 这几种写法。
 */
export function stripScriptLineNumberPrefix(text: string): string {
  return String(text ?? '').replace(/^\s*(?:分镜|第)?\s*\d+\s*(?:行)?\s*[｜|]\s*/, '')
}

export interface StoryboardSyncResult {
  /** 同步后的分镜（order 已重排为 1..N） */
  panels: LongProjectStoryboardPanel[]
  /** 新建页数（剧本里新出现的行） */
  created: number
  /** 沿用了已有页的行数 */
  reused: number
  /** 因为剧本行没了而被移除的旧页（成图不在这里删，由调用方决定） */
  removed: LongProjectStoryboardPanel[]
}

/** 页面与行的文本比对口径：去掉首尾空白（用户改行时多打一个空格不该换页）。 */
function lineKey(text: string): string {
  return (text ?? '').trim()
}

/**
 * 按剧本行同步分镜数组。
 *
 * 幂等：同样的剧本 + 已经同步过的分镜再跑一次，返回的 panels 与输入逐项等价（id 不变）。
 * 纯函数，不落库、不动 panelArtworks。
 */
export function syncPanelsFromScript(
  lines: ScriptLine[],
  existing: LongProjectStoryboardPanel[],
): StoryboardSyncResult {
  const claimed = new Map<number, LongProjectStoryboardPanel>()
  const taken = new Set<string>()

  // ① 文本优先：改字之后的行靠 ② 兜底，没改字的行走这一轮，插入/删除行都不会让它错位
  const byText = new Map<string, LongProjectStoryboardPanel[]>()
  for (const panel of existing) {
    const key = lineKey(panel.content)
    const bucket = byText.get(key)
    if (bucket) bucket.push(panel)
    else byText.set(key, [panel])
  }
  for (const line of lines) {
    const bucket = byText.get(lineKey(line.text))
    if (!bucket?.length) continue
    // 同一段文本出现多次时，取行号最接近的那一页，避免把后一页的图认给前一行
    let best = 0
    for (let index = 1; index < bucket.length; index += 1) {
      if (distance(bucket[index], line.index) < distance(bucket[best], line.index)) best = index
    }
    const [panel] = bucket.splice(best, 1)
    claimed.set(line.index, panel)
    taken.add(panel.id)
  }

  // ② 行号兜底：改过字、被合并的行认不到文本，就近认领剩下的页（保住已成的图）
  const rest = existing.filter((panel) => !taken.has(panel.id))
  for (const line of lines) {
    if (claimed.has(line.index) || !rest.length) continue
    let best = 0
    for (let index = 1; index < rest.length; index += 1) {
      if (distance(rest[index], line.index) < distance(rest[best], line.index)) best = index
    }
    const [panel] = rest.splice(best, 1)
    claimed.set(line.index, panel)
    taken.add(panel.id)
  }

  let created = 0
  let reused = 0
  const panels = lines.map((line, position) => {
    const matched = claimed.get(line.index)
    if (!matched) {
      created += 1
      const panel: LongProjectStoryboardPanel = {
        id: uuidv4(),
        order: position + 1,
        content: line.text,
        scriptLine: line.index,
        assetBindings: [],
      }
      return panel
    }
    reused += 1
    return { ...matched, order: position + 1, scriptLine: line.index, content: line.text }
  })

  return { panels, created, reused, removed: existing.filter((panel) => !taken.has(panel.id)) }
}

/** 行号差：没有 scriptLine 的旧页视为最远（只能靠文本认领）。 */
function distance(panel: LongProjectStoryboardPanel, lineIndex: number): number {
  return typeof panel.scriptLine === 'number' ? Math.abs(panel.scriptLine - lineIndex) : Number.MAX_SAFE_INTEGER
}

// ========== 已出图行的结构锁定 ==========

/**
 * 一页是否**已经出过图**：有候选图，或已经选中过一张。
 *
 * 这是「结构操作能不能在剧本页签做」的唯一判据。出过图的页，合并 / 拆分 / 删除必须走分镜页签 ——
 * 只有那边会把成图并集迁移到保留页、把描述标 stale、给 8 秒撤销。
 * 在剧本页签直接改文本等于绕过这一整套保护：被合并/删除掉的那一页的图会变成孤儿（界面上再也看不到）。
 */
export function panelHasImages(artwork?: LongProjectPanelArtwork): boolean {
  if (!artwork) return false
  return (artwork.generatedImageIds?.length ?? 0) > 0 || Boolean(artwork.selectedImageId)
}

/**
 * 本章「已出图」的剧本行号（0 基，升序）。
 *
 * 行号取 `panel.scriptLine`（剧本是文本源，同步后恒为最新行号；缺字段的旧页按 order 兜底）。
 * 调用方拿它跟剧本页签的行号对齐，锁住这些行的合并 / 拆分 / 删除。
 */
export function collectImageLines(
  run: LongProjectStoryboardRun | undefined,
  artworks: readonly LongProjectPanelArtwork[],
): number[] {
  if (!run) return []
  const imagePanelIds = new Set(
    artworks
      .filter((artwork) => artwork.chapterId === run.chapterId && panelHasImages(artwork))
      .map((artwork) => artwork.panelId),
  )
  if (!imagePanelIds.size) return []
  return run.panels
    .filter((panel) => imagePanelIds.has(panel.id))
    .map((panel) => (typeof panel.scriptLine === 'number' ? panel.scriptLine : Math.max(0, panel.order - 1)))
    .sort((a, b) => a - b)
}

export interface ScriptLineLock {
  /** 本行已出图：拆分 / 删除只能在分镜页签做 */
  locked: boolean
  /** 本行或上一行已出图：合并只能在分镜页签做（合并会吃掉其中一页的图） */
  mergeLocked: boolean
}

/** 某一行剧本的结构操作锁定状态（行号 0 基）。 */
export function resolveScriptLineLock(lockedLines: ReadonlySet<number>, index: number): ScriptLineLock {
  return {
    locked: lockedLines.has(index),
    mergeLocked: lockedLines.has(index) || lockedLines.has(index - 1),
  }
}

// ========== 剧本行编辑（分镜侧的结构操作都落在这里） ==========

/**
 * 写剧本文档（不存在时按「手动编写」建一份，与剧本页签的 upsert 口径一致；不动章节 stage）。
 *
 * 分镜侧改文本、合并、拆分、删除都要写剧本，且必须与 `storyboardRuns.panels` 在同一次
 * mutate 里落库 —— 分成两次写会出现「剧本已改、分镜未改」的中间态，被剧本监听拿去重建分镜。
 */
export function upsertScriptDoc(
  list: LongProjectChapterDoc[],
  chapterId: string,
  content: string,
): LongProjectChapterDoc[] {
  const existing = list.find((item) => item.chapterId === chapterId)
  if (existing) {
    if (existing.content === content) return list
    return list.map((item) => item.chapterId === chapterId ? { ...item, content, updatedAt: Date.now() } : item)
  }
  if (!content.trim()) return list
  const now = Date.now()
  return [...list, {
    id: uuidv4(),
    chapterId,
    content,
    modelId: '',
    templateId: '',
    prompt: '',
    sourceContent: '',
    sourceWordCount: 0,
    status: 'completed' as const,
    source: 'handwritten' as const,
    createdAt: now,
    updatedAt: now,
  }]
}

/** 改一行正文（保留该行前后的原始空白，往返不丢字节）。 */
export function updateScriptLine(content: string, index: number, text: string): string {
  const doc = parseParagraphs(content)
  const paragraph = doc.paragraphs[index]
  if (!paragraph) return content
  if (!setParagraphText(paragraph, text)) return content
  return serializeParagraphs(doc)
}

/**
 * 把第 `start` 行起的 `count` 行合并成一行（直接拼接，不保留换行 —— 合并的语义就是「走同一张卡」）。
 * 返回新全文；行数不足时原样返回。
 */
export function mergeScriptLines(content: string, start: number, count: number): string {
  const doc = parseParagraphs(content)
  if (count < 2 || start < 0 || start + count > doc.paragraphs.length) return content
  for (let index = start + count - 1; index > start; index -= 1) mergeParagraphUp(doc, index)
  return serializeParagraphs(doc)
}

/** 把第 `index` 行替换成 `parts` 多行（第一个替换原行，其余依次插入到后面）。 */
export function splitScriptLineInto(content: string, index: number, parts: string[]): string {
  const doc = parseParagraphs(content)
  const paragraph = doc.paragraphs[index]
  if (!paragraph || parts.length < 2) return content
  const [head, ...rest] = parts
  paragraph.text = head
  // 行尾的 \r 归给最后一行，中间的换行都走 before
  const tail = paragraph.after
  paragraph.after = ''
  // 正序插入：每次都插在「上一段之后」的同一相对位置，顺序才不会颠倒
  for (let offset = 0; offset < rest.length; offset += 1) {
    doc.paragraphs.splice(index + 1 + offset, 0, {
      id: `${paragraph.id}-split-${offset}`,
      text: rest[offset],
      before: '\n',
      after: offset === rest.length - 1 ? tail : '',
    })
  }
  return serializeParagraphs(doc)
}

/** 按字符偏移把一行拆成两行（分镜「拆分」在光标处的快捷路径）。 */
export function splitScriptLineAt(content: string, index: number, offset: number): string {
  const doc = parseParagraphs(content)
  if (!splitParagraph(doc, index, offset)) return content
  return serializeParagraphs(doc)
}

/** 删除一行。 */
export function removeScriptLine(content: string, index: number): string {
  const doc = parseParagraphs(content)
  if (!removeParagraph(doc, index)) return content
  return serializeParagraphs(doc)
}
