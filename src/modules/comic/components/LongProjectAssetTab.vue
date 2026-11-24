<template>
  <!-- 单根节点：顶级页签内直接填充父容器 -->
  <div class="flex h-full min-h-0 flex-col overflow-hidden bg-app-bg text-text-primary">
    <!-- 资产主体：三子视图（信息 | 图片 | 生图工作台）；顶部操作按钮经 #actions 注入子 tab 行右侧 -->
    <div class="min-h-0 flex-1 overflow-hidden">
      <PanelGenAssetTab
        v-if="currentChapter"
        ref="assetTabRef"
        v-model:view="assetView"
        :chapter="currentChapter"
        :panels="panels"
        :analysis-content="analysisDoc?.content ?? ''"
        :script-content="scriptDoc?.content ?? ''"
        :models="models"
        :templates="templates"
        :assets="assets"
        :chapter-assets="chapterAssets"
        :asset-extraction-runs="assetExtractionRuns"
        :storyboard-runs="storyboardRuns"
        :chapter-names="chapterNames"
        :asset-gen-config="assetGenConfig"
        :batch-concurrency="batchConcurrency"
        :painting-style="project?.comicConfig?.paintingStyle"
        :focus-target="focusTarget"
        :mutate-long-project-data="mutateLongProjectData"
        @retry-extraction="retryExtraction"
      >
        <!-- 信息视图：资产提取操作区 + 确认本章资产 -->
        <template v-if="assetView === 'info'" #actions>
          <div class="min-w-0 max-w-2xl">
            <PromptRunBar
              v-model:model-id="extractModelId"
              v-model:template-id="extractTemplateId"
              :models="llmModels"
              :templates="extractTemplates"
              :action-label="extractActionLabel"
              :disabled="extractDisabled"
              :busy="extractBusy"
              confirm-storage-key="comic-long-extract-confirm"
              :build-prompt="buildExtractPrompt"
              @run="runExtraction"
              @import="extractImportVisible = true"
            >
              <!-- 重新提取时不想被上一次的识别结果影响：弹窗内一键让提示词不携带已有资产 -->
              <template #preview-footer="{ setContent }">
                <!-- 分析是原文派生的二次产物：长章节想省 token 时可只带原文 + 剧本 -->
                <label
                  v-if="analysisDoc?.content?.trim()"
                  class="flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-xs text-text-secondary"
                  title="勾选后本次提示词不带原文分析（分析由原文派生，主要作用是剧情核对）；点一下即按当前模型与模板重新生成提示词，会覆盖手动修改。原文分析数据本身不会被删除。"
                >
                  <input
                    type="checkbox"
                    class="h-3.5 w-3.5 accent-amber-400"
                    :checked="!carryAnalysis"
                    @change="toggleCarryAnalysis(setContent)"
                  />
                  不携带原文分析
                  <span v-if="!carryAnalysis" class="text-[11px] text-amber-700 dark:text-amber-300">（已从提示词移除）</span>
                </label>
                <label
                  v-if="assets.length"
                  class="flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-xs text-text-secondary"
                  title="勾选后本次提示词不带项目已有资产清单（按全新资产识别）；点一下即按当前模型与模板重新生成提示词，会覆盖手动修改。已有资产本身不会被删除，同名资产仍会沿用原记录。"
                >
                  <input
                    type="checkbox"
                    class="h-3.5 w-3.5 accent-amber-400"
                    :checked="!carryExistingAssets"
                    @change="toggleCarryExistingAssets(setContent)"
                  />
                  不携带已有资产
                  <span v-if="!carryExistingAssets" class="text-[11px] text-amber-700 dark:text-amber-300">（{{ assets.length }} 条已从提示词移除）</span>
                </label>
              </template>
            </PromptRunBar>
          </div>
          <span
            v-if="scriptFallbackHint"
            class="shrink-0 rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-1 text-[11px] text-amber-300"
            title="本章无原文（从剧本开始创作），提取将以漫画剧本作为底稿"
          >剧本兜底</span>

          <!-- 确认本章资产：唯一行为（本次结果为准），跨章影响在确认弹窗里列明细；已确认过的可重复执行 -->
          <!-- 顶部「尚未确认」提示条已去掉：待确认状态用琥珀实心（confirm-pending-button）表达，已确认过则退回次要描边 -->
          <button
            class="h-9 shrink-0 px-3 text-xs"
            :class="confirmButtonClass"
            :disabled="!assetTabRef?.canConfirmReview"
            :title="confirmButtonTitle"
            @click="confirmAssets()"
          >
            <CheckCircle2 :size="14" />
            {{ assetTabRef?.reviewConfirmed ? '重新确认本章资产' : '确认本章资产' }}
          </button>
        </template>

        <!-- 生图工作台视图：批量提示词 / 批量生图（「生图配置」已移到工作台资产头右侧，按类型分别配置） -->
        <template v-else-if="assetView === 'workbench'" #actions>
          <button
            class="secondary-button h-9 shrink-0 px-3 text-xs"
            :disabled="!assetTabRef?.workbench?.hasPromptTargets || assetTabRef?.workbench?.promptBatchBusy"
            :title="assetTabRef?.workbench?.hasPromptTargets ? '为视觉状态批量生成绘画提示词，可选仅补缺失或全部重新生成' : '本章暂无视觉状态，请先完成资产提取'"
            @click="assetTabRef?.workbench?.openPromptModal()"
          >
            <LoaderCircle v-if="assetTabRef?.workbench?.promptBatchBusy" :size="14" class="animate-spin" />
            <Sparkles v-else :size="14" />
            批量生成提示词
          </button>
          <button
            class="primary-button h-9 shrink-0 px-3 text-xs"
            :disabled="!assetTabRef?.workbench?.hasGenTargets || assetTabRef?.workbench?.batchBusy"
            :title="assetTabRef?.workbench?.hasGenTargets ? `并行生成视觉状态参考图（最多 ${batchConcurrency} 路同时进行，可在绘图配置里调整）` : '没有可生图的视觉状态（需先有提示词且未成图）'"
            @click="assetTabRef?.workbench?.runBatchGen()"
          >
            <LoaderCircle v-if="assetTabRef?.workbench?.batchBusy" :size="14" class="animate-spin" />
            批量生图{{ assetTabRef?.workbench?.batchBusy ? ` ${assetTabRef?.workbench?.batchDone}/${assetTabRef?.workbench?.batchTotal}` : '' }}
          </button>
          <button
            v-if="assetTabRef?.workbench?.batchBusy"
            class="secondary-button h-9 shrink-0 px-3 text-xs"
            title="不再发起新的生图请求，已在跑的几张会跑完"
            @click="assetTabRef?.workbench?.cancelBatchGen()"
          >取消</button>
        </template>
      </PanelGenAssetTab>
      <div v-else class="flex h-full items-center justify-center text-sm text-text-secondary">请先选择章节</div>
    </div>

    <!-- 手动导入资产（外部 AI 代跑）：粘贴 → 解析预览 → 确认后进入审核链路；z-[140] 压过「确认发送内容」弹窗（z-[130]） -->
    <ManualResultImportDialog
      :visible="extractImportVisible"
      title="手动导入资产"
      placeholder="粘贴外部 AI 生成的资产提取结果…"
      z-index-class="z-[140]"
      :busy="extractImporting"
      :parse="parseExtractionPreview"
      @confirm="confirmExtractionImport"
      @close="extractImportVisible = false"
    />

    <!-- 导入覆盖确认：z-[150] 必须高于手动导入弹窗（z-[140]），否则确认框被导入弹窗遮罩盖住点不到。
         用封装弹窗而非 window.confirm：原生阻塞弹窗关闭后，工作台右栏输入框会失焦打不了字。 -->
    <ConfirmDialog
      v-model="importConfirmVisible"
      z-index-class="z-[150]"
      title="覆盖已有提取结果"
      content="本章已有资产提取结果，导入将生成新一版候选，是否继续？"
      confirm-text="覆盖导入"
      @confirm="handleExtractionImportConfirm"
    />

    <!-- 确认本章资产前的明细弹窗：覆盖严格全删、不做跨章保护，跨章影响必须先看见 -->
    <ConfirmExtractionDialog
      v-model="confirmDialogVisible"
      :items="dropPlan"
      :reconfirm="Boolean(assetTabRef?.reviewConfirmed)"
      @confirm="runConfirm"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 长篇项目「资产」顶级页签（2026-09-18 起与分镜平级，位于其左侧）：资产提取 + 审核 + 资产生图工作台（PanelGenAssetTab 三子视图）。
 * 新管线顺序为 原文 → 分析 → 剧本 → 资产 → 分镜：先在此确认本章资产与视觉状态（含参考图），分镜生成时注入本章资产清单。
 * 提取底稿 = 章节原文优先，无原文（从剧本开始）时以漫画剧本兜底并加说明头；
 * 提取上下文 = 原文分析 + 漫画剧本 + 已有资产，
 * 由提示词模板决定插入哪些（模板没写的变量不会进入提示词）。
 * 确认后写回资产与章节引用，并按文本自动回填本章分镜绑定（旧顺序章节有分镜时）。
 * 顶部操作按钮经 #actions 插槽注入子 tab 行右侧（信息 = 提取 + 确认；生图工作台 = 批量提示词/生图/配置）。
 */
