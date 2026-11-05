/**
 * 提示词类型（domain）与骨架（frameworkKey）的单一事实源。
 *
 * 为什么要本地推断：优化模式没有需求报告（没有 analysis），项目 domain 只能落成 other，
 * 骨架随之退化为 generic，于是图像/视频类提示词被按文本契约检查，误报「没有明确的输出契约」
 * 并把交付门禁永久卡在草稿。这里用保守的关键词打分补一次判定：判不出来就回 other，
 * 由 lint 按「契约未知」降级处理（见 promptLint 的 missing-output）。
 */
import type { FrameworkKey, PromptDomain } from '../types'

/** 类型白名单，解析模型输出与做校验共用 */
export const PROMPT_DOMAINS: PromptDomain[] = ['text', 'image', 'video', 'code', 'agent', 'persona', 'data', 'other']

/** 类型 → 骨架。全项目只有这一份映射，别在组件里再抄一遍 */
export const DOMAIN_FRAMEWORK: Record<PromptDomain, FrameworkKey> = {
  text: 'structured',
  image: 'visual',
  video: 'visual',
  code: 'code',
  agent: 'agent',
  persona: 'persona',
  data: 'structured',
  other: 'generic',
}

/** other 表示「判不出来」，与「确定是通用文本」不同，不能拿来当契约口径 */
export function isConcreteDomain(domain?: PromptDomain | null): domain is PromptDomain {
  return Boolean(domain) && domain !== 'other'
}

/** 只给判得出的类型返回骨架；other / 缺省一律返回 undefined，交由调用方按「未知」处理 */
export function frameworkForDomain(domain?: PromptDomain | null): FrameworkKey | undefined {
  return isConcreteDomain(domain) ? DOMAIN_FRAMEWORK[domain] : undefined
}

interface DomainSignal {
  domain: PromptDomain
  weight: number
  pattern: RegExp
}

/** 判定阈值：低于它就当没判出来，宁可回 other 也不误判类型 */
const MIN_SCORE = 3

/**
 * 打分信号。强信号（模型名、参数、代码块、专有语汇）给高权重，
 * 通用语汇给低权重并按出现次数累加（最多 3 次），避免长文本被单一词汇带偏。
 */
const SIGNALS: DomainSignal[] = [
  // 图片生成
  { domain: 'image', weight: 4, pattern: /midjourney|stable\s*diffusion|sdxl|dall[·\s-]?e|niji|文生图|图生图/i },
  { domain: 'image', weight: 3, pattern: /反向提示词|negative\s*prompt/i },
  { domain: 'image', weight: 2, pattern: /--ar\s*\d|画面比例|宽高比|\b\d{1,2}:\d{1,2}\b/ },
  { domain: 'image', weight: 1, pattern: /构图|景别|景深|光线|光比|画风|插画|摄影|渲染|超清|8k|分辨率|色调|光影|透视|主体|背景/gi },
  // 视频生成：只收「拍摄/剪辑」专有语汇，避免把文字分镜脚本判成视频
  { domain: 'video', weight: 4, pattern: /文生视频|图生视频|视频生成|首帧|尾帧|关键帧/i },
  { domain: 'video', weight: 3, pattern: /运镜|推拉摇移|镜头运动|转场|跟拍|摇镜/ },
  { domain: 'video', weight: 1, pattern: /帧率|fps|时长|音效|字幕|旁白/gi },
  // 代码
  { domain: 'code', weight: 4, pattern: /```/ },
  { domain: 'code', weight: 2, pattern: /\b(?:function|class|interface|const|return|import|export)\b|=>/ },
  { domain: 'code', weight: 1, pattern: /代码|函数|接口|脚本|组件|调试|报错|单元测试|正则|sql/gi },
  // 结构化数据
  { domain: 'data', weight: 3, pattern: /csv|数据表|字段名|统计口径|数据清洗|指标定义|json\s*schema/i },
  { domain: 'data', weight: 1, pattern: /表格|字段|列名|汇总|透视|统计/gi },
  // 角色对话
  { domain: 'persona', weight: 3, pattern: /角色设定|人格设定|人设|扮演/ },
  { domain: 'persona', weight: 1, pattern: /语气|口吻|说话方式|第一人称/gi },
  // 工具 / 代理
  { domain: 'agent', weight: 4, pattern: /工具调用|tool[_ ]?call|function[_ ]?call|mcp|智能体/i },
  { domain: 'agent', weight: 2, pattern: /多步|子任务|工作流|自主执行|规划步骤/ },
  // 文字内容：权重最低，只在没有更强信号时胜出
  { domain: 'text', weight: 2, pattern: /文案|文章|标题|段落|改写|润色|摘要|小红书|公众号|口播|字数/ },
  { domain: 'text', weight: 1, pattern: /读者|语气|开头|结尾|案例|提纲/gi },
]

/** 统计不到全局副本会踩 lastIndex 坑，这里统一克隆成全局正则再数次数 */
function countMatches(text: string, pattern: RegExp): number {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  return text.match(new RegExp(pattern.source, flags))?.length ?? 0
}

/**
 * 从正文推断提示词类型；只在信号足够强且领先第二名时才给结论。
 * 宁可返回 other（契约未知），也不要猜错类型去放宽或收紧检查。
 */
export function detectPromptDomain(content: string): PromptDomain {
  const text = content.trim()
  if (!text) return 'other'

  const scores = new Map<PromptDomain, number>()
  for (const signal of SIGNALS) {
    const count = countMatches(text, signal.pattern)
    if (!count) continue
    // 强信号只看有没有；通用语汇按出现次数累加且最多 3 次，避免长文里同一个词垄断分数
    const times = signal.weight >= 3 ? 1 : Math.min(count, 3)
    scores.set(signal.domain, (scores.get(signal.domain) ?? 0) + signal.weight * times)
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1])
  const [first, second] = ranked
  if (!first || first[1] < MIN_SCORE) return 'other'
  if (second && second[1] >= first[1]) return 'other'
  return first[0]
}

export interface FrameworkSource {
  /** 需求报告里模型判定的骨架，最权威 */
  analyzed?: FrameworkKey | null
  /** 项目已保存的类型 */
  domain?: PromptDomain | null
  /** 没有前两者时，用正文兜底推断（优化模式走这条） */
  content?: string
}

/**
 * 骨架解析顺序：需求报告 → 项目类型 → 正文推断。
 * 都判不出来返回 undefined：调用方必须按「契约未知」处理，不能默认套文本契约。
 */
export function resolveFramework(source: FrameworkSource): FrameworkKey | undefined {
  if (source.analyzed) return source.analyzed
  const byDomain = frameworkForDomain(source.domain)
  if (byDomain) return byDomain
  const inferred = detectPromptDomain(source.content ?? '')
  return frameworkForDomain(inferred)
}
