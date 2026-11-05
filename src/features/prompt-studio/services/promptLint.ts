/**
 * 提示词本地静态检查（不调用模型）。
 * 既给出可操作的提醒，也承担交付门禁：block 级问题不修就不能交付。
 */
import type {
  DeliveryAssessment,
  FrameworkKey,
  PromptLintIssue,
  PromptReview,
} from '../types'
import { DELIVERY_GRADE_META } from '../types'

/** 模糊、不可判定的措辞 */
const VAGUE_WORDS = ['尽量', '适当', '尽可能', '优秀', '高质量', '合理', '一些', '等等', '大概', '酌情']

/** 输出协议缺失的关键词 */
const OUTPUT_HINTS = ['格式', '长度', '字数', '语言', 'JSON', 'Markdown', '输出']

/** 完成定义的关键词 */
const DONE_HINTS = ['完成定义', 'Done', '完成', '验收', '自检', 'Check']

/** 边界缺失的关键词 */
const BOUNDARY_HINTS = ['不确定', '无法', '拒答', '转人工', '信息不足', '不要编造', '不得编造']

/** 验收或自检缺失的关键词 */
const CHECK_HINTS = ['自检', '检查', '验证', '示例', 'Check']

/**
 * 阻断式前置：要求先得到用户答复才能开始产出。
 * 这类写法的后果是「拿到提示词的人必须先回答问题才有结果」，属于不修就不能交付。
 * 规则刻意写得窄：只认「先确认再输出 / 首次输出前确认 / 未确认就停止」，避免误伤
 * 「信息不足时按兜底规则继续」这种合法写法。
 */
const PENDING_CONFIRM_RES: RegExp[] = [
  /(?:先|需|请)[^\n。；]{0,8}(?:逐项)?(?:向用户)?(?:确认|答复)[^\n。；]{0,10}(?:后|才|再)/,
  /首次输出前[^\n。；]{0,12}(?:确认|答复|提问)/,
  /待确认(?:事项|项|清单)[^\n。；]{0,12}(?:未|前|后)[^\n。；]{0,12}(?:不|停止|再)/,
  /未(?:全部|经)?确认[^\n。；]{0,10}(?:不输出|停止|只提问|则停止)/,
]

/** 需要分节结构的骨架 */
const STRUCTURED_FRAMEWORKS: FrameworkKey[] = ['structured', 'code', 'agent', 'generic']

/** 变量占位符：{{变量名}} */
const VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g

/** 行首列表符号 */
const LIST_PREFIX_RE = /^(?:[-*+]|\d+[.、)])\s+/

/** 说明行的线索词：能说明「下面是用来替换的内容」 */
const EXPLAIN_HINTS = ['以下', '下面', '如下', '输入', '提供', '原文', '素材', '内容', '正文', '文本']

/** 去掉行首列表符号与空白，得到这一行的纯文本 */
function bareLabel(line: string): string {
  return line.trim().replace(LIST_PREFIX_RE, '').trim()
}

/** 模板占位符的典型措辞：括号里写的是「给作者看的指令」，而不是一个名词标签 */
const PLACEHOLDER_HINTS = ['说明', '描述', '填写', '填入', '写上', '写出', '给出', '列举', '列出', '一句话', '具体', '你的', '补充内容']

/**
 * 【】里的内容是「等人填空的描述性模板」，还是节标题/变量说明？
 * 判据看括号里写了什么，而不是看它占不占一整行：
 * 【章节原文】【分析范围】是结构；【一句话说明要达成的最终结果】才是待填模板。
 */
function isPlaceholderBody(body: string): boolean {
  const label = body.trim()
  if (!label) return true
  if (label.length > 24) return true
  if (/[。！？；]/.test(label)) return true
  return PLACEHOLDER_HINTS.some(hint => label.includes(hint))
}