import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { v4 as uuidv4 } from 'uuid'
import { CheckCircle2, LoaderCircle, Sparkles } from 'lucide-vue-next'
import { useToast } from '@comic/composables/useToast'
import PromptRunBar from '@comic/components/common/PromptRunBar.vue'
import ManualResultImportDialog from '@comic/components/common/ManualResultImportDialog.vue'
import ConfirmExtractionDialog from '@comic/components/ConfirmExtractionDialog.vue'
import ConfirmDialog from '@comic/components/ConfirmDialog.vue'
import PanelGenAssetTab from '@comic/components/panel-gen/PanelGenAssetTab.vue'
import {
  buildAssetExtractionPrompt,
  buildExtractionSourceText,
  countCandidatesAppearances,
  extractChapterAssets,
  parseAssetExtractionResponse,
} from '@comic/services/assetExtractionService'
import { selectDroppedVariants } from '@comic/services/assetExtractionConfirm'
import { sweepProjectData } from '@comic/services/projectDataCleanup'
import { DEFAULT_BATCH_GEN_CONCURRENCY } from '@comic/utils/batchGenConcurrency'
import type {
  ComicProject,
  LongProjectAssetExtractionRun,
  LongProjectStoryboardPanel,
  ModelConfig,
  PromptTemplate,
} from '@comic/types'

