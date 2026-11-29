import { ref } from 'vue'
import type {
  LongProjectAsset,
  LongProjectAssetVariant,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
  ModelConfig,
} from '@comic/types'
import {
  CAST_BATCH_SIZE,
  buildCastTargets,
  buildPanelCastPrompt,
  formatCastBindings,
  parsePanelCastResponse,
  toCastBindings,
  type CastBindingIssue,
  type CastRoster,
  type CastTargetPanel,
} from '@comic/services/panelCastService'
import { inferPanelPrompt } from '@comic/services/panelPromptService'

/** 每批几镜（定义在服务层：弹窗要用它写文案，执行层要用它切批）。 */
export const DEFAULT_CAST_BATCH_SIZE = CAST_BATCH_SIZE

/** 一批判定结果（调用方按 panelId 合并进 `panel.assetBindings`）。 */
export interface PanelCastPatch {
  panelId: string
  cast: LongProjectStoryboardAssetBinding[]
}

export interface PanelCastRunResult {
  /** 计划判定的镜数 */
  total: number
  /** 拿到模型结果并已写库的镜数 */
  done: number
  /** 请求失败 / 模型漏写的镜数（这些镜的原有绑定保持不动） */
  failed: number
  /** 被校验丢弃的条目（名册外 / 证据对不上 / 状态过多…），只用于提示，不落库 */
  issues: CastBindingIssue[]
}

/**
 * 分镜资产绑定判定（panel-cast）的执行层：拼请求 → 调 LLM → 解析 → 校验 → 交回一批 patch。
 *
 * 与扫描的关系：本文件**只写 `matchSource: 'model'`**，用户手工改的绑定由调用方的
 * `mergeCastBindings` 保住。校验规则全在 `panelCastService`（纯函数），这里只负责顺序、
 * 分批、状态延续（上一镜 → 本镜）、进度与取消。
 */
