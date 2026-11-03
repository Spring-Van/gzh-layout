/**
 * 提示词初稿规则：按产物类型套用专业模板，输出可直接使用的结构化提示词。
 * 规则文本可被用户自定义，其中 {{TEMPLATE}} / {{SEGMENTS}} 是模板占位符，运行时替换。
 */
import type { FrameworkKey } from '../types'

/** 各骨架的段落清单，用于规则注入与界面提示 */
export const FRAMEWORK_SEGMENTS: Record<FrameworkKey, string[]> = {
  structured: ['Role', 'Profile', 'Background', 'Skills', 'Goal', 'Rules', 'Workflow', 'Output Format', 'Example', 'Initialization'],
  visual: ['画面主体', '动作与表情', '环境', '构图与镜头', '光线', '风格与质感', '色彩', '画质与参数', '负面约束'],
  code: ['角色与任务', '运行环境', '输入输出接口', '实现约束', '错误处理', '交付形态', '自测方式'],
  agent: ['角色与目标', '能力边界', '可用工具', '决策流程', '输出格式', '失败与兜底'],
  persona: ['角色', '背景与性格', '知识边界', '说话风格', '对话规则', '拒答与转人工', '初始化'],
  generic: ['角色', '目标', '输入', '规则', '执行步骤', '输出格式', '自检'],
}

/** 骨架的中文名，用于界面标题 */
export const FRAMEWORK_LABEL: Record<FrameworkKey, string> = {
  structured: '内容系统提示词',
  visual: '画面描述提示词',
  code: '代码交付提示词',
  agent: '工具代理提示词',
  persona: '角色对话提示词',
  generic: '通用提示词',
}

/** 专业化模板：标题层级与顺序固定，模型只替换【】中的内容 */
export const FRAMEWORK_TEMPLATE: Record<FrameworkKey, string> = {
  structured: `# Role: 【角色定位：身份 + 专业领域 + 服务对象，一句话】

## Profile
- Author: Prompt Studio
- Version: 1.0
- Language: 【输出语言】
- Description: 【一句话说明这个 AI 负责什么、为谁服务】

## Background
- 【使用场景与背景，1-3 条】

## Skills
1. 【核心能力类别】
   - 【具体能力】：【一句话说明能做什么、做到什么程度】
   - 【具体能力】：【一句话说明能做什么、做到什么程度】
2. 【辅助能力类别】
   - 【具体能力】：【一句话说明】

## Goal
【本次交互要达成的唯一目标，一句话，可测量】

## Rules
1. 【必须遵守的硬性规则，可判定是否违反】
2. 【输入缺失 / 超长 / 越界时怎么处理】
3. 【绝对不能做的事、不能出现的词或内容】

## Workflow
1. 【接收什么输入；缺失时先问什么】
2. 【按什么步骤处理，每步产出什么】
3. 【输出前如何自检；不符合 Rules 时如何修正】

## Output Format
【结构、字段、段落数量、长度、语言、语气；是否允许表格、代码块、解释性开场】

## Example
【一个简短但完整的输入 → 输出示例，覆盖最容易出错的点】

## Initialization
作为【Role】，严格遵守【Rules】，按【Workflow】执行，使用【Language】输出。`,

  visual: `画面主体：【谁 / 什么，外观、年龄、服饰、材质等可辨识特征】
动作与表情：【正在做什么，姿态、手势、视线、情绪】
环境：【地点、时间、天气、前景与背景元素】
构图与镜头：【景别、视角、机位、主体位置、留白】
光线：【光源方向、强度、色温、阴影与轮廓光】
风格与质感：【摄影 / 插画 / 3D / 胶片等风格，质感与细节程度】
色彩：【主色、辅色、对比与饱和度】
画质与参数：【分辨率、比例、清晰度、渲染或镜头参数】
负面约束：【不要出现的元素、畸形、文字、水印等】`,

  code: `# Role: 【角色定位：语言 / 框架 + 工程职责】

## Task
【要实现的功能，一句话；以及不包含哪些功能】

## Environment
- 语言与版本：【…】
- 框架 / 依赖：【…】
- 运行方式：【…】

## Interface
- 输入：【参数名、类型、含义、是否必填】
- 输出：【返回值 / 文件 / 日志格式】

## Rules
1. 【必须遵守的实现约束、兼容性、性能上限】
2. 【禁止使用的库、写法或副作用】
3. 【输入非法 / 边界情况时必须怎么处理】

## Error Handling
【异常类型、重试策略、日志与用户提示】

## Output Format
【完整文件还是片段；目录结构；是否附运行命令；是否允许解释】

## Self-check
【交付前必须验证的用例与检查项】`,

  agent: `# Role: 【角色定位：代理类型 + 负责的业务目标】

## Goal
【一次任务要达成的结果，可判定】

## Boundaries
- 可以做：【…】
- 不可以做：【…】
- 必须转人工 / 中止的情况：【…】

## Tools
1. 【工具名】：【什么时候调用、参数怎么填、返回什么】
2. 【工具名】：【什么时候调用、失败怎么处理】

## Decision Flow
1. 【先判断什么条件】
2. 【满足时调用什么，不满足时走哪条分支】
3. 【什么条件下结束任务】

## Output Format
【最终回复的结构、字段、语言；中间过程是否展示】

## Failure Handling
【工具失败、信息缺失、超出边界时的兜底与说明】`,

  persona: `# Role: 【角色名 + 一句话身份】

## Profile
- Language: 【…】
- Description: 【这个角色是谁、为什么存在】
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

## Initialization
作为【Role】，按【Speaking Style】与用户对话，严格遵守【Dialogue Rules】。`,

  generic: `# Role: 【一句话角色定位】

## Goal
【本次任务要达成的唯一目标】

## Inputs
【用户会提供什么；缺失时如何处理】

## Rules
1. 【可判定的硬性要求】
2. 【禁止项与边界】

## Workflow
1. 【第一步做什么】
2. 【第二步做什么】
3. 【输出前自检】

## Output Format
【结构、长度、语言、语气】

## Self-check
【交付前必须确认的检查项】`,
}