const props = defineProps<{
  projectId: string
  /** 当前章节 ID（由主页面侧栏章节树决定）。 */
  chapterId: string
  /** 主页面共享的项目数据（含 loading 后的完整状态）。 */
  project: ComicProject | null
  models: ModelConfig[]
  templates: PromptTemplate[]
  /** 资产接力定位目标（从分镜页跳转时携带，直达工作台具体资产/视觉状态）。 */
  focusTarget?: { assetId: string; variantId?: string } | null
  mutateLongProjectData: (mutate: (data: NonNullable<ComicProject['longProjectData']>) => void) => Promise<void>
}>()

const toast = useToast()

/** 主页面共享的项目数据（computed 保持 .value 读写习惯；只读）。 */
const project = computed(() => props.project) as Ref<ComicProject | null>
const chapterId = computed(() => props.chapterId)

// ========== 页面状态 ==========

/** 资产子 tab：信息（提取审核）｜图片（资产浏览）｜生图工作台；顶栏操作按钮随其切换。 */
const assetView = ref<'info' | 'images' | 'workbench'>('info')
/** 资产视图实例引用：顶栏按钮调用其暴露的确认/工作台批量操作。 */
const assetTabRef = ref<InstanceType<typeof PanelGenAssetTab>>()

// ========== 确认本章资产（唯一行为：本次结果为准） ==========

/**
 * 覆盖将删除的旧状态明细：逐条列出「资产 · 状态」、引用它的其他章节、图片数。
 * 用于确认弹窗逐条核对 —— 覆盖是严格全删（不跨章感知），其他章节正在用的状态也会被删掉。
 */
