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
 *
 * 4：加入「禁止阻断式前置（先确认再输出）」口径，需求报告缺口必须带默认取值。
 * 5：加入「变量块」口径——动态内容写成「说明行 + {{变量名}}」，禁止裸变量与过度变量化。
 * 6：取消「轻修 / 重构」强度选项，优化统一走「只改能精确落地的段落」。
 * 7：变量改为「由程序在运行时替换」口径——保留占位符是正确形态，评分不得因变量未替换而扣分。
 * 8：变量位置收紧——占位符必须独占一行、每个变量只放一次。
 * 9：文本契约新增 Exceptions 段；Rules 补判断标准与优先级；禁止为凑格式虚构。
 * 10：引导对话提问密度放宽——六个槽位并为三组，一轮 1-3 问。
 * 11：引导对话补三处可判定结构——组内越界判定、部分回答对账、一个编号一个问号。
 * 12：去掉变量说明行；保留占位符独占一行、全文只出现一次的口径。
 * 13：生成与优化重做方法层——写作基线 + 冲突裁决 + 每段合格标准；优化分工 patch / rebuild。
 * 14：方法层重建——评价对象从「段落是否齐全」换成「决策点是否消解」；系统规则改 D1-D6 内核。
 * 15：生成侧换成「样板先行」——先立样板再倒推装配，六道闸含遮挡测试。
 * 16：目标函数与规则形态落地——三条可测指标、规则四形态、多层输出先定顺序。
 * 17：产物从「契约文档」改成「六段工单」。这一版改的是形状，不是措辞。
 *     系统规则：产物固定为【视角】【任务】【材料】【要求】【输出】【缺料】六段，段名即问题；
 *       新增形态判定（一次性 / 可复用）并要求在动笔前定死——一次性产物里残留 {{变量}}
 *       是对话型提示词最高频的废稿，用户粘出去发，执行者只能反问或自己编；
 *       新增四类禁令句（身份 / 追问 / 空话 / 元指令），每条给出替代写法而不是只禁止；
 *       新增关键约束前置（前 3 段内必须能读到要什么、什么算完成）；
 *       样板降级为过程工具——产物不再单设 Example 段，需要示例时在【输出】末尾带 3-5 行；
 *       删除 D1-D6 作为起草坐标（保留为「段」这一层可直接指认的定位）。
 *     生成骨架：structured / generic / code 三套统一为六段；【视角】【缺料】可整段消失，
 *       不写「无」占位；六道闸改为五道，新增形态闸（once 零花括号 / template 变量合规），
 *       判据闸改为「每条要求能举反例、每条输出是可数的值」；
 *       visual / persona / agent 保留各自结构——它们不是任务提示词，套六段反而丢信息。
 *     需求报告：字段按六段分组重写，每组说明「填不出会怎样」；新增 reuseMode（once / template）
 *       并列为第二个必答项，一票否决里加「形态为空或与对话矛盾」；tools / method / failurePolicy
 *       允许为空，不再靠套话填满。
 *     关键指令：覆盖项从五类抽象分类改为「按六段分配」，每段至少一条，用不到要说明整段删掉。
 *     优化建议：第一优先级从「查样板」改为「查形态」——样板缺失只是不好用，形态错了是不能用；
 *       六项巡检改为六段巡检，建议直接指到段名，不再报 D 编号。
 *     增量优化：新增「形态型」分诊（AI 反问材料在哪 / 说变量没填）；问题类型只能写段名或形态。
 *     评分：六维改为「任务与完成 25 / 材料与形态 20 / 要求与边界 25 / 输出契约 20 /
 *       缺料与降级 5 / 事实与来源 5」，按「缺了会不会废稿」排权重；non-六段骨架按等效段落评。
 *     定稿：红线从两条扩到四条（形态 / 身份句 / 追问句 / 变量位置），均优先于逐字保留。
 * 18：提问收束到引导阶段——报告阶段不再向用户追问。需求报告的 unknowns 不再弹「口径确认」面板，
 *       一律由系统按 suggest 直接落为默认假设执行；生成流程出完报告后一路生成到底，
 *       不再停在「等口径」。引导规则补一句：值得用户定夺的问题必须在收尾前问完。
 * 19：产物排版换成 Markdown 标题——从【视角】这类方括号标签改成不带序号的二级标题。
 *     改的是外观，六段与判据一条没动，但外观直接决定用户能不能改：
 *       方括号段名在对话框里是连续文本，用户回头找不到「要求」在哪；Markdown 标题会被界面渲染成目录。
 *     标题不带序号是配套的：序号会被执行者当成「输出条目」照抄进成品，也会让用户误以为段有先后。
 *     系统规则：第二节改成「一个一级标题 + 六个二级标题」，段名去掉方括号；
 *       新增标题纪律（不带序号、不加冒号、不加粗、标题行不写要求、段内最多到三级标题）。
 *     生成骨架：三套任务骨架加一级标题「# 交付物名提示词」；材料小节从二级降为三级
 *       「### 名称（形式与量级）」；新增第六道闸「标题闸」；要求段/输出段/材料段改用口语指代。
 *     需求报告：新增 title 字段（4-15 字名词短语，不带序号），列为第 3 步必答项，
 *       一票否决加「title 为空或带序号」；报告渲染加「## 交付物名」小节。
 *     关键指令：新增一条标题指令（一级标题用 title 加「提示词」），因为标题会直接成为成品第一行。
 *     优化建议：新增「查标题」一道，排形态之后（标题不影响执行，但影响用户按段定位着改）。
 *     增量优化：新增「标题型」分诊与三个标题类问题类型；segment 取值加「标题」。
 *     评分：标题并入第 4 维「输出契约」，标题带序号或段名被改时该维上限 60%。
 *     定稿：红线从四条扩到五条，新增「二级标题只写段名」，优先于逐字保留。
 * 20：去掉「缺料」段，产物从六段减到五段（视角 / 任务 / 材料 / 要求 / 输出）。
 *     理由：材料缺失属于另一件事，默认不预设缺失。提示词只对拿到的材料负责，
 *       留一段「某条件 → 某动作」会让用户误以为能兜住残缺输入，写出来多半是
 *       「材料为空时输出无法提取」这种假严谨的废话，还挤掉真正的约束。
 *     系统规则：第二节改五段，并明确「材料按实际提供的写，缺的那部分不进提示词」；
 *       禁令句的替代写法去掉「触发条件 + 兜底分支」。
 *     生成骨架：三套任务骨架删掉缺料段；新增纪律「不写失败兜底」；
 *       generic 的视角段挪到最前，与段落清单顺序对齐。
 *     需求报告：删掉 failurePolicy 的填写要求，字段字典从六组减到五组；
 *       报告渲染改为该节为空时不出现（旧数据仍兼容）。
 *     关键指令：五段分配，去掉缺料指令，合计 5-9 条。
 *     优化建议：五段巡检，新增「自造段」检查（缺料 / 注意事项 / 失败处理）。
 *     增量优化：segment 取值去掉缺料段，问题类型换成「结构 多出自造段」。
 *     评分：第 5 维从「缺料与降级」换成「视角与取舍」——视角段是唯一可整段删除的段，
 *       需要单独判它是不是在起约束作用。
 *     定稿：新增「初稿自造缺料 / 注意事项段时整段删掉」。
 */
