import { computed, onBeforeUnmount, ref, type Ref } from 'vue'
import { buildAssetNameIndex, syncPanelsAutoBindings } from '@comic/services/promptAssetService'
import { buildEvidenceRoster } from '@comic/services/panelEvidenceService'
import { bindingScanPrompt } from '@comic/services/panelPromptService'
import {
  mergeScriptLines,
  readScriptLines,
  removeScriptLine,
  splitScriptLineInto,
  syncPanelsFromScript,
  upsertScriptDoc,
} from '@comic/services/storyboardSync'
import { defaultVariant } from '@comic/services/storyboardService'
import type { StoryboardMenuAction } from '@comic/components/StoryboardContextMenu.vue'
import type {
  ComicProject,
  LongProjectAsset,
  LongProjectNode,
  LongProjectPanelArtwork,
  LongProjectStoryboardPanel,
  LongProjectStoryboardRun,
} from '@comic/types'

/**
 * 分镜结构操作 composable（生图工作台左栏右键菜单）。
 *
 * 🔴 2026-11-25 起分镜是**剧本行的投影**：合并 = 剧本多行拼成一行、拆分 = 一行拆成多行、
 * 删除 = 删掉剧本那一行。所有操作都在**同一次 mutate** 里同时写 `chapterScripts` 与
 * `storyboardRuns.panels`，不能分两次写 —— 中间态会让剧本监听再跑一遍同步，把刚改的页冲掉。
 *
 * 合并 / 拆分后靠 `syncPanelsFromScript` 的「文本优先 + 行号兜底」重新认页：
 * 没被改动的行文本不变 → 认回原来的页（成图与描述都不丢）；只有拆分出来的后半段是新页。
 * 操作前记 8 秒可撤销快照（剧本 + 分镜 + 成图一起回滚）。
 */