export function usePanelCastRun(options: {
  /** 名册每次执行现取（资产可能刚被改过） */
  resolveRoster: () => CastRoster
  /** 章节默认状态（状态判不出来时兜底，与扫描同一口径） */
  resolveFallbackVariant: (asset: LongProjectAsset) => LongProjectAssetVariant | undefined
  /** 一批一次落库（调用方负责与库内最新绑定合并，别在并发里整体写 project） */
  applyCast: (patches: PanelCastPatch[]) => Promise<void>
  /** 调 LLM 的入口（缺省 `inferPanelPrompt`；单测注入桩，免得拉起整条 LLM 链路） */
  request?: (prompt: string, model: ModelConfig) => Promise<string>
}) {
  const callModel = options.request ?? ((prompt: string, model: ModelConfig) => inferPanelPrompt({ model, prompt }))
  const busy = ref(false)
  const done = ref(0)
  const total = ref(0)
  /** 取消语义：不再发新请求，正在跑的这一批跑完为止。 */
  const cancelling = ref(false)

  function cancel() {
    if (busy.value) cancelling.value = true
  }

  function chunk<T>(items: T[], size: number): T[][] {
    const result: T[][] = []
    for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size))
    return result
  }

  /** 本镜窗口原文（本镜 + 前后行）：evidence 校验的范围口径，与提示词给模型的上下文一致。 */
  function windowTextOf(target: CastTargetPanel): string {
    return [...(target.before ?? []), target.panel.content, ...(target.after ?? [])].join('\n')
  }

  async function run(payload: {
    model: ModelConfig
    templateContent: string
    /** 全章分镜（按 order 升序不必保证，内部会排） */
    panels: LongProjectStoryboardPanel[]
    /** 原文分析（只用于时间线判断） */
    analysisText?: string
    /** 只判定这一镜（单镜入口）；缺省 = 全章分批 */
    panelId?: string
    /**
     * 只判定「一个资产都没绑上」的镜（补漏用）：出处是模型写的，总会漏几镜，
     * 全章重判太贵，这里只补空镜。缺省 = 全章。
     */
    onlyUnbound?: boolean
    /** 单镜入口里用户在弹窗中改过的提示词（缺省按模板现拼） */
    promptOverride?: string
    batchSize?: number
  }): Promise<PanelCastRunResult> {
    const roster = options.resolveRoster()
    const ordered = [...payload.panels].sort((left, right) => left.order - right.order)
    // 状态延续的起点：库里现有的绑定（含手工），判定后逐镜前推
    const bindingsByOrder = new Map<number, LongProjectStoryboardAssetBinding[]>()
    ordered.forEach((panel) => bindingsByOrder.set(panel.order, panel.assetBindings ?? []))
    const hasAsset = (order: number) =>
      (bindingsByOrder.get(order) ?? []).some((binding) => binding.assetId || binding.assetName)
    const allTargets = buildCastTargets(ordered)
    // 补漏：只挑一个资产都没绑上的镜（按 order 查完整面板，`CastTargetPanel.panel` 不带绑定）
    const scopedTargets = payload.onlyUnbound
      ? allTargets.filter((target) => !hasAsset(target.panel.order))
      : allTargets
    const execTargets = payload.panelId
      ? scopedTargets.filter((target) => target.panel.id === payload.panelId)
      : scopedTargets
    const result: PanelCastRunResult = { total: execTargets.length, done: 0, failed: 0, issues: [] }
    if (!execTargets.length) return result
    if (!roster.entries.length) {
      result.failed = execTargets.length
      return result
    }

    const orderIndex = new Map<number, number>()
    ordered.forEach((panel, index) => orderIndex.set(panel.order, index))
    const prevBindingsOf = (order: number): LongProjectStoryboardAssetBinding[] => {
      const index = orderIndex.get(order)
      if (index === undefined || index <= 0) return []
      return bindingsByOrder.get(ordered[index - 1].order) ?? []
    }

    busy.value = true
    cancelling.value = false
    done.value = 0
    total.value = execTargets.length
    try {
      const size = payload.panelId ? 1 : Math.max(1, payload.batchSize ?? DEFAULT_CAST_BATCH_SIZE)
      for (const batch of chunk(execTargets, size)) {
        if (cancelling.value) break
        const firstOrder = batch[0].panel.order
        const prevText = formatCastBindings(prevBindingsOf(firstOrder))
        const prompt = payload.promptOverride?.trim() || buildPanelCastPrompt({
          templateContent: payload.templateContent,
          roster,
          targets: batch,
          prevCastText: prevText || undefined,
          analysisText: payload.analysisText,
        })
        let raw = ''
        try {
          raw = await callModel(prompt, payload.model)
        } catch (error) {
          console.error('[资产绑定] 本批判定失败:', error)
          result.failed += batch.length
          continue
        }
        const parsed = parsePanelCastResponse(raw, batch.map((target) => target.panel.order))
        const patches: PanelCastPatch[] = []
        for (const target of batch) {
          const entry = parsed.entries.find((item) => item.order === target.panel.order)
          if (!entry) {
            // 模型漏了这镜 / 该条 JSON 坏了：不动原绑定，也不清空，只计失败
            result.failed += 1
            continue
          }
          const checked = toCastBindings({
            order: target.panel.order,
            cast: entry.cast,
            roster,
            windowText: windowTextOf(target),
            prevBindings: prevBindingsOf(target.panel.order),
            fallbackVariant: options.resolveFallbackVariant,
          })
          result.issues.push(...checked.issues)
          // 即使这一镜判定为「无资产」，也要落一条空结果（清掉上一轮的 model 绑定）
          bindingsByOrder.set(target.panel.order, checked.bindings)
          patches.push({ panelId: target.panel.id, cast: checked.bindings })
        }
        if (patches.length) {
          await options.applyCast(patches)
          result.done += patches.length
          done.value += patches.length
        }
      }
      return result
    } finally {
      busy.value = false
      cancelling.value = false
    }
  }

  return { busy, done, total, cancelling, run, cancel }
}