export const RULES_VERSION = 20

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
    description: '产物是一个一级标题加五个二级标题（视角 / 任务 / 材料 / 要求 / 输出），标题不带序号；先判形态（一次性 / 可复用）再动笔；四类禁令句；关键约束前置；不写材料缺失的兜底。',
  },
  {
    id: 'guidance',
    title: '引导对话',
    description: '只问四个槽位（做成什么 / 给谁用 / 有什么料 / 硬约束），槽位 3 必须问出「这批料每次都要换吗」；4 轮问完、6 轮硬上限。',
  },
  {
    id: 'requirement',
    title: '需求报告',
    description: '字段按六段分组，每组写清「填不出会怎样」；reuseMode 是第二必答项，title（成品一级标题）是第三项；验收样例第一条必须是 5-15 行真实成品；报告不向用户提问，未决口径直接落默认假设。',
  },
  {
    id: 'thinking',
    title: '关键指令',
    description: '按六段分配指令，每段至少一条；每条要能原句抄进提示词，用不到就说明整段删掉。',
  },
  {
    id: 'generate',
    title: '提示词初稿',
    description: '三道工序：定形态 → 立样板 → 倒推装配；六道闸（形态 / 判据 / 纯净 / 前置 / 单任务 / 标题）；产物为不带序号的五段 Markdown 标题结构。',
  },
  {
    id: 'advice',
    title: '优化建议',
    description: '先查形态（错了直接报废），再查标题（带序号就没法定位），再按六段巡检，最后扫四类禁令句；改法必须能直接粘进提示词。',
  },
  {
    id: 'apply',
    title: '应用建议',
    description: '只落实已接受建议，锁定未涉及的段落与变量；四条红线（形态 / 身份句 / 追问句 / 变量位置）优先于逐字保留。',
  },
  {
    id: 'optimize',
    title: '增量优化',
    description: '优化模块单独使用：反馈分成四类（形态 / 症状 / 案例 / 诉求），定位到具体段落，patch 或 rebuild，一次不超过 5 条。',
  },
  {
    id: 'review',
    title: 'AI 评分',
    description: '六维按「缺了会不会废稿」排权重：任务与完成 25、要求与边界 25、材料与形态 20、输出契约（含标题）20、视角与事实各 5。',
  },
]
