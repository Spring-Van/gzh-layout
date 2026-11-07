/**
 * 规则注册表：工作台内置的默认规则文本与说明。
 * 用户可在「规则设置」中自定义，修改只影响本机；默认值始终保留用于一键恢复。
 */
import type { PromptRuleSettings } from '../types'
import { ADVICE_SYSTEM_PROMPT } from './adviceRules'
import { APPLY_SYSTEM_PROMPT } from './applyRules'
import { DEFAULT_GENERATE_RULE, buildGenerateSystemPrompt, FRAMEWORK_BRIEF, FRAMEWORK_LABEL, FRAMEWORK_SEGMENTS, FRAMEWORK_TEMPLATE } from './generateRules'
import { GUIDANCE_SYSTEM_PROMPT } from './guidanceRules'
import { OPTIMIZE_SYSTEM_PROMPT } from './optimizeRules'
import { REQUIREMENT_SYSTEM_PROMPT } from './requirementRules'
import { REVIEW_SYSTEM_PROMPT } from './reviewRules'
import { SYSTEM_PROMPT } from './systemRules'
import { THINKING_SYSTEM_PROMPT } from './thinkingRules'

export { ADVICE_SYSTEM_PROMPT, APPLY_SYSTEM_PROMPT, GUIDANCE_SYSTEM_PROMPT }
export { DEFAULT_GENERATE_RULE, OPTIMIZE_SYSTEM_PROMPT, REQUIREMENT_SYSTEM_PROMPT, SYSTEM_PROMPT }
export { REVIEW_SYSTEM_PROMPT, THINKING_SYSTEM_PROMPT }
export { buildGenerateSystemPrompt, FRAMEWORK_BRIEF, FRAMEWORK_LABEL, FRAMEWORK_SEGMENTS, FRAMEWORK_TEMPLATE }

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
 * 12：去掉变量说明行——变量旁不再要求（也不再生成）「（说明：…）」这类解释段，变量名自解释即可；保留占位符独占一行、全文只出现一次、句内禁用花括号的口径，删除「裸变量」概念。
 * 13：生成与优化重做方法层——
 *     生成：18 条平铺禁令换成「写作基线 + 冲突裁决顺序 + 每段合格标准 + 三组 ✅/❌ 对照 + 交付前自检」；
 *     新增按骨架分开的篇幅与格式（{{BRIEF}}），修正「不能删段」与「Perspective 可选时删除」的自相矛盾；
 *     变量写法只在系统规则定义一次，其它阶段改为引用。
 *     优化：新增 patch / rebuild 两级手术（结构不成立时可整篇重写，不再只能劝用户去重新生成）；
 *     补「优化 ≠ 执行」对照样例、归因链、单调性（不得降低可判定性）、before 片段规范与变量保全自检；
 *     诊断与改动用 id 一一挂接，输出新增 mode / summary / rebuild / severity。
 * 14：方法层重建——评价对象从「段落是否齐全」换成「决策点是否消解」。
 *     系统规则改为 D1-D6 决策点内核（目标 / 输入 / 方法 / 取舍 / 表达 / 事实）+ 三条铁律 + 冲突裁决；
 *     生成规则改为装配五步（划边界 → 挑决策点 → 落段 → 写验收 → 对抗自检）+ 删除测试，
 *       模板从【填空提示】改成 D 标注，另加五个对抗探针（空 / 格式错 / 超长 / 冲突 / 假事实）；
 *     优化规则改为反馈三类分诊（症状 / 案例 / 诉求）→ 定位决策点 → patch 或 rebuild → 验收，
 *       新增改动预算（≤5 条）与「敢于不改」；
 *     评分、建议、关键指令、定稿同步换成 D1-D6 口径，评分给出每维满分判据，防止凭观感给分。
 * 15：生成侧换成「样板先行」——上一版只管挑毛病，不管造出来长什么样，段落贴了标签但输出仍不合用。
 *     系统规则：新增「样板优于形容」「禁令必须配正向替代」「成品优先」，D1-D6 退到验收位置，不再当提纲；
 *     生成规则：三道工序（立样板 → 倒推装配 → 过六道闸）+ 遮挡测试（遮住 Example 能否复现同类示例），
 *       模板新增 Example 段，施工说明改为〔装配〕行并要求删除，删掉「每个决策点怎么算消解」那一大段；
 *     需求报告：验收样例改义为样板——第一条必须是 5-15 行真实成品片段，不是「预期：结构清晰」；
 *     引导对话：轮次从 8 轮收到 6 轮硬上限、4 轮问完，连续两次模糊回答直接收尾，不再让用户确认方案；
 *     关键指令：每条必须能原句抄进提示词、必须指向样板的一处，指不出来的删掉；
 *     优化建议：先查样板在不在、与 Output 对不对得上，再查六项——没有实物对照时其他建议无法验收；
 *     定稿：补齐 Example 时要求真实内容，可选段不强行补回。
 */
export const RULES_VERSION = 15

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
    description: '所有阶段共用的判断内核：样板优于形容、禁令必须配正向替代、成品优先；D1-D6 只用于验收，不再当写作提纲。',
  },
  {
    id: 'guidance',
    title: '引导对话',
    description: '只问四类问题（产物形态 / 受众场合 / 手上有什料 / 硬约束）；4 轮问完、6 轮硬上限，连续两次模糊回答直接收尾。',
  },
  {
    id: 'requirement',
    title: '需求报告',
    description: '把对话整理成需求卡并判定骨架；验收样例的第一条必须是 5-15 行真实成品片段，后续生成以它为锚。',
  },
  {
    id: 'thinking',
    title: '关键指令',
    description: '先把「必须钉死什么」列成清单：每条要能原句抄进提示词，且必须指向样板的一处，指不出来就删掉。',
  },
  {
    id: 'generate',
    title: '提示词初稿',
    description: '三道工序：立样板 → 倒推装配 → 过六道闸（含遮挡测试）；{{TEMPLATE}} 注入含 Example 的骨架，{{BRIEF}} 注入该类型的样板选法与常见错误。',
  },
  {
    id: 'advice',
    title: '优化建议',
    description: '先查样板在不在、与 Output 是否一致，再查 D1-D6；按影响排序，改法是可直接粘贴进提示词的句子。',
  },
  {
    id: 'apply',
    title: '应用建议',
    description: '只落实已接受建议，锁定未涉及的段落与变量；缺 Example 时补真实内容，可选段不强行补回。',
  },
  {
    id: 'optimize',
    title: '增量优化',
    description: '优化模块单独使用：先把反馈分成症状 / 案例 / 诉求三类，再定位到决策点，选 patch 或 rebuild，一次不超过 5 条改动。',
  },
  {
    id: 'review',
    title: 'AI 评分',
    description: '按 D1-D6 打分，每维给出满分判据与 0 分特征，必须落在原文证据上，列出阻塞项与具体改法。',
  },
]