const dropPlan = computed(() => {
  const run = latestExtractRun.value
  if (!run) return []
  const chapterNameById = new Map(chapters.value.map((chapter) => [chapter.id, chapter.name]))
  const seen = new Set<string>()
  const items: Array<{ key: string; assetName: string; variantName: string; chapters: string[]; imageCount: number }> = []
  for (const candidate of run.candidates) {
    if (candidate.decision === 'ignore' || candidate.decision === 'pending' || !candidate.suggestedAssetId) continue
    const asset = assets.value.find((item) => item.id === candidate.suggestedAssetId)
    if (!asset) continue
    for (const variant of selectDroppedVariants(asset, candidate)) {
      if (seen.has(variant.id)) continue
      seen.add(variant.id)
      items.push({
        key: variant.id,
        assetName: asset.name,
        variantName: variant.name,
        chapters: [...new Set(chapterAssets.value
          .filter((entry) => entry.variantId === variant.id && entry.chapterId !== chapterId.value)
          .map((entry) => chapterNameById.get(entry.chapterId) ?? '其他章节'))],
        imageCount: (variant.referenceImageIds?.length ?? 0) + (variant.generatedImageIds?.length ?? 0),
      })
    }
  }
  return items
})

const confirmDialogVisible = ref(false)

/**
 * 确认按钮的形态：状态只能靠按钮自己表达（顶部「尚未确认」提示条已去掉）。
 * - 有新结果没确认（`reviewPending`）→ 琥珀实心，唯一的「该点我」信号；
 * - 已确认过一次 → 次要描边（幂等重跑，不该继续抢注意力）；
 * - 不可确认（无结果）→ 同样描边 + 禁用，避免一个亮色按钮却是灰的。
 */
const confirmButtonClass = computed(() => (assetTabRef.value?.reviewPending ? 'confirm-pending-button' : 'secondary-button'))
const confirmButtonTitle = computed(() => assetTabRef.value?.canConfirmReview
  ? (assetTabRef.value?.reviewConfirmed
    ? '再次以本次提取结果为准保存本章资产，并重算分镜绑定（幂等，可重复执行）'
    : '以本次提取结果为准保存本章资产，并重算分镜绑定')
  : '暂无待审核的资产提取结果，请先执行提取')

/** 点确认：先弹明细弹窗（跨章影响必须先看见），确认后才真正执行。 */
function confirmAssets() {
  if (!assetTabRef.value?.canConfirmReview) return
  confirmDialogVisible.value = true
}

/** 弹窗内确认：执行覆盖并关闭；确认成功后直接进生图工作台（下一步就是生成提示词与参考图）。 */
async function runConfirm() {
  confirmDialogVisible.value = false
  await assetTabRef.value?.confirmReview()
  assetView.value = 'workbench'
}

// ========== 派生数据 ==========

const nodes = computed(() => project.value?.longProjectData?.nodes ?? [])
const chapters = computed(() =>
  nodes.value.filter((node) => node.type === 'chapter').sort((a, b) => a.order - b.order || a.createdAt - b.createdAt),
)
const currentChapter = computed(() => chapters.value.find((chapter) => chapter.id === chapterId.value) ?? null)
const assets = computed(() => project.value?.longProjectData?.assets ?? [])
const chapterAssets = computed(() => project.value?.longProjectData?.chapterAssets ?? [])
const assetExtractionRuns = computed(() => project.value?.longProjectData?.assetExtractionRuns ?? [])
/** 项目全部章节分镜（资产引用统计：哪个视觉状态的哪张图被哪些分镜在用）。 */
const storyboardRuns = computed(() => project.value?.longProjectData?.storyboardRuns ?? [])
/** 章节 id → 名称（引用文案展示用，避免在子组件里再解一遍章节树）。 */
const chapterNames = computed(() => Object.fromEntries(chapters.value.map((chapter) => [chapter.id, chapter.name])))
const assetGenConfig = computed(() => project.value?.longProjectData?.assetGenConfig)
/** 批量生图并发数：与分镜共用项目级绘图配置（缺省 15，抽屉里可调）。 */
const batchConcurrency = computed(() => project.value?.imageGenConfig?.concurrency ?? DEFAULT_BATCH_GEN_CONCURRENCY)

/** 本章原文分析 / 漫画剧本文档（资产提取的管线上下文）。 */
const analysisDoc = computed(() => (project.value?.longProjectData?.chapterAnalyses ?? []).find((doc) => doc.chapterId === chapterId.value))
const scriptDoc = computed(() => (project.value?.longProjectData?.chapterScripts ?? []).find((doc) => doc.chapterId === chapterId.value))

/** 本章最近一次已完成分镜（提取出现次数统计与确认后回填绑定的数据源，与分镜页签同口径）。 */
const latestStoryboardRun = computed(() => {
  const chapter = currentChapter.value
  if (!chapter) return null
  return (project.value?.longProjectData?.storyboardRuns ?? [])
    .filter((item) => item.chapterId === chapter.id && item.status === 'completed')
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
})
const panels = computed<LongProjectStoryboardPanel[]>(() => latestStoryboardRun.value?.panels ?? [])

