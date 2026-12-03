/**
 * 剧本正文 ⇄ 段落卡片。
 *
 * 剧本是**纯文本，一行一段**：卡片视图按换行切分，每张卡就是那一行文字本身 ——
 * 不解析 `##`、不解析 `- 旁白：`，不做任何结构假设。
 *
 * 为什么是「一行」而不是「空行隔开的一段」：剧本生成返回的就是逐行的 Markdown
 * （`## 场景 S01` / `### 1 场景信息` / `- 场景：…` 每行一条），全篇没有空行。
 * 按空行切的话整章只有一张卡，用户在卡里翻几十行，定位和改写都无从下手。
 * 空行本身不产卡片，它的换行归到下一段之前的原始空白里。
 *
 * 硬约束：库里的 `scriptDoc.content` 始终是这一个字符串，
 * `parseParagraphs` → `serializeParagraphs` 必须逐字节还原。
 * 因此每段除了 `text` 还存着它前后的原始空白（`before` / `after`），
 * 编辑正文不会碰到这些空白，往返才无损。
 */

export interface ScriptParagraph {
  /** 渲染 key，不落库 */
  id: string
  /** 段落正文（段内换行保留：编辑时 Shift+Enter 写进来的换行仍算同一张卡） */
  text: string
  /** 这一段之前的原始空白（含分隔空行、CRLF 的 `\r`） */
  before: string
  /** 这一段之后、下一段之前的原始空白（目前只用来存行尾 `\r`） */
  after: string
}

export interface ScriptParagraphDoc {
  paragraphs: ScriptParagraph[]
  /** 全文末尾的空白 */
  trailing: string
}

export function parseParagraphs(content: string): ScriptParagraphDoc {
  const lines = content.split('\n')
  const paragraphs: ScriptParagraph[] = []
  let pending = ''

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index]
    const isLast = index === lines.length - 1
    // 行尾 \r（CRLF）不算正文，跟换行一起收进间距，往返才不变字节
    const cr = raw.endsWith('\r') ? '\r' : ''
    const text = cr ? raw.slice(0, -1) : raw

    if (!text.trim()) {
      // 空行（或只有空格）不单独成卡，空白挂到下一段之前
      pending += raw + (isLast ? '' : '\n')
      continue
    }

    paragraphs.push({ id: `p${paragraphs.length}`, text, before: pending, after: '' })
    pending = cr + (isLast ? '' : '\n')
  }

  return { paragraphs, trailing: pending }
}

export function serializeParagraphs(doc: ScriptParagraphDoc): string {
  return doc.paragraphs.map((paragraph) => paragraph.before + paragraph.text + paragraph.after).join('') + doc.trailing
}

/** 改一段正文。 */
export function setParagraphText(paragraph: ScriptParagraph, text: string): boolean {
  if (paragraph.text === text) return false
  paragraph.text = text
  return true
}

/**
 * 与上一段合并：两行并成**一行**（直接拼接，不保留换行）。
 *
 * 🔴 不能拼成 `上一段\n这一段`：卡片是按换行切的，拼出换行等于没合并 ——
 * 切一次纯文本再切回卡片就会重新变成两张。合并的语义就是「这两行走同一张卡」。
 */
export function mergeParagraphUp(doc: ScriptParagraphDoc, index: number): boolean {
  if (index <= 0 || index >= doc.paragraphs.length) return false
  const previous = doc.paragraphs[index - 1]
  const current = doc.paragraphs[index]
  previous.text = `${previous.text}${current.text}`
  previous.after = current.after
  doc.paragraphs.splice(index, 1)
  return true
}

/** 生成不与现有段落冲突的渲染 id（同一行连点两次「插入」时 base 相同，得靠它去重）。 */
function uniqueId(doc: ScriptParagraphDoc, base: string): string {
  let id = base
  let counter = 2
  while (doc.paragraphs.some((paragraph) => paragraph.id === id)) {
    id = `${base}-${counter}`
    counter += 1
  }
  return id
}

