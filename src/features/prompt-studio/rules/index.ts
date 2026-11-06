/**
 * 规则注册表：工作台内置的默认规则文本与说明。
 * 用户可在「规则设置」中自定义，修改只影响本机；默认值始终保留用于一键恢复。
 */
import type { PromptRuleSettings } from '../types'
import { ADVICE_SYSTEM_PROMPT } from './adviceRules'
import { APPLY_SYSTEM_PROMPT } from './applyRules'
import { DEFAULT_GENERATE_RULE, buildGenerateSystemPrompt, FRAMEWORK_LABEL, FRAMEWORK_SEGMENTS } from './generateRules'
import { GUIDANCE_SYSTEM_PROMPT } from './guidanceRules'
import { OPTIMIZE_SYSTEM_PROMPT } from './optimizeRules'
import { REQUIREMENT_SYSTEM_PROMPT } from './requirementRules'
import { REVIEW_SYSTEM_PROMPT } from './reviewRules'
import { SYSTEM_PROMPT } from './systemRules'
import { THINKING_SYSTEM_PROMPT } from './thinkingRules'

export { ADVICE_SYSTEM_PROMPT, APPLY_SYSTEM_PROMPT, GUIDANCE_SYSTEM_PROMPT }
export { DEFAULT_GENERATE_RULE, OPTIMIZE_SYSTEM_PROMPT, REQUIREMENT_SYSTEM_PROMPT, SYSTEM_PROMPT }
export { REVIEW_SYSTEM_PROMPT, THINKING_SYSTEM_PROMPT }
export { buildGenerateSystemPrompt, FRAMEWORK_LABEL, FRAMEWORK_SEGMENTS }

/**
 * 默认规则版本号：默认文本更新后，旧的自定义规则会回落到新默认值，避免继续使用过期规则。
 * 4：加入「禁止阻断式前置（先确认再输出）」口径，需求报告缺口必须带默认取值。
 * 5：加入「变量块」口径——动态内容写成「说明行 + {{变量名}}」，禁止裸变量与过度变量化。
 * 6：取消「轻修 / 重构」强度选项，优化统一走「只改能精确落地的段落」。
 * 7：变量改为「由程序在运行时替换」口径——保留占位符是正确形态，评分不得因变量未替换而扣分或列为阻塞项。
 * 8：变量位置收紧——占位符必须独占一行、每个变量只放一次；正文指代变量只写名字不带花括号（句内嵌占位符会在替换时冲坏说明句）。
 * 9：通用设计原则落地——五原则总纲；文本契约新增 Exceptions 段（与 code/agent/persona 的 Error/Failure Handling 对齐）；Rules 补判断标准与优先级；Check 要求客观验证优先；禁止绝对化承诺与为凑格式虚构。
 * 10：引导对话提问密度放宽——六个槽位并为三组，一轮 1-3 问（原「一轮一个槽位、只问一个问题」正好顶满 8 轮上限，追问即挤掉后续槽位）；允许部分回答只补问缺口，问不出来的按默认值推进。
 * 11：引导对话补三处可判定结构——组内越界用判定问句挡（「不被回答会影响本组要定的事吗」）；部分回答强制「已确认 / 还缺」两行对账，并给「直接回应才算已回答、近似答案记为还缺但不纠缠」的判定边界；一个编号只允许一个问号，禁止在内追加条件追问；禁止向用户说出分组名称。
 */
export const RULES_VERSION = 11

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
    description: '所有阶段共用的工作原则与表达要求，会拼在每个阶段的系统提示词前面。',
  },
  {
    id: 'guidance',
    title: '引导对话',
    description: '按目标与完成、输入与背景、方法与流程、工具与证据、约束与边界、输出与验收提问，由 AI 判断信息是否足够。',
  },
  {
    id: 'requirement',
    title: '需求报告',
    description: '把整段对话整理成契约式需求卡，判定产物类型并选择生成骨架；未确认的缺口要记录，并同时给出可执行的默认取值。',
  },
  {
    id: 'thinking',
    title: '关键指令',
    description: '先从需求卡映射出契约 trace，再提炼 6-12 条可验证指令，覆盖输出修正与失败处理。',
  },
  {
    id: 'generate',
    title: '提示词初稿',
    description: '按产物类型套用契约骨架；正文中的 {{TEMPLATE}} 会被替换成 Goal / Done / Method / Output / Check 等段落。',
  },
  {
    id: 'advice',
    title: '优化建议',
    description: '按「段落 / 原文 / 改法 / 验收信号」四元组诊断初稿，不重写全文。',
  },
  {
    id: 'apply',
    title: '应用建议',
    description: '只落实已接受建议，锁定未涉及的段落与变量，保留契约结构并输出最终正文。',
  },
  {
    id: 'optimize',
    title: '增量优化',
    description: '优化模块单独使用：只改问题段落，给出原文与改后片段，可直接应用并保存为新版本。',
  },
  {
    id: 'review',
    title: 'AI 评分',
    description: '按目标与完成 / 输入与背景 / 方法与流程 / 工具与证据 / 约束与边界 / 输出与验证打分，列出阻塞项与具体改法。',
  },
]