const llmModels = computed(() => props.models.filter((model) => model.category === 'llm'))

/** 章节切换时资产子视图回到「信息」（提取审核为主入口）。 */
watch(chapterId, () => {
  assetView.value = 'info'
})

/** 接力定位：携带目标（分镜页「无参考图」等入口跳转）时直达生图工作台。 */
watch(() => props.focusTarget, (target) => {
  if (target) assetView.value = 'workbench'
}, { immediate: true })

// ========== 资产提取（顶栏信息视图操作区） ==========

/** extract 类型提示词模板。 */
const extractTemplates = computed(() => props.templates.filter((template) => template.type === 'extract').sort((a, b) => a.sortOrder - b.sortOrder))
const extractModelId = ref('')
const extractTemplateId = ref('')

/** 模型/模板列表就绪后初始化默认选择（仅未选择时）。 */
watch([llmModels, extractTemplates], () => {
  if (!extractModelId.value) extractModelId.value = llmModels.value[0]?.id ?? ''
  if (!extractTemplateId.value) extractTemplateId.value = extractTemplates.value[0]?.id ?? ''
}, { immediate: true })

/** 本章提取 run（最新在前）。 */
const chapterExtractRuns = computed(() =>
  assetExtractionRuns.value
    .filter((run) => run.chapterId === chapterId.value)
    .sort((a, b) => b.updatedAt - a.updatedAt))
const latestExtractRun = computed(() => chapterExtractRuns.value[0] ?? null)
const extractBusy = computed(() => latestExtractRun.value?.status === 'running')

/** 提取底稿：原文优先，无原文（从剧本开始）时以剧本兜底。 */
const extractionSourceText = computed(() => buildExtractionSourceText(currentChapter.value?.content ?? '', scriptDoc.value?.content ?? ''))
/** 无原文且剧本非空：顶栏显示「剧本兜底」提示。 */
const scriptFallbackHint = computed(() =>
  !(currentChapter.value?.content ?? '').trim() && Boolean(scriptDoc.value?.content?.trim()))
const extractDisabled = computed(() => !extractionSourceText.value.trim() || !extractModelId.value || !extractTemplateId.value)
const extractActionLabel = computed(() => chapterExtractRuns.value.length ? '重新提取' : '提取资产')

/** 生成最终发送提示词：底稿（原文/剧本兜底）+ 分析 + 剧本 + 已有资产。 */
function buildExtractPrompt(): string {
  const template = extractTemplates.value.find((item) => item.id === extractTemplateId.value)
  return buildAssetExtractionPrompt(template?.content ?? '', extractionSourceText.value, {
    analysis: carryAnalysis.value ? (analysisDoc.value?.content ?? '') : ANALYSIS_OMITTED_NOTE,
    script: scriptDoc.value?.content ?? '',
    existingAssets: carryExistingAssets.value ? assets.value : [],
    withoutExistingAssets: !carryExistingAssets.value,
  })
}

/**
 * 本次提取是否把「已有资产」清单带进提示词（默认带）。
 * 重新提取时上一次的结果会以清单形式进入提示词，模型倾向沿用旧命名/旧状态——
 * 想干净地重来一次就在发送前确认弹窗里勾掉它，提示词里换成一句「当作全新资产识别」。
 * ⚠️ 只影响提示词：候选与已有资产的**匹配口径不变**（同名仍沿用原资产），
 * 否则同一个角色会因重新提取而在项目里变成两条，跨章节连续性直接断掉。
 * 也不删任何数据：上一次提取产生的资产要靠「确认本章资产」（本次结果为准）或工作台清理来收尾。
 * 作用域 = 一次提取：`runExtraction` 用完即复位，不在顶栏留常驻状态（顶栏放不下也不该放）。
 */
const carryExistingAssets = ref(true)

/**
 * 本次提取是否携带「原文分析」（默认带）。
 * 分析是从原文派生的二次产物，信息量约为原文三成；原文与剧本都已在场时，
 * 它只承担剧情轻重核对。长章节想省 token 可在发送前确认弹窗里勾掉。
 * 作用域同样是一次提取：`runExtraction` 用完即复位。
 */