/** 在光标处拆成两段：中间补一个换行。 */
export function splitParagraph(doc: ScriptParagraphDoc, index: number, offset: number): boolean {
  const paragraph = doc.paragraphs[index]
  if (!paragraph) return false
  const cut = Math.max(0, Math.min(offset, paragraph.text.length))
  const head = paragraph.text.slice(0, cut).replace(/\s+$/, '')
  const rest = paragraph.text.slice(cut).replace(/^\s+/, '')
  if (!head || !rest) return false

  const tail = paragraph.after
  paragraph.text = head
  paragraph.after = ''
  doc.paragraphs.splice(index + 1, 0, {
    id: uniqueId(doc, `${paragraph.id}-split`),
    text: rest,
    before: '\n',
    after: tail,
  })
  return true
}

/**
 * 删除一段。
 *
 * 不搬动相邻段的空白：下一段的 `before` 本来就是「它和前一段之间的分隔」，
 * 被删的那段消失后它自然接上前一段，间距正好。搬来搬去只会叠出多余空行。
 * 只有删第一段时要接管全文的前导空白，否则文件会从空行开头。
 */
export function removeParagraph(doc: ScriptParagraphDoc, index: number): boolean {
  const paragraph = doc.paragraphs[index]
  if (!paragraph) return false
  if (index === 0) {
    const next = doc.paragraphs[1]
    if (next) next.before = paragraph.before
  }
  doc.paragraphs.splice(index, 1)
  return true
}

/**
 * 在末尾追加一个空段落。
 *
 * 空段落只在内存里存在（渲染层给用户一个可下笔的位置），序列化后就是多一个换行；
 * 重新解析时空行不产卡片，所以「加了空段却没写」在切模式/重载后会自动收敛。
 */
export function appendParagraph(doc: ScriptParagraphDoc): ScriptParagraph {
  const paragraph: ScriptParagraph = {
    id: uniqueId(doc, `p${doc.paragraphs.length}-new`),
    text: '',
    before: '\n',
    after: '',
  }
  doc.paragraphs.push(paragraph)
  return paragraph
}

/** 在第 `index` 段之后插入一段空段落。 */
export function insertParagraphAfter(doc: ScriptParagraphDoc, index: number): ScriptParagraph | null {
  const base = doc.paragraphs[index]
  if (!base) return null
  const paragraph: ScriptParagraph = {
    id: uniqueId(doc, `${base.id}-new`),
    text: '',
    before: '\n',
    after: '',
  }
  doc.paragraphs.splice(index + 1, 0, paragraph)
  return paragraph
}

/** 一段的字数（去空白）。 */
export function paragraphWordCount(paragraph: ScriptParagraph): number {
  return paragraph.text.replace(/\s/g, '').length
}

/** 全文段落数（空段落也算，用户正在写的那段不该被忽略）。 */
export function paragraphCount(doc: ScriptParagraphDoc): number {
  return doc.paragraphs.length
}

/**
 * 在文本的选区位置插入一段内容，返回新文本与插入后的光标位置。
 *
 * 给「粘贴时清洗」用：手工改 textarea 内容必须自己算光标，写错一处就是丢字或覆盖用户内容。
 * 选区越界（浏览器偶尔给出负值 / 超出长度的值）一律钳到合法范围。
 */
export function insertTextAtSelection(
  text: string,
  insert: string,
  start: number,
  end: number,
): { text: string; caret: number } {
  const clamp = (value: number) => Math.max(0, Math.min(Number.isFinite(value) ? value : 0, text.length))
  const from = clamp(Math.min(start, end))
  const to = clamp(Math.max(start, end))
  return {
    text: text.slice(0, from) + insert + text.slice(to),
    caret: from + insert.length,
  }
}

/**
 * 清洗外部剧本文本：去掉行尾的「续行符」。
 *
 * 有些模型会把「一行一个语义单元」理解成 Markdown 的**硬换行**，于是给每行末尾补一个 `\`
 * （Markdown 规范里行尾反斜杠＝强制换行）。这个符号在聊天界面里看不见，
 * 复制粘贴时才冒出来，然后一路带进剧本、分镜、画面描述，用户还得手动逐行删。
 *
 * 只清**行尾**的反斜杠（连同它前后的空白），行内的反斜杠不动 —— 那可能是正文本身。
 * 这是有意的规范化（不是无损往返），所以只用于「外部内容进入系统」的入口
 * （模型生成结果 / 手动导入），不放进 `parseParagraphs`。
 */
export function stripScriptLineContinuation(text: string): string {
  if (!text || !text.includes('\\')) return text
  return text.replace(/[ \t\u3000]*\\+[ \t\u3000]*(?=\r?$)/gm, '')
}
