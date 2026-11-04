/**
 * 规则注册表：工作台内置的默认规则文本与说明。
 * 用户可在「规则设置」中自定义，修改只影响本机；默认值始终保留用于一键恢复。
 */
import type { PromptRuleSettings } from '../types'
import { ADVICE_SYSTEM_PROMPT } from './adviceRules'
import { APPLY_SYSTEM_PROMPT } from './applyRules'
import { DEFAULT_GENERATE_RULE, buildGenerateSystemPrompt, FRAMEWORK_LABEL, FRAMEWORK_SEGMENTS } from './generateRules'
import { GUIDANCE_SYSTEM_PROMPT } from './guidanceRules'
import { OPTIMIZE_SYSTEM_PROMPT, type OptimizeStrength } from './optimizeRules'
import { REQUIREMENT_SYSTEM_PROMPT } from './requirementRules'
import { REVIEW_SYSTEM_PROMPT } from './reviewRules'
import { SYSTEM_PROMPT } from './systemRules'
import { THINKING_SYSTEM_PROMPT } from './thinkingRules'

export { ADVICE_SYSTEM_PROMPT, APPLY_SYSTEM_PROMPT, GUIDANCE_SYSTEM_PROMPT }
export { DEFAULT_GENERATE_RULE, OPTIMIZE_SYSTEM_PROMPT, REQUIREMENT_SYSTEM_PROMPT, SYSTEM_PROMPT }
export { REVIEW_SYSTEM_PROMPT, THINKING_SYSTEM_PROMPT }
export { buildGenerateSystemPrompt, FRAMEWORK_LABEL, FRAMEWORK_SEGMENTS, type OptimizeStrength }

/** 默认规则版本号：默认文本更新后，旧的自定义规则会回落到新默认值，避免继续使用过期规则 */
export const RULES_VERSION = 2

/** 九条规则默认文本；恢复默认时整体写回 */
export const DEFAULT_RULES: PromptRuleSettings = {
  system: SYSTEM_PROMPT,
  guidance: GUIDANCE_SYSTEM_PROMPT,
  requirement: REQUIREMENT_SYSTEM_PROMPT,
  thinking: THINKING_SYSTEM_PROMPT,
  generate: DEFAULT_GENERATE_RULE,
  advice: ADVICE_SYSTEM_PROMPT,
  apply: APPLY_SYSTEM_PROMPT,
  optimize: OPTIMIZE_SYSTEM_PROMPT,
  review: REVIEW_SYSTEM_PROMPT,
}

/** 规则元信息，供「规则设置」界面展示 */
export interface PromptRuleMeta {
  id: keyof PromptRuleSettings
  title: string
  description: string
}

/** 工作台内置的九条规则说明，按使用顺序排列 */
export const PROMPT_RULES: PromptRuleMeta[] = [
  {
    id: 'system',
    title: '系统规则',
    description: '所有阶段共用的身份、工作原则与表达要求，会拼在每个阶段的系统提示词前面。',
  },
  {
    id: 'guidance',
    title: '引导对话',
    description: '按角色场景、任务输入、输出格式、质量标准四个维度提问，由 AI 判断信息是否足够。',
  },
  {
    id: 'requirement',
    title: '需求报告',
    description: '把整段对话整理成结构化需求报告，判定产物类型并选择生成骨架。',
  },
  {
    id: 'thinking',
    title: '关键指令',
    description: '从需求报告中提炼 6-12 条可验证的指令，按 Role / Skills / Rules / Workflow 等段落组织。',
  },
  {
    id: 'generate',
    title: '提示词初稿',
    description: '按产物类型套用专业模板；正文中的 {{TEMPLATE}} 会被替换成 Role / Skills / Rules / Workflow 等完整结构。',
  },
  {
    id: 'advice',
    title: '优化建议',
    description: '只诊断初稿的问题并给出可落地建议，不重写全文。',
  },
  {
    id: 'apply',
    title: '应用建议',
    description: '把建议逐条落实到初稿，保留专业模板的标题层级与段落顺序，输出最终正文。',
  },
  {
    id: 'optimize',
    title: '增量优化',
    description: '优化模块单独使用：只改问题段落，给出原文与改后片段，可直接应用并保存为新版本。',
  },
  {
    id: 'review',
    title: 'AI 评分',
    description: '对最终稿按结构 / 约束 / 输出格式 / 变量 / 可执行性打分，列出问题与具体改法，并可直接据此重生成。',
  },
]