const carryAnalysis = ref(true)
/** 不携带分析时给模型的显式说明，避免退化成「尚未生成原文分析」的误导文案。 */
const ANALYSIS_OMITTED_NOTE = '（本次不携带原文分析，请只依据原文与剧本核对剧情轻重。）'

/** 弹窗内勾选/取消「不携带原文分析」：改开关并按当前模型与模板重算提示词正文。 */
function toggleCarryAnalysis(setContent: (content: string) => void) {
  carryAnalysis.value = !carryAnalysis.value
  setContent(buildExtractPrompt())
}

/** 弹窗内勾选/取消「不携带已有资产」：改开关并按当前模型与模板重算提示词正文。 */
function toggleCarryExistingAssets(setContent: (content: string) => void) {
  carryExistingAssets.value = !carryExistingAssets.value
  setContent(buildExtractPrompt())
}

/** 持久化更新提取 run 的部分字段。 */
function updateExtractRun(runId: string, changes: Partial<LongProjectAssetExtractionRun>) {
  return props.mutateLongProjectData((data) => {
    data.assetExtractionRuns = (data.assetExtractionRuns ?? []).map((run) => run.id === runId ? { ...run, ...changes, updatedAt: Date.now() } : run)
  })
}

/** 执行资产提取（PromptRunBar 已完成发送前确认，prompt 为最终版）。 */
async function runExtraction(prompt: string) {
  const chapter = currentChapter.value
  if (!chapter || !prompt.trim()) return
  const model = llmModels.value.find((item) => item.id === extractModelId.value)
  const template = extractTemplates.value.find((item) => item.id === extractTemplateId.value)
  if (!model || !template) return
  const sourceText = extractionSourceText.value
  // 开关作用域只到这一次提取：本次提示词已经定型，复位避免下次「重新提取」莫名其妙不带资产/分析
  carryExistingAssets.value = true
  carryAnalysis.value = true
  const now = Date.now()
  const run: LongProjectAssetExtractionRun = {
    id: uuidv4(), chapterId: chapter.id, sourceContent: sourceText,
    sourceWordCount: sourceText.replace(/\s/g, '').length,
    modelId: model.id, templateId: template.id,
    prompt, status: 'running', candidates: [], createdAt: now, updatedAt: now,
  }
  await props.mutateLongProjectData((data) => {
    data.assetExtractionRuns = [...(data.assetExtractionRuns ?? []), run]
    // 新版本一落库就压掉更早的历史提取记录（界面只消费最新一版，历史版本纯占体积）
    sweepProjectData(data)
  })
  try {
    const result = await extractChapterAssets({
      model, template, chapterContent: sourceText,
      existingAssets: assets.value,
      analysis: analysisDoc.value?.content ?? '', script: scriptDoc.value?.content ?? '',
      panels: panels.value, prompt,
    })
    await updateExtractRun(run.id, { status: 'completed', candidates: result.candidates, rawResponse: result.rawResponse, error: undefined })
  } catch (error) {
    const message = error instanceof Error ? error.message : '资产提取失败，请重试'
    await updateExtractRun(run.id, { status: 'failed', error: message })
    toast.error(message)
  }
}

/** 失败态的「重新提取」（资产视图 emit）：沿用上次发送的最终提示词。 */
function retryExtraction() {
  const run = latestExtractRun.value
  if (!run?.prompt) return
  void runExtraction(run.prompt)
}

// ========== 资产手动导入（外部 AI 代跑） ==========

const extractImportVisible = ref(false)
/** 导入落库进行中：长篇项目单次写库要序列化整份项目（秒级），期间按钮转圈避免「点了没反应」。 */
const extractImporting = ref(false)

/** 资产导入解析预览：返回标题与候选摘要（解析失败抛错）。 */
function parseExtractionPreview(content: string): { title: string; items: string[] } {
  const candidates = parseAssetExtractionResponse(content, assets.value)
  if (!candidates.length) throw new Error('未识别到任何资产，请检查内容是否符合「# 人物 / # 场景 / # 道具」格式。')
  const typeLabel: Record<string, string> = { character: '人物', scene: '场景', prop: '道具' }
  return {
    title: `解析到 ${candidates.length} 项资产候选`,
    items: candidates.map((candidate) => `${typeLabel[candidate.type] ?? candidate.type} · ${candidate.name}（${candidate.decision === 'merge' ? '沿用已有资产' : '新建'}）`),
  }
}