/** 独占一行的短标签（【章节原文】这种）：变量说明或正文小标题，不按占位符拦下 */
function isLabelLine(line: string): boolean {
  const match = /^【([^】]*)】$/.exec(bareLabel(line))
  return Boolean(match) && !isPlaceholderBody(match?.[1] ?? '')
}

/**
 * 未替换的模板占位符。
 * 逐个检查每一处【…】的括号内容，变量占位符 {{变量名}} 不在此列——它由调用方替换。
 */
function hasTemplatePlaceholder(text: string): boolean {
  if (/\[TODO\]/.test(text)) return true
  return [...text.matchAll(/【([^】]*)】/g)].some(match => isPlaceholderBody(match[1]))
}

/**
 * 上一行能不能充当变量的说明行。
 * 认四种：短标签【xxx】、Markdown 标题、含冒号的短句、带线索词的短句。
 */
function explainsVariable(lines: string[], index: number): boolean {
  const raw = lines[index - 1]
  if (raw === undefined) return false
  if (isLabelLine(raw)) return true
  const label = bareLabel(raw)
  if (!label) return false
  // 上一行本身也是裸变量，不能当作说明
  if (/^\{\{[^{}]*\}\}$/.test(label.replace(/[\s，。；、,.;:：]/g, ''))) return false
  if (/^#{1,6}\s+\S/.test(raw.trim())) return true
  if (label.length > 40) return false
  // 以冒号收尾（「用户提供的章节原文：」）或很短的「标签：」才算说明；
  // 「自检：每个决策都有责任人和截止时间。」这类正文句子不算
  if (/[：:]\s*$/.test(label)) return true
  if (label.length <= 20 && /[：:]/.test(label)) return true
  return EXPLAIN_HINTS.some(hint => label.includes(hint))
}

/**
 * 找出没有任何说明的裸变量。
 * 判定刻意保守：变量独占一行、且上一行既不是标签也不是说明句时才算，避免误伤行内写法。
 */
function findBareVariables(text: string): string[] {
  const lines = text.split('\n')
  const bare: string[] = []
  lines.forEach((line, index) => {
    const names = [...line.matchAll(VARIABLE_RE)].map(match => match[1])
    if (!names.length) return
    // 同一行还有别的文字 → 视为行内说明，通过
    const rest = line.replace(VARIABLE_RE, '').replace(/[\s，。；、,.;:：!！?？（）()\[\]【】-]/g, '')
    if (rest) return
    if (explainsVariable(lines, index)) return
    bare.push(...names)
  })
  return [...new Set(bare)]
}

/**
 * 扫描提示词，返回问题列表。
 * 只做确定性的规则判断，宁可少报也不误报。
 * @param frameworkKey 已知骨架时额外检查分节结构；视觉类不做标题检查；
 *   不传视为契约未知，缺输出契约降为提醒（优化模式下类型判不出来时的口径）
 */
export function lintPrompt(content: string, frameworkKey?: FrameworkKey): PromptLintIssue[] {
  const issues: PromptLintIssue[] = []
  const text = content.trim()
  if (!text) return issues

  const placeholder = hasTemplatePlaceholder(text)
  if (placeholder) {
    issues.push({
      id: 'placeholder',
      level: 'block',
      message: '还有未替换的模板占位符',
      hint: '把【】里给人看的描述换成具体需求，或直接删掉该段。{{变量名}} 不在此列：它是留给程序替换的占位符，保留原样即可。',
    })
  }

  const opens = (text.match(/\{\{/g) ?? []).length
  const closes = (text.match(/\}\}/g) ?? []).length
  if (opens !== closes || /\{\{\s*\}\}/.test(text)) {
    issues.push({
      id: 'unclosed-variable',
      level: 'block',
      message: '变量占位符没有闭合或名称为空',
      hint: '每个变量都写成 {{变量名}}，左右成对且名称不能为空。',
    })
  }

  const vague = VAGUE_WORDS.filter(word => text.includes(word))
  if (vague.length) {
    issues.push({
      id: 'vague',
      level: 'block',
      message: `出现无法判定的措辞：${vague.join('、')}`,
      hint: '换成可验证的描述，例如「不超过 300 字」「必须包含 3 个要点」。',
    })
  }

  /** 只有角色对话与人格代理允许出现角色设定，其余产物出现即视为默认角色套路 */
  const roleAllowed = frameworkKey === 'persona' || frameworkKey === 'agent'
  const hasRoleSection = /^\s*(?:#{1,4}\s*)?(?:Role|角色定位|角色设定|角色扮演)\s*[:：]/im.test(text)
  const hasIdentity = /你(?:\s*是|\s*是一名|\s*是一位|\s*现在扮演|\s*将扮演|\s*作为一个)/.test(text)
  if (!roleAllowed && (hasRoleSection || hasIdentity)) {
    issues.push({
      id: 'role-default',
      level: 'block',
      message: '出现角色设定，但当前产物不需要角色',
      hint: '删掉角色段，把身份描述换成目标、方法、约束或分析视角；只有 persona/agent 才保留角色。',
    })
  }

  /** 画面类与角色对话不按文本契约检查输出协议、自检与边界措辞 */
  const relaxed = frameworkKey === 'visual' || frameworkKey === 'persona'
  /**
   * 骨架未知（优化模式没判出类型）时，无法确定「该不该有文本契约」，
   * 只提醒不阻塞；否则图像/视频/代码类提示词会被文本口径误判而永远卡在草稿。
   */
  const contractUnknown = !frameworkKey

  if (!relaxed && !OUTPUT_HINTS.some(word => text.includes(word))) {
    issues.push({
      id: 'missing-output',
      level: contractUnknown ? 'warn' : 'block',
      message: '没有明确的输出契约',
      hint: contractUnknown
        ? '未识别出提示词类型，无法判断该写哪类契约；补一句类型说明，或补格式/长度/语言中的至少一项。'
        : '补充格式、长度或语言中的至少一项，并说明是否允许解释性开场。',
    })
  }

  if (!relaxed && !DONE_HINTS.some(word => text.includes(word))) {
    issues.push({
      id: 'missing-done',
      level: 'warn',
      message: '没有完成定义或验收条件',
      hint: '写清什么状态算完成，以及交付前必须检查的项。',
    })
  }

  if (!relaxed && !CHECK_HINTS.some(word => text.includes(word))) {
    issues.push({
      id: 'missing-check',
      level: 'warn',
      message: '没有自检或示例',
      hint: '补一段自检清单，或给一个最小输入 → 预期输出的示例。',
    })
  }

  if (!relaxed && !BOUNDARY_HINTS.some(word => text.includes(word))) {
    issues.push({
      id: 'missing-boundary',
      level: 'warn',
      message: '没有写清信息不足或不确定时怎么处理',
      hint: '写明兜底规则：按哪个默认值继续、输出降到什么形态，避免模型自行编造或停在提问。',
    })
  }

  if (PENDING_CONFIRM_RES.some(re => re.test(text))) {
    issues.push({
      id: 'pending-confirmation',
      level: 'block',
      message: '含「先确认再输出」的前置条件，提示词无法一次执行',
      hint: '把未定的口径写成默认取值并标注为假设，或改成「满足什么条件就走哪个分支」的判定规则。',
    })
  }

  if (frameworkKey && STRUCTURED_FRAMEWORKS.includes(frameworkKey)) {
    const headings = text.split('\n').filter(line => /^\s*#{1,3}\s+\S/.test(line))
    if (headings.length < 3) {
      issues.push({
        id: 'missing-structure',
        level: 'warn',
        message: '缺少契约分节结构',
        hint: '按 Goal / Done / Method / Output / Check 分节，避免整篇混成一段。',
      })
    }
  }

  const wantsShort = /简短|不超过|精简|一句话/.test(text)
  const wantsLong = /详细|完整|展开|全面|深入/.test(text)
  if (wantsShort && wantsLong) {
    issues.push({
      id: 'conflict',
      level: 'warn',
      message: '同时要求「简短」和「详细」，可能互相抵消',
      hint: '把它们拆到不同段落，或明确哪个优先。',
    })
  }

  const variables = [...text.matchAll(VARIABLE_RE)].map(match => match[1])
  const duplicated = variables.filter((name, index) => variables.indexOf(name) !== index)
  if (duplicated.length) {
    issues.push({
      id: 'duplicate-variable',
      level: 'info',
      message: `变量重复出现：${[...new Set(duplicated)].join('、')}`,
      hint: '确认是刻意复用；若只是粘贴重复，删掉多余的一处。',
    })
  }

  const bare = findBareVariables(text)
  if (bare.length) {
    issues.push({
      id: 'bare-variable',
      level: 'warn',
      message: `变量没有说明：${bare.map(name => `{{${name}}}`).join('、')}`,
      hint: '在变量上一行补说明，写成「【变量名】」或「用户提供的章节原文」，写清它是什么、拿来做什么；固定要求不要做成变量。',
    })
  }

  const longParagraphs = text
    .split(/\n{2,}/)
    .filter(paragraph => paragraph.length > 120 && !/^\s*(?:\d+[.、)]|[-*])/m.test(paragraph))
  if (longParagraphs.length) {
    issues.push({
      id: 'long-paragraph',
      level: 'info',
      message: `有 ${longParagraphs.length} 段超过 120 字且没有编号`,
      hint: '拆成编号短句，模型更容易逐条遵守。',
    })
  }

  return issues
}

/** 提取提示词里的全部变量名（去重，保持出现顺序） */
export function extractVariables(content: string): string[] {
  const names = [...content.matchAll(VARIABLE_RE)].map(match => match[1])
  return [...new Set(names)]
}

/**
 * 评估交付等级；不调用模型，只汇总本地检查与评分结果。
 * @param review AI 评分，未评分时按草稿处理
 * @param content 当前正文
 * @param verified 是否已有至少两次试跑记录，用于区分「可回归」
 * @param frameworkKey 已知骨架时按对应口径检查，画面类不按文本契约判定
 */
export function assessDelivery(
  review: PromptReview | null,
  content: string,
  verified = false,
  frameworkKey?: FrameworkKey,
): DeliveryAssessment {
  const meta = (grade: DeliveryAssessment['grade']): DeliveryAssessment => ({
    grade,
    label: DELIVERY_GRADE_META[grade].label,
    reasons: [],
  })

  if (!content.trim()) {
    return { ...meta('draft'), reasons: ['正文还是空的'] }
  }

  const localBlocks = lintPrompt(content, frameworkKey).filter(issue => issue.level === 'block')
  if (localBlocks.length) {
    return { ...meta('draft'), reasons: localBlocks.map(issue => issue.message) }
  }

  if (!review) {
    return { ...meta('draft'), reasons: ['还没有评分'] }
  }

  if (review.total < 60) {
    return { ...meta('draft'), reasons: [`评分 ${review.total} 低于 60`] }
  }

  if (review.total < 80) {
    return { ...meta('reviewable'), reasons: [`评分 ${review.total}，需达到 80`] }
  }

  const reasons = [
    ...(review.blockers ?? []).map(item => `阻塞项：${item}`),
    ...review.items
      .filter(item => item.max > 0 && item.score / item.max < 0.6)
      .map(item => `${item.label} 不足 60%`),
    ...lintPrompt(content, frameworkKey)
      .filter(issue => issue.level === 'warn')
      .map(issue => issue.message),
  ]

  if (reasons.length) return { ...meta('reviewable'), reasons }
  return verified ? meta('regressable') : meta('deliverable')
}
