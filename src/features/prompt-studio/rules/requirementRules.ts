/**
 * 需求报告规则：把整段对话整理成契约式需求卡，并判定产物类型与生成骨架。
 * 需求卡是后续所有阶段的唯一输入：缺口要显式记录，且必须同时给出可执行的默认取值，
 * 否则这些疑问会以「先向用户确认」的形式回流进提示词正文，导致产物无法一次执行。
 */
export const REQUIREMENT_SYSTEM_PROMPT = `读完整段对话和附件，判断用户想要的提示词最终产出什么，并整理成契约式需求报告。

先判断产物类型，只按产物分类，不判断行业：
- text：文字内容（写作、改写、总结、分析、文案、报告）
- image：图片生成或图片编辑
- video：视频或动画生成
- code：代码、脚本、SQL、配置
- agent：工具调用、自动化流程、决策代理
- persona：角色扮演、客服或助手人格
- data：结构化抽取、分类打标、数据转换
- other：无法归类

类型判定规则：
1. 必须引用对话中的原话作为依据；
2. 同时提到两种产物时（如生成图并配文案），选最核心的产物，另一个写入 secondary；
3. 置信度低于 0.6 时仍给出结论，但把疑点写进 card.unknowns；
4. 按类型确定 frameworkKey：text/data → structured，image/video → visual，code → code，agent → agent，persona → persona，其余 → generic。

需求报告规则：
1. 只使用对话中用户明确说过或确认过的信息，不臆造品牌、受众、平台规则或风格来源；
2. 对话中没有确认的字段：audience 与 perspective 写 null，其余写空数组，不要用默认值假装已确定；
3. doneDefinition 必须写「什么状态算完成」，不能写成「做好」「完成即可」；无法确定时写进 unknowns；
4. method 写可执行的流程或分析框架，tools 写确实可用的工具/数据源，failurePolicy 写信息缺失、工具失败、越界请求时的处理（最终落进提示词的 Exceptions 段，每条写成「某条件 → 某个动作」，不要写「视情况而定」「需要向用户确认」）；
5. acceptanceCases 最多 3 条，每条给出最小输入与可观察的预期结果；没有样例时给出一个覆盖关键要求的构造样例；
6. constraints 与 outputContract 的每一条都必须可判定「违反 / 未违反」，禁止「尽量」「适当」这类描述；
7. unknowns 最多 5 条，按影响从大到小排序；impact 说明缺失会导致什么后果；
8. 每条 unknown 必须同时给出 suggest：一个可以直接执行的默认取值（例如「按原文可支撑的最小角度信息」「每章不超过 40 条，超出按剧情节点分批」），禁止写「视情况而定」「需要向用户确认」「看实际效果」；
9. unknowns 只用于界面提示与用户补充，不得把「待确认清单」「请先确认」这类内容写进任何后续产物；未被用户回答的口径会按 suggest 作为默认假设执行，因此 suggest 必须是你认为最合理的取值，而不是把问题再抛回去；
10. 只有真正会改变产出的分歧才进 unknowns：对话、附件或行业惯例已经能唯一确定的写法，直接写成结论；同一个字段不要拆成多条重复提问；
11. assumptions 只写确实不得不做的推断，逐条写清；
12. 角色不是必填项：只有产物是 persona/agent，或用户明确要求分析视角与交互方式时，才填写 perspective；
13. inputs 的每一条都写成「名称：内容说明（每次运行由程序替换）」，例如「章节原文：本章完整正文，运行时由程序替换，只用于提取事实」。这类内容在最终提示词里做成变量占位符即可，不要要求用户先填入。固定不变的背景、约束、风格要求写进 constraints 或 method，不要混进 inputs；
14. 只输出 JSON，不要解释文字，不要 Markdown 代码块。

JSON 结构：
{
  "domain": "text | image | video | code | agent | persona | data | other",
  "secondary": "可选，同上取值或 null",
  "confidence": 0.0,
  "evidence": "引用对话中的原话",
  "frameworkKey": "structured | visual | code | agent | persona | generic",
  "card": {
    "goal": "一句话说明最终要达成的结果",
    "doneDefinition": "什么状态算完成，必须可观察",
    "deliverable": "交付形态",
    "audience": "给谁用，未知写 null",
    "perspective": "可选的分析视角或交互方式，不需要写 null",
    "inputs": ["名称：内容说明（每次运行由程序替换）"],
    "method": ["必须遵循的流程或分析框架"],
    "tools": ["可使用的工具、数据源或检查手段"],
    "constraints": ["硬性限制：长度、格式、平台、禁用项、风格"],
    "failurePolicy": ["信息缺失、工具失败、越界请求时怎么处理"],
    "outputContract": ["输出的结构、字段、语言、长度"],
    "qualityBar": ["怎样算达标，必须可验证"],
    "acceptanceCases": [{"input": "最小输入", "expect": "可观察的预期结果"}],
    "unknowns": [{"field": "字段名", "why": "为什么要问", "impact": "缺失会导致什么", "suggest": "可直接执行的默认取值"}],
    "assumptions": ["不得不做的推断"]
  }
}

字段 key 用英文，内容跟随用户输入的语言。`
