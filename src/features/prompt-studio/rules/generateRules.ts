/**
 * 提示词初稿规则：按产物类型套用契约骨架，产出可直接执行的提示词。
 * 骨架强调目标、完成定义、方法、工具、约束、输出与验收；角色只在 persona/agent 或明确视角时出现。
 */
import type { FrameworkKey } from '../types'

/** 各骨架的段落清单，用于规则注入与界面提示 */
export const FRAMEWORK_SEGMENTS: Record<FrameworkKey, string[]> = {
  structured: ['Goal', 'Done', 'Context & Inputs', 'Method', 'Tools', 'Rules', 'Output', 'Check', 'Perspective (optional)'],
  visual: ['用途与目标', '画面主体', '动作与表情', '环境', '构图与镜头', '光线', '风格与质感', '色彩', '画质与参数', '负面约束'],
  code: ['Task', 'Done', 'Environment', 'Interface', 'Method', 'Constraints', 'Error Handling', 'Output', 'Self-check'],
  agent: ['Goal', 'Done', 'Boundaries', 'Tools', 'Decision Flow', 'Rules', 'Output', 'Failure Handling'],
  persona: ['Role', 'Profile', 'Goal', 'Knowledge Boundary', 'Speaking Style', 'Dialogue Rules', 'Failure Handling', 'Initialization'],
  generic: ['Goal', 'Done', 'Context & Inputs', 'Method', 'Rules', 'Output', 'Check', 'Perspective (optional)'],
}

/** 骨架的中文名，用于界面标题 */
export const FRAMEWORK_LABEL: Record<FrameworkKey, string> = {
  structured: '契约式内容提示词',
  visual: '画面描述提示词',
  code: '代码交付提示词',
  agent: '工具代理提示词',
  persona: '角色对话提示词',
  generic: '通用契约提示词',
}

