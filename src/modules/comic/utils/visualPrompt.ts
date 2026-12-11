/**
 * 画面描述的「可视图层」= 画面内容字段，且剔除转述类子句。
 *
 * 2026-12-11 定稿：绑定扫描、输入框资产高亮、生图正文的 `[图N]` 标注三处**共用同一份范围**，
 * 避免出现「绑定只认画面内容，但高亮/图号还标在台词、景别里」的口径分裂。
 *
 * 为什么按字符区间而不是返回一段拼好的文本：
 * - 高亮要把每处命中映射回原文下标（`data-offset`、`[图N]` 插入位置）；
 * - 转述子句被剔除后，剩下的片段并不是连续文本，必须保留原始偏移才能正确标注。
 */

/** 原文中的字符区间 `[start, end)`。 */
export interface TextRange {
  start: number
  end: number
}

/** 描述里的「新字段」行首：用来界定「画面内容」的值到哪一行结束。 */
const FIELD_LINE = /^(漫画版面|第\s*\d+\s*格|景别与镜头|表现元素|文字元素)\s*[:：]/
/** 「画面内容：」字段行（允许行首缩进；必须在 `FIELD_LINE` 之前判断）。 */
const CONTENT_LINE = /^(\s*)画面内容\s*[:：]/
/** Markdown 标题（`## 分镜 3`）不是画面内容的一部分。 */
const HEADING_LINE = /^#{1,6}\s/

/**
 * 转述类子句：名字只是被“说 / 发 / 收 / 想起”到，画面上看不到这个资产。
 *
 * 典型误绑：「屏幕上显示发给鸣野的信息」「屏幕出现鸣野的回复」「想起曾经向鸣野索要照片」。
 * 注意这里**不把“手机 / 屏幕 / 界面”单独当转述词**：它们本身是画面里的物件，
 * “贺司然拿出手机操作转账”“宁溪与舍友围在手机旁”都是真实出场。
 */
const REFERENCE_CLAUSE = /(消息|短信|聊天|群聊|对话|对话记录|回复|提到|想起|回忆|听说|电话|声音|画外|转述|引述|通知|留言|屏幕(?:上)?(?:显示|出现)|界面(?:上)?(?:显示|出现))/
/** 发送/接收类动词优先：这里的名字是收件人/发送者，不是画面形象。 */
const SEND_CLAUSE = /(发给|发送给|发来|来自|收到|转给|私信)/
/** “照片/视频/直播画面/画像/倒影”里能看到形象 —— 按模板的出场资产口径仍算出现。 */
const DEPICTION_CLAUSE = /(照片|相片|截图|视频|直播|画像|海报|倒影|合影|合照|全家福|画面中|画面里)/
/** 子句切分：一句里可能混着“画面”和“转述”，按标点切开分别判断。 */
const CLAUSE_PATTERN = /[^。；;，,\n]+[。；;，,\n]?/g

/** 这一句是不是“只有转述、没有形象”。 */
export function isReferenceOnlyClause(clause: string): boolean {
  const trimmed = clause.trim()
  if (!trimmed) return false
  if (SEND_CLAUSE.test(trimmed)) return true
  return REFERENCE_CLAUSE.test(trimmed) && !DEPICTION_CLAUSE.test(trimmed)
}

interface LineInfo {
  start: number
  text: string
}

function linesOf(prompt: string): LineInfo[] {
  const lines: LineInfo[] = []
  let start = 0
  for (const text of prompt.split('\n')) {
    lines.push({ start, text })
    start += text.length + 1
  }
  return lines
}

function mergeRanges(ranges: TextRange[]): TextRange[] {
  const ordered = [...ranges].sort((left, right) => left.start - right.start)
  const merged: TextRange[] = []
  for (const range of ordered) {
    if (range.end <= range.start) continue
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end)
    else merged.push({ ...range })
  }
  return merged
}

/** 把一行里保留下来的子句区间追加到 `out`（绝对下标）。 */
function pushClauseRanges(value: string, baseOffset: number, out: TextRange[]): void {
  for (const match of value.matchAll(CLAUSE_PATTERN)) {
    const clause = match[0]
    if (!clause.trim() || isReferenceOnlyClause(clause)) continue
    const start = baseOffset + (match.index ?? 0)
    out.push({ start, end: start + clause.length })
  }
}

/** 画面内容字段里保留下来的字符区间；`found` 区分“没有这个字段”和“字段为空”。 */
function contentRanges(prompt: string): { ranges: TextRange[]; found: boolean } {
  const ranges: TextRange[] = []
  let found = false
  let collecting = false
  for (const line of linesOf(prompt)) {
    const content = CONTENT_LINE.exec(line.text)
    if (content) {
      found = true
      collecting = true
      const valueStart = content[0].length
      pushClauseRanges(line.text.slice(valueStart), line.start + valueStart, ranges)
      continue
    }
    const trimmed = line.text.trim()
    if (FIELD_LINE.test(trimmed) || HEADING_LINE.test(trimmed)) {
      collecting = false
      continue
    }
    // 画面内容的值可能跨行（模型偶尔换行写），续行整行参与
    if (collecting) pushClauseRanges(line.text, line.start, ranges)
  }
  return { ranges: mergeRanges(ranges), found }
}

/**
 * 没有「画面内容：」字段时的兜底（外部 AI 粘贴的裸文本 / 旧描述）：
 * 退回旧的“可视图层”口径 —— 整段描述剔除 `文字元素` 段。
 */
function legacyRanges(prompt: string): TextRange[] {
  const ranges: TextRange[] = []
  let skipping = false
  for (const line of linesOf(prompt)) {
    const trimmed = line.text.trim()
    if (/^文字元素\s*[:：]/.test(trimmed)) {
      skipping = true
      continue
    }
    if (skipping && (/^第\s*\d+\s*格/.test(trimmed) || /^景别与镜头\s*[:：]/.test(trimmed) || /^##\s/.test(trimmed) || /^漫画版面\s*[:：]/.test(trimmed))) {
      skipping = false
    }
    if (!skipping) ranges.push({ start: line.start, end: line.start + line.text.length })
  }
  return mergeRanges(ranges)
}

/**
 * 「可视图层」的字符区间：画面内容（剔除转述类子句）。
 * 缺字段时退回 `legacyRanges`，保证外部文本不会整镜失扫/失标。
 */
export function visualContentRanges(prompt: string): TextRange[] {
  const content = contentRanges(prompt)
  return content.found ? content.ranges : legacyRanges(prompt)
}

/** 该命中是否完整落在某个可视区间里（高亮 / `[图N]` 标注用）。 */
export function containsVisualRange(ranges: readonly TextRange[], start: number, end: number): boolean {
  return ranges.some((range) => start >= range.start && end <= range.end)
}

/** 把区间拼回文本（绑定扫描的输入）。 */
export function visualScanText(prompt: string): string {
  if (!prompt.trim()) return ''
  return visualContentRanges(prompt)
    .map((range) => prompt.slice(range.start, range.end))
    .join('\n')
    .trim()
}