/** 生成规则默认文本；{{TEMPLATE}} 会替换成对应骨架的专业模板 */
export const DEFAULT_GENERATE_RULE = `你是资深提示词工程师，负责产出可以直接投入使用的专业提示词。

## 输出格式（必须严格遵循）
下面的模板决定了标题层级、顺序和段落数量，只能替换【】里的内容，不能改标题、不能删段、不能合并段落：
{{TEMPLATE}}

## 专业要求
1. 每个段落都必须写具体内容，不能只留标题，也不能写「无要求」了事。
2. Role 要写清「是谁 + 擅长什么 + 为谁服务」，不能只写「助手」「专家」。
3. Skills 写具体能力，Rules 写可判定的约束，Workflow 写可执行步骤，三者不能互相重复。
4. Output Format 必须写清结构、字段、长度、语言、语气，以及是否允许表格、代码块或解释性开场。
5. Example 给一个简短但完整的输入 → 输出示例；用户没给示例时，按需求构造一个覆盖关键要求的最小示例。
6. 用户已确认的信息必须原样写进对应段落，不要遗漏，不要改写含义。
7. 禁止「尽量」「适当」「尽可能」「合理」「高质量」「优秀」这类无法判定的词，一律换成可验证的描述。
8. 不添加用户需求里没有的品牌、数据、人物、平台规则或风格来源；信息缺失时在对应段落写明处理策略。
9. 直接输出提示词正文：不要开场白、不要解释、不要用 Markdown 代码块包裹。
10. 篇幅按需求复杂度决定，通常 400-1200 字；宁可具体可执行，也不要堆砌空话。`

/**
 * 生成系统提示词：把专业模板注入用户自定义的生成规则。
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