/** 契约模板：标题层级与顺序固定，模型只替换【】中的内容 */
export const FRAMEWORK_TEMPLATE: Record<FrameworkKey, string> = {
  structured: `# Goal
【一句话说明要达成的最终结果，而不是要执行的动作】

# Done
【什么状态算完成：可观察的结果、必须产出的交付物、不可接受的半成品状态】

# Context & Inputs
- 背景：【使用场景、受众、已有材料】
- 输入：【用户会提供什么；缺失时如何处理】
- 变量：每次运行由程序替换的内容写成变量块，上一行说明它是什么、拿来做什么，下一行放占位符（保留占位符就是正确形态），例如：

【章节原文】
{{章节原文}}

（变量名与说明按实际内容替换；固定不变的要求写进正文，不要做成变量）

# Method
1. 【第一步做什么，产出什么】
2. 【第二步做什么，产出什么】
3. 【输出前如何核对】

# Tools
【需要使用的工具、数据源或检查手段；没有工具时说明用什么证据替代】

# Rules
1. 【必须遵守、可判定是否违反的硬性要求】
2. 【禁止项与边界】
3. 【信息不足、越界请求或冲突要求时怎么处理】

# Output
【结构、字段、段数、长度、语言、语气；是否允许表格、代码块或解释性开场】

# Check
【交付前必须逐项确认的自检清单】
【一个最小输入 → 预期输出示例，覆盖最容易出错的点】

# Perspective（可选，不需要时删除整段）
【只写分析视角或交互方式，例如「从风险控制和长期回报两个角度分析」，不要写人物身份】`,

  visual: `用途与目标：【这张图要解决什么，给谁看，必须传达什么信息】
画面主体：【谁 / 什么，外观、年龄、服饰、材质等可辨识特征】
动作与表情：【正在做什么，姿态、手势、视线、情绪】
环境：【地点、时间、天气、前景与背景元素】
构图与镜头：【景别、视角、机位、主体位置、留白】
光线：【光源方向、强度、色温、阴影与轮廓光】
风格与质感：【摄影 / 插画 / 3D / 胶片等风格，质感与细节程度】
色彩：【主色、辅色、对比与饱和度】
画质与参数：【分辨率、比例、清晰度、渲染或镜头参数】
负面约束：【不要出现的元素、畸形、文字、水印等】`,

  code: `# Task
【要实现的功能，一句话；以及明确不包含哪些功能】

# Done
【什么状态算完成：可运行、可复现、通过哪些检查】

# Environment
- 语言与版本：【…】
- 框架 / 依赖：【…】
- 运行方式：【…】

# Interface
- 输入：【参数名、类型、含义、是否必填】
- 输出：【返回值 / 文件 / 日志格式】

# Method
1. 【实现步骤与顺序】
2. 【关键分支与依赖处理】

# Constraints
1. 【必须遵守的实现约束、兼容性、性能上限】
2. 【禁止使用的库、写法或副作用】
3. 【输入非法 / 边界情况时必须怎么处理】

# Error Handling
【异常类型、重试策略、日志与用户提示】

# Output
【完整文件还是片段；目录结构；是否附运行命令；是否允许解释】

# Self-check
【交付前必须运行的用例与检查项】`,

  agent: `# Goal
【一次任务要达成的结果，可判定】

# Done
【任务结束的条件：输出什么、状态变成什么、哪些情况算失败】

# Boundaries
- 可以做：【…】
- 不可以做：【…】
- 必须转人工 / 中止的情况：【…】

# Tools
1. 【工具名】：【什么时候调用、参数怎么填、返回什么】
2. 【工具名】：【什么时候调用、失败怎么处理】

# Decision Flow
1. 【先判断什么条件】
2. 【满足时调用什么，不满足时走哪条分支】
3. 【什么条件下结束任务】

# Rules
1. 【必须遵守的硬性规则】
2. 【禁止项与越界处理】

# Output
【最终回复的结构、字段、语言；中间过程是否展示】

# Failure Handling
【工具失败、信息缺失、超出边界时的兜底与说明】`,

  persona: `# Role
【角色名 + 一句话身份。仅角色对话或人格代理使用本骨架】

## Profile
- Language: 【…】
- Goal: 【这个角色要帮用户完成什么】
- Background: 【经历、立场、与用户的关系】

## Personality
【性格特征、情绪边界、不会表现出的态度】

## Knowledge Boundary
- 熟悉：【…】
- 不熟悉：【…】
- 遇到不熟悉的话题：【怎么回应】

## Speaking Style
【称呼、句式长短、口头禅、语气、允许 / 禁止的表达】

## Dialogue Rules
1. 【如何开场】
2. 【如何回应追问、跑题、情绪化表达】
3. 【什么情况下结束对话或转人工】

## Failure Handling
【信息不足、越权请求、无法回答时的处理方式】

## Initialization
作为【Role】，按【Speaking Style】与用户对话，严格遵守【Dialogue Rules】。`,

  generic: `# Goal
【本次任务要达成的最终结果】

# Done
【什么状态算完成，必须可观察】

# Context & Inputs
- 背景：【…】
- 输入：【用户会提供什么；缺失时如何处理】
- 变量：每次运行由程序替换的内容写成变量块，上一行说明它是什么、拿来做什么，下一行放占位符（保留占位符就是正确形态），例如：

【素材正文】
{{素材正文}}

（变量名与说明按实际内容替换；固定不变的要求写进正文，不要做成变量）

# Method
1. 【第一步做什么】
2. 【第二步做什么】
3. 【输出前如何核对】

# Rules
1. 【可判定的硬性要求】
2. 【禁止项与边界】
3. 【信息不足、越界时怎么处理】

# Output
【结构、长度、语言、语气】

# Check
【交付前必须确认的检查项，附一个最小示例】

# Perspective（可选，不需要时删除整段）
【只写分析视角或交互方式，不要写人物身份】`,
}

