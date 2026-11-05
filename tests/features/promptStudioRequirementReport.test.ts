import { describe, expect, it } from 'vitest'
import {
  ANSWERS_SECTION_TITLE,
  FALLBACK_ANSWER,
  answersFor,
  buildReportText,
  hasUnresolved,
  replaceAnswersSection,
  resolvedText,
  unresolvedUnknowns,
  withAnswers,
} from '../../src/features/prompt-studio/services/requirementReport'
import { emptyRequirementCard } from '../../src/features/prompt-studio/types'
import type { RequirementAnalysis, RequirementUnknown } from '../../src/features/prompt-studio/types'

/** 构造一份最小需求报告，只关心 unknowns 的闭环行为 */
function build(unknowns: RequirementUnknown[]): RequirementAnalysis {
  return {
    domain: 'text',
    secondary: null,
    confidence: 0.8,
    evidence: '用户说要生成分镜',
    frameworkKey: 'structured',
    card: { ...emptyRequirementCard(), goal: '生成漫画分镜', doneDefinition: '输出完整分镜表', unknowns },
  }
}

const unknowns: RequirementUnknown[] = [
  { field: '镜头角度写法', why: '原文没写', impact: '角度写法不统一', suggest: '按原文可支撑的最小角度信息' },
  { field: '每章条目上限', why: '未说明', impact: '条目数不可控', suggest: '每章不超过 40 条，超出按剧情节点分批' },
  { field: '气泡写法', why: '未说明', impact: '台词格式混乱' },
]

describe('需求报告：口径闭环', () => {
  it('未回答的条目在报告里写成默认取值，而不是留成问题清单', () => {
    const text = buildReportText(build(unknowns))
    expect(text).toContain(ANSWERS_SECTION_TITLE)
    expect(text).toContain('镜头角度写法：按原文可支撑的最小角度信息（未确认，按默认取值执行）')
    expect(text).toContain(`气泡写法：${FALLBACK_ANSWER}（未确认，按默认取值执行）`)
    expect(text).not.toContain('待确认')
  })

  it('统计未回答条目，用户答过就不再计入', () => {
    const base = build(unknowns)
    expect(unresolvedUnknowns(base)).toHaveLength(3)
    expect(hasUnresolved(base)).toBe(true)

    const answered = withAnswers(base, { 0: '只写景别，不写机位' })
    expect(unresolvedUnknowns(answered)).toHaveLength(2)
    expect(answered.card.unknowns[0]).toMatchObject({
      answer: '只写景别，不写机位',
      answerSource: 'user',
      suggest: '按原文可支撑的最小角度信息',
    })
    /** 纯函数：不修改入参 */
    expect(base.card.unknowns[0].answer).toBeUndefined()
  })

  it('全部采用默认值时标记来源，报告里写明「视为假设」', () => {
    const next = withAnswers(build(unknowns), {}, true)
    expect(hasUnresolved(next)).toBe(false)
    expect(next.card.unknowns.every(item => item.answerSource === 'default')).toBe(true)
    const text = buildReportText(next)
    expect(text).toContain('每章条目上限：每章不超过 40 条，超出按剧情节点分批（采用建议默认值，视为假设）')
  })

  it('空字符串回答等同于没回答', () => {
    const next = withAnswers(build(unknowns), { 0: '   ' }, false)
    expect(next.card.unknowns[0].answer).toBeUndefined()
  })

  it('resolvedText 的优先级：答复 > 建议默认 > 兜底', () => {
    expect(resolvedText({ field: 'a', why: '', impact: '', answer: '答', suggest: '默认' })).toBe('答')
    expect(resolvedText({ field: 'a', why: '', impact: '', suggest: '默认' })).toBe('默认')
    expect(resolvedText({ field: 'a', why: '', impact: '' })).toBe(FALLBACK_ANSWER)
  })

  it('回填只取已答复的条目', () => {
    const next = withAnswers(build(unknowns), { 1: '按 30 条控制' })
    expect(answersFor(next)).toEqual({ 1: '按 30 条控制' })
    expect(answersFor(null)).toEqual({})
  })

  it('替换口径小节时保留用户手改的其他段落', () => {
    const base = build(unknowns)
    const edited = buildReportText(base).replace('## 目标\n生成漫画分镜', '## 目标\n生成十二页条漫分镜')
    const next = withAnswers(base, { 2: '苏梨：「台词」' })
    const text = replaceAnswersSection(edited, next)

    expect(text).toContain('生成十二页条漫分镜')
    expect(text).toContain('气泡写法：苏梨：「台词」（用户确认）')
    /** 只保留一个小节，不叠加 */
    expect(text.split(ANSWERS_SECTION_TITLE)).toHaveLength(2)
  })

  it('用户把口径小节整段删掉时补在末尾', () => {
    const base = build(unknowns)
    const text = replaceAnswersSection('# 需求报告\n\n## 目标\n手写的目标', withAnswers(base, {}, true))
    expect(text.endsWith('\n')).toBe(true)
    expect(text).toContain('## 目标\n手写的目标')
    expect(text).toContain(ANSWERS_SECTION_TITLE)
  })

  it('没有待确认条目时小节写「无」', () => {
    const text = buildReportText(build([]))
    expect(text).toContain(`${ANSWERS_SECTION_TITLE}\n- 无`)
  })
})