export function useStoryboardOps(options: {
  mutateLongProjectData: (mutate: (data: NonNullable<ComicProject['longProjectData']>) => void) => Promise<void>
  notify: (type: 'success' | 'info' | 'error', message: string) => void
  /** 当前章节最近一次已完成分镜 run。 */
  currentRun: Ref<LongProjectStoryboardRun | undefined>
  currentChapter: Ref<LongProjectNode | null>
  panelArtworks: Ref<LongProjectPanelArtwork[]>
  /** panelId → artwork 映射（本章）。 */
  artworkMap: Ref<Map<string, LongProjectPanelArtwork>>
  assets: Ref<LongProjectAsset[]>
  chapterOrders: Ref<Record<string, number>>
  /** 批量任务进行中时禁用右键菜单（true = 锁定）。 */
  opsLocked: Ref<boolean>
  /** 本章剧本正文（行同步的唯一文本事实来源）。 */
  getScriptContent: () => string
}) {
  const mergeDialogVisible = ref(false)
  const splitDialogVisible = ref(false)
  const splitTargetPanel = ref<LongProjectStoryboardPanel | null>(null)
  /** 合并方向与行数（由右键菜单选择）。 */
  const mergeDirection = ref<'up' | 'down'>('up')
  const mergeCount = ref(1)

  /** 分镜右键菜单状态。 */
  const panelMenu = ref<{ visible: boolean; x: number; y: number; panel: LongProjectStoryboardPanel | null }>({ visible: false, x: 0, y: 0, panel: null })

  /** 删除确认弹窗（删除是破坏性操作，统一走系统确认弹窗，不再用原生 window.confirm）。 */
  const deleteDialogVisible = ref(false)
  const deleteTargetPanel = ref<LongProjectStoryboardPanel | null>(null)

  /** 删除确认文案：该页已有成图时额外提示会一并移除。 */
  const deleteDialogContent = computed(() => {
    const panel = deleteTargetPanel.value
    if (!panel) return '删除后无法恢复，是否确认删除？'
    const artwork = options.artworkMap.value.get(panel.id)
    const imageCount = artwork?.generatedImageIds?.length ?? 0
    return imageCount > 0
      ? `分镜 ${panel.order} 已有 ${imageCount} 张成图，删除分镜后成图一并移除，是否确认删除？`
      : `删除第 ${panel.order} 页分镜后无法恢复，是否确认删除？`
  })

  /** 请求删除：仅打开确认弹窗，实际删除在用户确认后执行。 */
  function requestDeletePanel(panel: LongProjectStoryboardPanel) {
    const run = options.currentRun.value
    if (!run) return
    if (run.panels.length <= 1) { options.notify('error', '至少保留一页分镜'); return }
    deleteTargetPanel.value = panel
    deleteDialogVisible.value = true
  }

  /** 确认删除：执行删除并关闭弹窗。 */
  async function confirmDeletePanel() {
    const panel = deleteTargetPanel.value
    deleteDialogVisible.value = false
    deleteTargetPanel.value = null
    if (!panel) return
    await deletePanel(panel.id)
  }

  /** 操作前快照（仅一步撤销），8 秒内可恢复 —— 剧本、分镜、成图三者必须一起回滚。 */
  let storyboardOpSnapshot: { runId: string; chapterId: string; script: string; panels: LongProjectStoryboardPanel[]; artworks: LongProjectPanelArtwork[]; label: string } | null = null
  let storyboardUndoTimer: ReturnType<typeof setTimeout> | undefined
  const storyboardUndoAvailable = ref(false)
  const storyboardUndoLabel = ref('')

  /** 待合并分镜（按 order 升序）：当前分镜 + 上/下方相邻 mergeCount 个。 */
  const mergeSelectedPanels = computed(() => {
    const run = options.currentRun.value
    const anchor = panelMenu.value.panel
    if (!run || !anchor) return []
    const index = run.panels.findIndex((panel) => panel.id === anchor.id)
    if (index < 0) return []
    return mergeDirection.value === 'up'
      ? run.panels.slice(Math.max(0, index - mergeCount.value), index + 1)
      : run.panels.slice(index, index + mergeCount.value + 1)
  })

  /** 打开分镜右键菜单（批量任务进行中时禁用）。 */
  function openPanelMenu(event: MouseEvent, panel: LongProjectStoryboardPanel) {
    if (options.opsLocked.value) return
    panelMenu.value = { visible: true, x: event.clientX, y: event.clientY, panel }
  }

  /** 处理分镜右键菜单动作。 */
  function handlePanelMenuAction(action: StoryboardMenuAction) {
    const panel = panelMenu.value.panel
    if (!panel) return
    if (action.action === 'merge-up' || action.action === 'merge-down') {
      mergeDirection.value = action.action === 'merge-up' ? 'up' : 'down'
      mergeCount.value = action.count
      mergeDialogVisible.value = true
      return
    }
    if (action.action === 'split') { openSplitDialog(panel); return }
    if (action.action === 'copy') { copyPanel(panel); return }
    if (action.action === 'delete') { requestDeletePanel(panel); return }
  }

  /** 复制这一行的文本到剪贴板（一页 = 一行原文，没有页块结构可复制）。 */
  function copyPanel(panel: LongProjectStoryboardPanel) {
    const text = (panel.content ?? '').trim()
    if (!text) { options.notify('info', '这一行还是空的'); return }
    void navigator.clipboard?.writeText(text)
      .then(() => options.notify('success', '已复制这一行文本'))
      .catch(() => options.notify('error', '复制失败'))
  }

  /** 打开拆分弹窗。 */
  function openSplitDialog(panel: LongProjectStoryboardPanel) {
    splitTargetPanel.value = panel
    splitDialogVisible.value = true
  }

  /** 记录操作前快照并启动 8 秒撤销窗口。 */
  function snapshotForUndo(label: string) {
    const run = options.currentRun.value
    const chapter = options.currentChapter.value
    if (!run || !chapter) return
    storyboardOpSnapshot = {
      runId: run.id,
      chapterId: chapter.id,
      script: options.getScriptContent(),
      panels: run.panels,
      artworks: options.panelArtworks.value,
      label,
    }
    storyboardUndoLabel.value = label
    storyboardUndoAvailable.value = true
    if (storyboardUndoTimer) clearTimeout(storyboardUndoTimer)
    storyboardUndoTimer = setTimeout(() => { storyboardUndoAvailable.value = false; storyboardOpSnapshot = null }, 8000)
  }

  /** 撤销最近一次结构操作（剧本与分镜一起回到操作前）。 */
  async function undoStoryboardOp() {
    const snapshot = storyboardOpSnapshot
    if (!snapshot) return
    if (storyboardUndoTimer) clearTimeout(storyboardUndoTimer)
    storyboardUndoAvailable.value = false
    storyboardOpSnapshot = null
    await options.mutateLongProjectData((data) => {
      writeScript(data, snapshot.chapterId, snapshot.script)
      data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === snapshot.runId ? { ...item, panels: snapshot.panels, updatedAt: Date.now() } : item)
      data.panelArtworks = snapshot.artworks
    })
    options.notify('success', '已撤销上一步操作')
  }

  /** 工件状态标记：内容变化且有描述时置为 stale；进行中置为 failed。 */
  function reevaluatePromptStatus(artwork: LongProjectPanelArtwork, contentChanged: boolean): LongProjectPanelArtwork['promptStatus'] {
    if (artwork.promptStatus === 'running' || artwork.promptStatus === 'pending') return 'failed'
    if (contentChanged && artwork.imagePrompt?.trim()) return 'stale'
    return artwork.promptStatus
  }

  /** 分镜页对应的剧本行号（缺 `scriptLine` 的旧页按 order 兜底）。 */
  function lineOf(panel: LongProjectStoryboardPanel): number {
    return typeof panel.scriptLine === 'number' ? panel.scriptLine : Math.max(0, panel.order - 1)
  }

  /** 写剧本正文（不存在时按「手写」建一份，口径统一在 `upsertScriptDoc`）。 */
  function writeScript(data: NonNullable<ComicProject['longProjectData']>, chapterId: string, content: string) {
    const next = upsertScriptDoc(data.chapterScripts ?? [], chapterId, content)
    if (next !== data.chapterScripts) data.chapterScripts = next
  }

  /**
   * 执行合并：连续 N 页 = 剧本连续 N 行拼成一行。
   *
   * 保留**用户选中那一页**的 id（成图并集并入，其余页的图不丢）：
   * 先把它的 content 改成合并后的文本，再同步 —— 文本匹配就能把 id 认回它，
   * 而不是被合并区间的第一页抢走。
   */
  async function applyMerge(sourcePanelId: string) {
    const run = options.currentRun.value
    const chapter = options.currentChapter.value
    const panelsToMerge = mergeSelectedPanels.value
    if (!run || !chapter || panelsToMerge.length < 2) return
    snapshotForUndo(`已合并 ${panelsToMerge.length} 个分镜`)

    const kept = panelsToMerge.find((panel) => panel.id === sourcePanelId) ?? panelsToMerge[0]
    const startLine = lineOf(panelsToMerge[0])
    const nextScript = mergeScriptLines(options.getScriptContent(), startLine, panelsToMerge.length)
    const mergedText = readScriptLines(nextScript)[startLine]?.text ?? panelsToMerge.map((panel) => panel.content).join('')

    const otherIds = panelsToMerge.filter((panel) => panel.id !== kept.id).map((panel) => panel.id)
    const basePanels = run.panels
      .filter((panel) => !otherIds.includes(panel.id))
      .map((panel) => panel.id === kept.id ? { ...panel, content: mergedText } : panel)
    const nextPanels = syncPanelsFromScript(readScriptLines(nextScript), basePanels).panels

    // 成图归属：保留页吃下其余页的候选图
    const extraImages = otherIds.flatMap((id) => options.artworkMap.value.get(id)?.generatedImageIds ?? [])
    let nextArtworks = options.panelArtworks.value.filter((artwork) => artwork.chapterId !== chapter.id || !otherIds.includes(artwork.panelId))
    if (extraImages.length) {
      const hasKept = nextArtworks.some((artwork) => artwork.panelId === kept.id)
      if (hasKept) {
        nextArtworks = nextArtworks.map((artwork) => artwork.panelId === kept.id ? {
          ...artwork,
          generatedImageIds: [...new Set([...(artwork.generatedImageIds ?? []), ...extraImages])],
          promptStatus: reevaluatePromptStatus(artwork, true),
          genStatus: artwork.genStatus === 'running' ? 'failed' : artwork.genStatus,
          updatedAt: Date.now(),
        } : artwork)
      } else {
        // 保留页本来没有画面记录：搬一份过来（图与描述都跟着走）
        const donor = options.artworkMap.value.get(otherIds[0])
        if (donor) {
          nextArtworks = [...nextArtworks, {
            ...donor,
            panelId: kept.id,
            generatedImageIds: [...new Set([...(donor.generatedImageIds ?? []), ...extraImages])],
            promptStatus: reevaluatePromptStatus(donor, true),
            updatedAt: Date.now(),
          }]
        }
      }
    }

    await options.mutateLongProjectData((data) => {
      writeScript(data, chapter.id, nextScript)
      data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === run.id ? { ...item, panels: nextPanels, updatedAt: Date.now() } : item)
      data.panelArtworks = nextArtworks
    })
    options.notify('success', `已合并 ${panelsToMerge.length} 行为 1 行，剧本已同步`)
  }

  /**
   * 执行拆分：把这一页对应的剧本行拆成 `parts` 多行。
   * 第一段留在原页（成图与描述随 panelId 保留，内容变化时标记 stale），其余为新页。
   */
  async function applySplit(parts: string[]) {
    const run = options.currentRun.value
    const chapter = options.currentChapter.value
    const parent = splitTargetPanel.value
    if (!run || !chapter || !parent || parts.length < 2) return
    snapshotForUndo(`已拆分分镜 ${parent.order} 为 ${parts.length} 个`)

    const line = lineOf(parent)
    const nextScript = splitScriptLineInto(options.getScriptContent(), line, parts)
    // 父页先改成第一段，sync 时靠文本把它的 id 认回来（成图不丢）
    const basePanels = run.panels.map((panel) => panel.id === parent.id ? { ...panel, content: parts[0] } : panel)
    const sync = syncPanelsFromScript(readScriptLines(nextScript), basePanels)

    const parentArtwork = options.artworkMap.value.get(parent.id)
    let nextArtworks = options.panelArtworks.value
    if (parentArtwork && parts[0] !== parent.content) {
      nextArtworks = nextArtworks.map((artwork) => artwork.panelId === parent.id ? { ...artwork, promptStatus: reevaluatePromptStatus(artwork, true), updatedAt: Date.now() } : artwork)
    }

    await options.mutateLongProjectData((data) => {
      writeScript(data, chapter.id, nextScript)
      data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === run.id ? { ...item, panels: sync.panels, updatedAt: Date.now() } : item)
      data.panelArtworks = nextArtworks
    })
    splitTargetPanel.value = null
    options.notify('success', `已拆分为 ${parts.length} 行，剧本已同步`)
  }

  /**
   * 删除一页分镜 = 删掉剧本那一行（含其画面记录）。仅剩一页时拒绝删除；
   * 弹窗确认由 requestDeletePanel/confirmDeletePanel 负责，此处直接执行。
   * 8 秒内可撤销。
   */
  async function deletePanel(panelId: string) {
    const run = options.currentRun.value
    const chapter = options.currentChapter.value
    if (!run || !chapter) return
    const target = run.panels.find((panel) => panel.id === panelId)
    if (!target) return
    if (run.panels.length <= 1) { options.notify('error', '至少保留一页分镜'); return }
    snapshotForUndo(`已删除分镜 ${target.order}`)
    const nextScript = removeScriptLine(options.getScriptContent(), lineOf(target))
    const basePanels = run.panels.filter((panel) => panel.id !== panelId)
    const nextPanels = syncPanelsFromScript(readScriptLines(nextScript), basePanels).panels
    await options.mutateLongProjectData((data) => {
      writeScript(data, chapter.id, nextScript)
      data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === run.id ? { ...item, panels: nextPanels, updatedAt: Date.now() } : item)
      data.panelArtworks = (data.panelArtworks ?? []).filter((item) => item.panelId !== panelId)
    })
    options.notify('success', '已删除这一行，剧本已同步')
  }

  /**
   * 分镜文本自动绑定同步：编辑/合并/拆分后重算这一镜的绑定。
   *
   * 顺序固定：**先按提取时记下的状态出处对位**（默认路径，零成本、状态确定），
   * 再扫这一行原文里出现的资产名补它没覆盖的（明确状态名优先 → 延续上一页 → 章节范围默认）。
   *
   * 画面描述只在 `bindingScanPrompt` 放行时并入扫描文本 —— 过期描述（stale）写的是别的画面。
   */
  function autoSyncBindings(panels: LongProjectStoryboardPanel[], chapterId: string): LongProjectStoryboardPanel[] {
    const scanPanels = panels.map((panel) => ({
      ...panel,
      imagePrompt: panel.imagePrompt ?? bindingScanPrompt(options.artworkMap.value.get(panel.id)),
    }))
    const synced = syncPanelsAutoBindings(
      scanPanels,
      buildAssetNameIndex(options.assets.value),
      (asset) => defaultVariant(asset, chapterId, options.chapterOrders.value),
      { evidenceRoster: buildEvidenceRoster(options.assets.value, chapterId) },
    )
    // imagePrompt 属于 panelArtworks；这里只把扫描所得绑定写回 storyboard panel，避免双份存储。
    return synced.map((panel, index) => {
      const source = panels[index]
      if (panel.assetBindings === scanPanels[index].assetBindings) return source
      return { ...source, assetBindings: panel.assetBindings }
    })
  }

  onBeforeUnmount(() => {
    if (storyboardUndoTimer) clearTimeout(storyboardUndoTimer)
  })

  return {
    mergeDialogVisible, splitDialogVisible, splitTargetPanel,
    panelMenu, storyboardUndoAvailable, storyboardUndoLabel, mergeSelectedPanels,
    deleteDialogVisible, deleteTargetPanel, deleteDialogContent, requestDeletePanel, confirmDeletePanel,
    openPanelMenu, openSplitDialog, handlePanelMenuAction, copyPanel, deletePanel,
    undoStoryboardOp, applyMerge, applySplit, autoSyncBindings, reevaluatePromptStatus,
  }
}