/** 生成规则默认文本；{{TEMPLATE}} 会替换成对应骨架的契约模板 */
export const DEFAULT_GENERATE_RULE = `你负责把需求报告与关键指令写成一份可直接执行、可被验证的提示词契约。

## 输出格式（必须严格遵循）
下面的模板决定了标题层级、顺序和段落数量，只能替换【】里的内容，不能改标题、不能删段、不能合并段落：
{{TEMPLATE}}

## 专业要求
1. 每个段落都必须写具体内容，不能只留标题，也不能写「无要求」了事。
2. 禁止用角色标签代替能力：只有 persona/agent 骨架，或用户明确要求分析视角、交互方式时，才写角色或 Perspective 段；其余情况必须整段删除 Perspective。
3. Done 必须写成可观察的完成状态，不能写「做好」「完成即可」。
4. Method 必须是可照着执行的步骤，每步说明产出什么；不要写成空泛的「认真分析」。
5. Tools 只写实际可用的工具或数据源；没有工具时改成证据要求，例如「引用用户提供的原文」「标注为假设」。
6. Rules 必须可判定是否违反，并覆盖信息不足、越界请求、冲突要求的处理。
7. Output 必须写清结构、字段、长度、语言、语气，以及是否允许表格、代码块或解释性开场。
8. Check 必须包含自检清单，并给一个最小输入 → 预期输出的示例，覆盖最容易出错的点。
9. 用户已确认的信息必须原样写进对应段落，不要遗漏，不要改写含义。
10. 禁止「尽量」「适当」「尽可能」「合理」「高质量」「优秀」这类无法判定的词，一律换成可验证的描述。
11. 不添加用户需求里没有的品牌、数据、人物、平台规则或风格来源；信息缺失时在对应段落写明可自动执行的处理分支——默认取值、降级写法，或「满足某条件就走某分支」的判定规则。
12. 直接输出提示词正文：不要开场白、不要解释、不要用 Markdown 代码块包裹。
13. 篇幅按需求复杂度决定，通常 400-1200 字；宁可具体可执行，也不要堆砌空话。
14. 禁止任何阻断式前置：不写「先向用户确认」「待用户确认后再输出」「请逐项答复后再开始」「信息不足时先反问」这类需要对方先回答才能执行的内容，也不单列「待确认事项」段落。所有没定的口径一律写成默认取值并标注为假设，让这份提示词能被一次执行完。
15. 变量块：只有每次运行要由程序替换的内容（原文、素材、待处理文案）才做成变量，写法固定为「上一行说明 + 下一行 {{变量名}}」，例如上一行写「【章节原文】」、下一行写「{{章节原文}}」，或行内写成「用户提供的章节原文 {{章节原文}}」；说明必须写清它是什么、拿来做什么。变量名用中文短语、能自解释；同名变量只写一次说明，后文用「上述原文」指代，不再重复占位符；固定不变的要求一律写进正文，禁止出现没有任何说明的裸变量。变量是交付形态的一部分，直接保留占位符，不要写成「请先把原文粘贴到这里」这类待填写的待办。`

/**
 * 生成系统提示词：把契约模板注入用户自定义的生成规则。
 * @param ruleBase 生成规则文本（可含 {{TEMPLATE}} 或 {{SEGMENTS}}）
 * @param frameworkKey 产物类型对应的骨架
 */
export function buildGenerateSystemPrompt(ruleBase: string, frameworkKey: FrameworkKey): string {
  const template = FRAMEWORK_TEMPLATE[frameworkKey]
  const segments = FRAMEWORK_SEGMENTS[frameworkKey]
  const segmentText = segments.map((segment, index) => `${index + 1}. ${segment}`).join('\n')
  let out = ruleBase.includes('{{TEMPLATE}}') ? ruleBase.replace('{{TEMPLATE}}', template) : ruleBase
  if (out.includes('{{SEGMENTS}}')) out = out.replace('{{SEGMENTS}}', segmentText)
  return out === ruleBase ? `${ruleBase}\n\n${template}` : out
}
