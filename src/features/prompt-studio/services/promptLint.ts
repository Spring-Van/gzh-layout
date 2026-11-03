/**
 * 提示词本地静态检查（不调用模型）。
 * 目标是在用户敲字时就给出可操作的提醒，而不是等模型跑完才发现问题。
 */
import type { PromptLintIssue } from '../types'

/** 模糊、不可判定的措辞 */
const VAGUE_WORDS = ['尽量', '适当', '尽可能', '优秀', '高质量', '合理', '一些', '等等', '大概', '酌情']

/** 输出协议缺失的关键词 */
const OUTPUT_HINTS = ['格式', '长度', '字数', '语言', 'JSON', 'Markdown', '输出']

/** 边界缺失的关键词 */
const BOUNDARY_HINTS = ['不确定', '无法', '拒答', '转人工', '信息不足', '不要编造', '不得编造']

/** 变量占位符：{{变量名}} */
const VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g

/**
 * 扫描提示词，返回问题列表。
 * 只做确定性的规则判断，宁可少报也不误报。
 */
export function lintPrompt(content: string): PromptLintIssue[] {
  const issues: PromptLintIssue[] = []
  const text = content.trim()
  if (!text) return issues

  const vague = VAGUE_WORDS.filter(word => text.includes(word))
  if (vague.length) {
    issues.push({
      id: 'vague',
      level: 'warn',
      message: `出现无法判定的措辞：${vague.join('、')}`,
      hint: '换成可验证的描述，例如「不超过 300 字」「必须包含 3 个要点」。',
    })
  }

  if (!OUTPUT_HINTS.some(word => text.includes(word))) {
    issues.push({
      id: 'missing-output',
      level: 'warn',
      message: '没有明确的输出协议',
      hint: '补充格式、长度、语言，以及是否允许解释性开场。',
    })
  }

  if (!BOUNDARY_HINTS.some(word => text.includes(word))) {
    issues.push({
      id: 'missing-boundary',
      level: 'info',
      message: '没有写清信息不足或不确定时怎么处理',
      hint: '指定「先反问」或「按兜底规则继续」，避免模型自行编造。',
    })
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