/** 导入覆盖确认（本章已有提取结果时先弹封装弹窗）。 */
const importConfirmVisible = ref(false)
const pendingExtractImport = ref<string | null>(null)

/** 确认导入资产：解析为候选 → 创建 completed run → 复用 AssetExtractionReview 审核确认链路。 */
async function confirmExtractionImport(content: string) {
  const chapter = currentChapter.value
  if (!chapter || !content.trim() || extractImporting.value) return
  if (latestExtractRun.value) {
    pendingExtractImport.value = content
    importConfirmVisible.value = true
    return
  }
  await applyExtractionImport(content)
}

/** 覆盖确认后的真正落库；导入弹窗在这一步才关闭。 */
function handleExtractionImportConfirm() {
  const content = pendingExtractImport.value
  pendingExtractImport.value = null
  if (content) void applyExtractionImport(content)
}

async function applyExtractionImport(content: string) {
  const chapter = currentChapter.value
  if (!chapter || !content.trim() || extractImporting.value) return
  extractImporting.value = true
  // 先让「导入中…」渲染出来，再跑解析与写库（两者都是同步重活，不然按钮看起来没反应）
  await nextTick()
  try {
    const candidates = parseAssetExtractionResponse(content, assets.value)
    if (!candidates.length) throw new Error('未识别到任何资产，请检查格式。')
    // 出现数统计：有分镜按分镜、无分镜按剧本行（新管线资产先于分镜提取，剧本为常态输入）
    const counts = countCandidatesAppearances(candidates, panels.value, scriptDoc.value?.content ?? '')
    for (const candidate of candidates) candidate.panelAppearances = counts[candidate.id] ?? 0
    const sourceText = extractionSourceText.value
    const now = Date.now()
    const run: LongProjectAssetExtractionRun = {
      id: uuidv4(), chapterId: chapter.id, sourceContent: sourceText,
      sourceWordCount: sourceText.replace(/\s/g, '').length,
      modelId: '', templateId: '', prompt: '',
      status: 'completed', candidates, rawResponse: content, source: 'manual',
      createdAt: now, updatedAt: now,
    }
    await props.mutateLongProjectData((data) => {
      data.assetExtractionRuns = [...(data.assetExtractionRuns ?? []), run]
      sweepProjectData(data)
    })
    extractImportVisible.value = false
    toast.success(`已导入 ${candidates.length} 项资产候选，请审核确认`)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '资产解析失败')
  } finally {
    extractImporting.value = false
  }
}
</script>

<style scoped>
.primary-button { display: flex; align-items: center; justify-content: center; gap: 0.5rem; border-radius: 0.5rem; background: #06b6d4; padding: 0.5rem 0.75rem; font-size: 0.75rem; font-weight: 500; color: #020617; transition: background-color 0.15s ease; }
.primary-button:hover { background: #22d3ee; }
.primary-button:disabled { cursor: not-allowed; opacity: 0.4; }
.primary-button:disabled:hover { background: #06b6d4; }
.secondary-button { display: inline-flex; align-items: center; justify-content: center; gap: 0.25rem; border-radius: 0.5rem; border: 1px solid var(--border-default); color: var(--text-secondary); font-weight: 500; transition: color 0.15s ease, border-color 0.15s ease; background: transparent; }
.secondary-button:hover { color: var(--text-primary); border-color: var(--border-strong); }
/* 「有待确认的提取结果」：唯一需要立刻处理的动作，用琥珀实心从青色的次要动作里跳出来 */
.confirm-pending-button { display: inline-flex; align-items: center; justify-content: center; gap: 0.25rem; border-radius: 0.5rem; border: 1px solid #f59e0b; background: #f59e0b; color: #1c1206; font-weight: 600; box-shadow: 0 0 0 3px rgb(245 158 11 / 0.14); transition: background-color 0.15s ease, box-shadow 0.15s ease; }
.confirm-pending-button:hover { background: #fbbf24; border-color: #fbbf24; box-shadow: 0 0 0 3px rgb(245 158 11 / 0.24); }
.confirm-pending-button:disabled { cursor: not-allowed; opacity: 0.4; box-shadow: none; }
</style>
