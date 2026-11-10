/**
 * 需求报告的文本拼装与「待确认口径」闭环。
 *
 * 背景：报告里的 unknowns 如果没人回答，就会以「先向用户确认」的形式回流进提示词正文，
 * 让产物无法一次执行完。这里的口径是：未回答的条目必须落成默认取值并标注为假设，
 * 报告文本永远是下游（关键指令 / 初稿）唯一的输入。
 */
import type { RequirementAnalysis, RequirementUnknown } from '../types'

/** 口径小节的固定标题：既用于生成，也用于「只替换这一段」 */
export const ANSWERS_SECTION_TITLE = '## 口径与默认取值'

/** 模型没给 suggest 时的兜底口径：宁可写得空一点，也不要再抛回给用户 */
export const FALLBACK_ANSWER = '按本报告已写明的通用做法执行，不再向用户确认'

/** 还没有答复的条目；有值表示流程可以继续往下走 */
export function unresolvedUnknowns(analysis: RequirementAnalysis | null): RequirementUnknown[] {
  if (!analysis) return []
  return analysis.card.unknowns.filter(item => !item.answer?.trim())
}

/** 是否有未确认口径 */
export function hasUnresolved(analysis: RequirementAnalysis | null): boolean {
  return unresolvedUnknowns(analysis).length > 0
}

/** 这条口径最终会被写成什么：用户答复 > 模型建议默认值 > 兜底 */
export function resolvedText(unknown: RequirementUnknown): string {
  return unknown.answer?.trim() || unknown.suggest?.trim() || FALLBACK_ANSWER
}

/** 界面回填用：把已有答复整理成「条目序号 → 文本」 */
export function answersFor(analysis: RequirementAnalysis | null): Record<number, string> {
  const record: Record<number, string> = {}
  analysis?.card.unknowns.forEach((item, index) => {
    if (item.answer?.trim()) record[index] = item.answer.trim()
  })
  return record
}

/**
 * 把答复写进需求卡（纯函数，不改入参）。
 * @param answers 条目序号 → 用户输入
 * @param fillDefaults 未填写的条目直接用 suggest 补上（「全部用默认值」路径）
 */
export function withAnswers(
  analysis: RequirementAnalysis,
  answers: Record<number, string>,
  fillDefaults = false,
): RequirementAnalysis {
  const unknowns = analysis.card.unknowns.map((item, index) => {
    const typed = answers[index]?.trim()
    if (typed) return { ...item, answer: typed, answerSource: 'user' as const }
    if (fillDefaults) return { ...item, answer: resolvedText(item), answerSource: 'default' as const }
    return item
  })
  return { ...analysis, card: { ...analysis.card, unknowns } }
}

/** 是否有条目仍是「未回答」状态但已有默认值可写 */
export function answersSection(analysis: RequirementAnalysis): string {
  const items = analysis.card.unknowns
  if (!items.length) return `${ANSWERS_SECTION_TITLE}\n- 无`
  const lines = items.map(item => {
    const text = resolvedText(item)
    if (!item.answer?.trim()) {
      return `- ${item.field}：${text}（未确认，按默认取值执行）`
    }
    return `- ${item.field}：${text}（${item.answerSource === 'default' ? '采用建议默认值，视为假设' : '用户确认'}）`
  })
  return [ANSWERS_SECTION_TITLE, ...lines].join('\n')
}

/** 复用形态的一句话说明：报告里要写死，下游据此决定要不要留变量 */
export function reuseModeText(mode: RequirementAnalysis['reuseMode']): string {
  if (mode === 'template') return 'template｜材料每次更换，产物保留 {{变量}}，每份材料有名称行与独占一行的占位符'
  if (mode === 'once') return 'once｜只做这一次，材料内联进正文，全文不出现花括号'
  return '（未确认，按 once 处理：材料内联，不留变量）'
}

/** 由需求卡渲染整份报告文本（Markdown，右侧可直接编辑） */
export function buildReportText(analysis: RequirementAnalysis): string {
  const card = analysis.card
  const lines = [
    '# 需求报告',
    '',
    '## 复用形态',
    reuseModeText(analysis.reuseMode),
    '',
    '## 交付物名',
    card.title || '（未确认，按交付形态取名）',
    '',
    '## 目标',
    card.goal || '（未确认）',
    '',
    '## 完成定义',
    card.doneDefinition || '（未确认）',
    '',
    '## 交付形态',
    card.deliverable || '（未确认）',
    '',
    '## 使用对象',
    card.audience || '（未确认）',
    '',
    '## 分析视角',
    card.perspective || '（不需要）',
    '',
    '## 需要提供',
    ...(card.inputs.length ? card.inputs.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 方法与流程',
    ...(card.method.length ? card.method.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 工具与证据',
    ...(card.tools.length ? card.tools.map(item => `- ${item}`) : ['- 未指定']),
    '',
    '## 硬性要求',
    ...(card.constraints.length ? card.constraints.map(item => `- ${item}`) : ['- 未确认']),
    '',
    // 产物不再设缺料段，材料缺失默认不处理；旧数据里留的条目仍兼容渲染
    ...(card.failurePolicy.length
      ? ['## 失败与边界处理', ...card.failurePolicy.map(item => `- ${item}`), '']
      : []),
    '## 输出格式',
    ...(card.outputContract.length ? card.outputContract.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 质量标准',
    ...(card.qualityBar.length ? card.qualityBar.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 验收样例',
    ...(card.acceptanceCases.length
      ? card.acceptanceCases.map(item => `- 输入：${item.input || '（未写）'} → 预期：${item.expect || '（未写）'}`)
      : ['- 未给出']),
    '',
    '## 已做假设',
    ...(card.assumptions.length ? card.assumptions.map(item => `- ${item}`) : ['- 无']),
    '',
    answersSection(analysis),
  ]
  return lines.join('\n')
}

/**
 * 只替换报告末尾的口径小节，其余内容（含用户手改过的段落）保持原样。
 * 回答问题时不该顺手把整份报告重写一遍。
 */
export function replaceAnswersSection(text: string, analysis: RequirementAnalysis): string {
  const normalized = text.replace(/\r\n/g, '\n')
  const index = normalized.lastIndexOf(ANSWERS_SECTION_TITLE)
  const head = index === -1 ? normalized.trimEnd() : normalized.slice(0, index).trimEnd()
  const section = answersSection(analysis)
  return head ? `${head}\n\n${section}\n` : `${section}\n`
}
