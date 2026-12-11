<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- 内容区 -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
      <!-- 输入框：前置/后置共用属性与动态参考图定义都由 composeFinalPrompt 在复制 / 生图时实时拼接，
           不再在上方下方做只读预览（2026-09-22 简化）。 -->
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-sm shadow-black/10">
        <div class="relative min-h-32 flex-1">
          <!-- 资产名高亮层：与 textarea 同尺寸、同盒模型、同滚动位置的镜像层，只负责着色。
               资产名会被包成 tag（颜色按资产类型：人物/场景/道具各一色）。
               🔴 两层的 padding 必须写成同一份：`absolute inset-0` 是相对 **padding box** 定位的，
               而 textarea 在 content box 里，一旦外层再套 p-4，两层就差整整一圈，文字会重影。 -->
          <div
            ref="highlightRef"
            class="prompt-highlight pointer-events-none absolute inset-0 whitespace-pre-wrap break-words p-4 text-xs leading-relaxed"
            aria-hidden="true"
            v-html="highlightedPrompt"
            @mouseover="onHighlightMouseOver"
            @mouseleave="onHighlightMouseLeave"
            @mousedown="onHighlightMouseDown"
          />
          <textarea
            ref="textareaRef"
            v-model="activeSlot.text"
            class="prompt-input custom-scrollbar relative h-full w-full resize-none bg-transparent p-4 text-xs leading-relaxed text-transparent placeholder:text-text-muted focus:outline-none"
            placeholder="在此输入本分镜的画面描述（生图提示词），可点击底部「AI 推导」由 LLM 生成后再修改..."
            spellcheck="false"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            @scroll="syncHighlightScroll"
          />
        </div>
      </div>

      <!-- 输入框下方一行：**左=本分镜的多条提示词**（选中哪条就编辑 / 发送哪条），
           **右=这一条的开关**（决定实际发哪些图，图号随之重编）。
           提示词条存在本镜的画面工件上，切镜不会串到别的分镜去。 -->
      <div class="mt-1.5 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div class="flex min-w-0 flex-wrap items-center gap-1">
          <button
            v-for="(slot, index) in slots"
            :key="slot.id"
            class="rounded-md border px-2 py-0.5 text-[11px] transition-colors"
            :class="slot.id === activeId ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300' : 'border-border-subtle text-text-muted hover:border-border-default hover:text-text-primary'"
            :title="`切换到提示词 ${index + 1}${(slot.text ?? '').trim() ? '' : '（空）'}`"
            @click="selectSlot(slot.id)"
          >提示词 {{ index + 1 }}</button>
          <button
            class="flex h-5 w-5 items-center justify-center rounded-md border border-dashed border-border-subtle text-text-muted transition-colors hover:border-border-default hover:text-text-primary"
            title="新增一条空白提示词"
            @click="addSlot"
          ><Plus :size="12" /></button>
          <button
            v-if="slots.length > 1"
            class="flex h-5 w-5 items-center justify-center rounded-md border border-border-subtle text-text-muted transition-colors hover:border-red-500/40 hover:text-red-400"
            title="删除当前这条提示词"
            @click="removeActiveSlot"
          ><Trash2 :size="12" /></button>
        </div>
        <div class="ml-auto flex shrink-0 items-center gap-3">
          <ToggleSwitch
            :model-value="activeSlot.attachShared !== false"
            label="拼接共用属性"
            @update:model-value="setAttachShared"
          />
          <ToggleSwitch
            :model-value="activeSlot.useAssetRefs !== false"
            label="使用资产参考图"
            @update:model-value="setUseAssetRefs"
          />
          <span class="text-[10px] text-text-muted">随这条发送 {{ selectedRefCount }} 张图</span>
        </div>
      </div>

      <div v-if="bindingAuditLabels.length" class="mt-1.5 flex shrink-0 items-start gap-1.5 border-l-2 border-amber-500/70 bg-amber-500/5 px-2 py-1.5 text-[10px] leading-4 text-amber-300">
        <AlertTriangle :size="13" class="mt-0.5 shrink-0" />
        <span class="min-w-0 flex-1">资产绑定待确认：{{ bindingAuditLabels.join('、') }}</span>
        <button
          class="flex h-5 w-5 shrink-0 items-center justify-center rounded text-amber-300 transition-colors hover:bg-amber-500/15 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="repairingBindings"
          title="重新检查并补齐资产绑定"
          @click="emit('repair-bindings', promptText.trim())"
        >
          <RefreshCw :size="13" :class="repairingBindings ? 'animate-spin' : ''" />
        </button>
      </div>

      <!-- 旧版「参考图上传」留下的附加图：入口已移到单图调整弹窗，但存量数据仍会随生图发出，
           所以必须让它可见、可清 —— 否则用户会遇到「每次生图都多带几张看不见的图」。 -->
      <div v-if="activeUploads.length" class="mt-1.5 flex shrink-0 items-center gap-1.5 text-[10px] text-text-muted">
        <span>本条另有 {{ activeUploads.length }} 张历史附加参考图会随生图发送</span>
        <button class="underline decoration-dotted underline-offset-2 hover:text-text-primary" @click="clearLegacyUploads">清除</button>
      </div>

    </div>

    <!-- 底部单镜操作（与短篇「单页操作」一致） -->
    <div class="shrink-0 border-t border-border-subtle p-3">
      <div class="rounded-xl border border-border-subtle bg-surface p-3 shadow-sm shadow-black/10">
        <div class="mb-2 flex items-center justify-between gap-2">
          <span class="text-[11px] font-medium text-text-secondary">单镜操作</span>
          <div class="flex min-w-0 items-center gap-2">
            <p class="min-w-0 truncate text-[10px] text-text-muted">分镜 {{ panel.order }} · {{ promptText.length.toLocaleString() }} 字符</p>
            <span v-if="isManuallyEdited" class="flex shrink-0 items-center gap-1 text-[10px] text-amber-300">
              <Pencil :size="11" />已手动修改
            </span>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-1.5">
            <!-- AI 推导按钮 -->
            <button
              class="flex items-center gap-1.5 rounded-lg border border-purple-500/30 px-3 py-1.5 text-[11px] text-purple-400 transition-colors hover:bg-purple-500/10 disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="promptBusy"
              :title="artwork?.imagePrompt?.trim() ? '使用 LLM 重新推导画面描述' : '使用 LLM 推导画面描述'"
              @click="$emit('infer')"
            >
              <Sparkles :size="14" />
              AI 推导
            </button>
            <!-- 查看最终提示词：弹出弹窗查看当前拼接后发给 AI 生图的完整提示词 -->
            <button
              class="flex items-center gap-1.5 rounded-lg border border-border-subtle px-2.5 py-1.5 text-[11px] text-text-secondary transition-colors hover:border-border-default hover:text-text-primary"
              title="查看拼接后的最终生图提示词（前置共用属性 + 动态图号定义 + 画面描述 + 后置共用属性）"
              @click="showPromptModal = true"
            >
              <FileText :size="13" />
              查看提示词
            </button>
            <!-- 生图主按钮：无图叫「开始生成」，有图叫「重新生成」 -->
            <button
              class="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-r from-amber-500 to-orange-600 px-3 py-1.5 text-[11px] font-medium text-white shadow-lg shadow-amber-500/20 transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="!promptText.trim() || generating"
              :title="!promptText.trim() ? '请先输入画面描述' : bindingAuditLabels.length ? '生成前将自动补绑并校验待确认项' : '按参考图设置生成本分镜画面'"
              @click="handleSingleGenerate"
            >
              <LoaderCircle v-if="generating" :size="14" class="animate-spin" />
              <Eye v-else :size="14" />
              {{ hasGenerated ? '重新生成' : '开始生成' }}
            </button>
        </div>
      </div>
    </div>

    <!-- 最终生图提示词查看弹窗：与「开始生成」完全同源（composeFinalPrompt 实时拼装） -->
    <Teleport to="body">
      <Transition name="fade">
        <div
          v-if="showPromptModal"
          class="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 p-6"
          @click.self="showPromptModal = false"
        >
          <div class="flex max-h-[82vh] w-[min(760px,92vw)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl">
            <div class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-3.5">
              <h2 class="text-sm font-semibold text-text-primary">最终生图提示词 · 第 {{ panel.order }} 镜 · 提示词 {{ activeSlotIndex + 1 }}</h2>
              <button
                class="flex h-7 w-7 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
                @click="showPromptModal = false"
              ><X :size="15" /></button>
            </div>
            <pre class="custom-scrollbar min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 text-xs leading-relaxed text-text-primary">{{ finalPrompt }}</pre>
            <div class="flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
              <p class="text-[10px] text-text-muted">共 {{ finalPrompt.length.toLocaleString() }} 字符 · 与「开始生成」发送内容一致</p>
              <div class="flex items-center gap-2">
                <button
                  class="flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-[11px] text-text-secondary transition-colors hover:border-border-default hover:text-text-primary"
                  @click="copyFinalPrompt"
                >
                  <Check v-if="copied" :size="12" class="text-emerald-400" />
                  <Copy v-else :size="12" />
                  {{ copied ? '已复制' : '复制' }}
                </button>
                <button
                  class="rounded-lg bg-cyan-500 px-4 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
                  @click="showPromptModal = false"
                >关闭</button>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- 状态选择浮层：悬停资产名时选这一镜用哪个视觉状态（文本不变，以手动选择为准） -->
    <Teleport to="body">
      <div
        v-if="statePopover"
        class="fixed z-[130] w-60 rounded-lg border border-border-subtle bg-surface p-2 shadow-2xl shadow-black/40"
        :style="{ top: statePopover.top + 'px', left: statePopover.left + 'px' }"
        @mouseenter="cancelHidePopover"
        @mouseleave="scheduleHidePopover"
      >
        <p class="mb-1.5 px-1 text-[11px] font-medium text-text-primary">{{ statePopover.asset.name }}<span class="ml-1 font-normal text-text-muted">· 单选状态</span></p>
        <div class="custom-scrollbar max-h-56 space-y-1 overflow-y-auto">
          <button
            v-for="variant in statePopover.asset.variants"
            :key="variant.id"
            type="button"
            class="flex w-full items-center gap-2 rounded-md border px-1.5 py-1 text-left text-[11px] transition-colors"
            :class="isMentionVariant(statePopover.asset.id, statePopover.occurrence, variant.id)
              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-500 dark:text-cyan-400'
              : 'border-transparent text-text-secondary hover:bg-elevated'"
            @click="selectVariantBinding(statePopover.asset, variant)"
          >
            <img
              v-if="variantThumb(variant)"
              :src="variantThumb(variant)"
              class="h-8 w-8 shrink-0 rounded object-cover"
              alt=""
            />
            <span v-else class="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-elevated text-[9px] text-text-muted">无图</span>
            <span class="min-w-0 flex-1 truncate">{{ variant.name }}</span>
            <Check v-if="isMentionVariant(statePopover.asset.id, statePopover.occurrence, variant.id)" :size="12" class="shrink-0" />
          </button>
        </div>
        <p v-if="!statePopover.asset.variants.length" class="px-1 py-1 text-[10px] text-text-muted">该资产还没有视觉状态</p>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/**
 * 分镜生图工作台右栏（提示词模式）：**多条可切换的提示词** + 底部「单镜操作」
 * （AI 推导 / 查看提示词 / 开始生成）。提示词防抖自动保存。
 *
 * **选中哪条就发哪条**：每条自带正文与两个取图开关。
 * 开关决定这条实际发哪些图，图号随之重编（见 `slotRefManifest`）——
 * 关掉「拼接共用属性」后共用属性图不进这次请求，剩下的图从「图1」重新编号。
 *
 * `imagePrompt` 仍是绑定扫描与过期判定的唯一来源，**恒等于第 1 条的正文**（互为镜像）：
 * 只有第 1 条的编辑会写它，第 2 条及以后只活在自己的候选条里 —— 因此切换选中条、
 * 改别条的开关都不会动到描述，也不会触发绑定重算。
 *
 * 2026-09-22 简化：去掉了上下两块只读预览与文本框内的资产名高亮 —— 编辑区只留纯描述文本；
 * 2026-09-23：右栏不再重复列出资产图与上移/下移（中栏已按类型展示并带「图N」角标）。
 * 2026-11-09：**删掉参考图上传折叠区与「复制」按钮** —— 上传图改为「单图调整」弹窗里的
 * 一次性附加图（只服务那一次调整，不写回本条），复制仍可在「查看提示词」弹窗里做。
 */
import { computed, reactive, ref, watch } from 'vue'
import { AlertTriangle, Check, Copy, Eye, FileText, LoaderCircle, Pencil, Plus, RefreshCw, Sparkles, Trash2, X } from 'lucide-vue-next'
import { v4 as uuidv4 } from 'uuid'
import type { GenPromptSlot, LongProjectAsset, LongProjectAssetMention, LongProjectPanelArtwork, LongProjectStoryboardAssetBinding, LongProjectStoryboardPanel, SharedPromptBlock } from '@comic/types'
import ToggleSwitch from '@comic/components/common/ToggleSwitch.vue'
import { composeFinalPrompt, slotRefManifest, storyboardVariantImages } from '@comic/services/panelPromptService'
import { createGenPromptSlot, normalizeGenPromptSlot } from '@comic/utils/genPromptSlots'
import type { PanelRefManifest } from '@comic/services/panelRefManifest'
import { useToast } from '@comic/composables/useToast'
import { auditPanelAssetBindings, buildAssetNameIndex, formatPanelBindingAuditIssues } from '@comic/services/promptAssetService'
import { assetTagClass } from '@comic/utils/assetTypeTheme'
import { escapeHtml } from '@comic/utils/markdown'
import { splitAssetHighlight } from '@comic/utils/assetHighlight'
import { visualContentRanges } from '@comic/utils/visualPrompt'
import { annotatePromptRefs } from '@comic/utils/promptRefAnnotation'

const toast = useToast()

/** 单独生成时可追加在核心清单末尾的参考图配置。 */
export interface PanelRefConfig {
  useGeneratedImage: boolean
  customImages: string[]
  /** 是否拼接共用属性：false = 前后置文字都不拼、共用属性图也不进这次请求。 */
  attachShared?: boolean
  /** 是否使用资产参考图：false = 资产生成图不进这次请求（图号随之重编）。 */
  useAssetRefs?: boolean
}

/** 按类型分组的参考图来源 */
export interface TypedRefGroup {
  type: 'character' | 'scene' | 'prop' | 'style'
  images: string[]
  /** 每张图对应的全局图号（与生图实际发送顺序一致，来自参考图清单）。 */
  numbers?: number[]
}

const props = defineProps<{
  panel: LongProjectStoryboardPanel
  artwork?: LongProjectPanelArtwork
  promptBusy?: boolean
  /** 是否正在生图（禁用单独生成按钮）。 */
  generating?: boolean
  /** 是否正在重新扫描并写回本章资产绑定。 */
  repairingBindings?: boolean
  /** 兼容旧调用方的参考图分组；图号与排序以 refManifest 为准。 */
  refGroups: TypedRefGroup[]
  /** 当前分镜核心参考图清单；顺序即实际发送顺序。 */
  refManifest?: PanelRefManifest
  /** 当前已采纳成图（作为「结果图」参考选项）。 */
  generatedImage?: string | null
  /** 项目资产库：用于提示词内资产名识别、高亮与查看资产图。 */
  assets?: LongProjectAsset[]
  /** 绘图配置的共用属性：用于拼出「最终送生图」的完整提示词（前置 + 描述 + 后置）。 */
  sharedBlocks?: SharedPromptBlock[]
}>()

const emit = defineEmits<{
  (e: 'infer'): void
  (e: 'save', prompt: string | null, slots: GenPromptSlot[], activeId: string): void
  /**
   * 候选条的结构变化（切开关 / 增删条 / 上传图 / 仅切换选中）：**立刻落库，不走防抖** ——
   * 中栏「图N」角标与资产区都读这份数据，等 500ms 会让角标短暂对不上。
   */
  (e: 'update-slots', slots: GenPromptSlot[], activeId: string): void
  (e: 'single-generate', prompt: string, refConfig: PanelRefConfig): void
  (e: 'repair-bindings', prompt: string): void
  /** 悬停 tag 选视觉状态后，回传「每处选择 + 去重后的绑定」让父级写库。 */
  (e: 'update-mentions', mentions: LongProjectAssetMention[], bindings: LongProjectStoryboardAssetBinding[]): void
}>()

/**
 * 建一条提示词（开关默认全开，与旧行为一致；上传图不限张）。
 * 统一走 `createGenPromptSlot` —— 与资产侧同一个形状，读回比较才不会因为缺字段而反复重建。
 */
function makeSlot(text: string): GenPromptSlot {
  return createGenPromptSlot(uuidv4(), text)
}

/**
 * 候选提示词条 —— **只属于当前分镜**（存在本镜的画面工件上，切镜不会串条）。
 * 没建过条时按「一条默认槽」展示，正文取 `imagePrompt`；旧数据缺开关字段时按全开补全，
 * 不会因为新增字段而变成「什么都不发」。
 */
const slots = ref<GenPromptSlot[]>([])
const activeId = ref('')

/**
 * 库里这份候选条（已归一，并修复「`imagePrompt` ≡ 第 1 条正文」不变式）。
 *
 * 旧版写入过的脏数据可能是 `text: null`，或建条时把正文丢了 —— 那会让画面描述在界面上
 * 显示成空框，表现为「切条看不出区别」。这里按 `imagePrompt` 把第 1 条补回来。
 * 它同时是 `isDirty` 的比较基准：否则补回来的这份会被当成「用户改了描述」而误标 manual。
 */
function storedSlots(): GenPromptSlot[] | null {
  if (!props.artwork?.genPrompts?.length) return null
  const normalized = props.artwork.genPrompts.map(normalizeGenPromptSlot)
  const primary = normalized[0]
  const prompt = props.artwork.imagePrompt ?? ''
  if (primary && !primary.text.trim() && prompt.trim()) primary.text = prompt
  return normalized
}

/** 上一次自己写回库里的候选条签名（含分镜 id）：存储回环到达时跳过重建，别把正在编辑的地基换掉。 */
let persistedSlotsSignature = ''

function resetSlots() {
  const stored = storedSlots() ?? [makeSlot(props.artwork?.imagePrompt ?? '')]
  if (`${props.panel.id}::${JSON.stringify(stored)}` === persistedSlotsSignature) return
  persistedSlotsSignature = ''
  slots.value = stored
  const remembered = props.artwork?.activeGenPromptId
  activeId.value = remembered && stored.some((slot) => slot.id === remembered)
    ? remembered
    : stored[0].id
}

/** 当前编辑 / 发送的这一条。 */
const activeSlot = computed(() => slots.value.find((slot) => slot.id === activeId.value) ?? slots.value[0])

/** 当前条正文（底部字数、审计、最终拼接都读它）。 */
const promptText = computed(() => activeSlot.value?.text ?? '')

/** 本条上传的参考图（不限张）；资产图不在这里列，中栏已展示。 */
const activeUploads = computed(() => activeSlot.value?.uploadedRefs ?? [])

/** 本镜是否已有成图：决定生图按钮文案（开始生成 / 重新生成）。 */
const hasGenerated = computed(() => (props.artwork?.generatedImageIds?.length ?? 0) > 0)

/** 这一条实际会发出的参考图清单：按开关裁剪后重新编号。 */
const slotManifest = computed(() => slotRefManifest(props.refManifest, {
  attachShared: activeSlot.value?.attachShared,
  useAssetRefs: activeSlot.value?.useAssetRefs,
}))

resetSlots()

/** 当前草稿也参与审计；保存完成前即可提示歧义、悬空状态或漏绑。 */
const bindingAuditLabels = computed(() => {
  const issues = auditPanelAssetBindings(
    { ...props.panel, imagePrompt: promptText.value },
    buildAssetNameIndex(props.assets ?? []),
  )
  return formatPanelBindingAuditIssues(issues)
})

/** 最终提示词查看弹窗 */
const showPromptModal = ref(false)

const refConfig = reactive<PanelRefConfig>({
  useGeneratedImage: false,
  customImages: [],
})

// 切换分镜 / 外部替换候选条：整体重建，避免把上一镜的候选提示词带过来
watch(
  () => [props.panel.id, props.artwork?.genPrompts] as const,
  () => resetSlots(),
  { immediate: true },
)

// 外部写入描述（AI 推导 / 导入 / 批量推导）：`imagePrompt` 恒等于**第 1 条**的正文，
// 所以回填也只写第 1 条 —— 否则在别条上编辑时会被推导结果悄悄覆盖。
// 回填后把选中条切回第 1 条：推导写的是描述，不切回去的话用户在候选条 2 上「点了没反应」。
watch(
  () => props.artwork?.imagePrompt,
  (prompt) => {
    if (prompt === undefined) return
    const primary = slots.value[0]
    if (!primary || prompt === primary.text) return
    primary.text = prompt
    if (activeId.value !== primary.id) {
      activeId.value = primary.id
      persistSlots()
    }
  },
)

/**
 * 资产名高亮的镜像层：把描述里的**资产名与视觉状态名**包成 tag。
 *
 * 切分规则（含状态名识别、长名优先、歧义合并）在 `utils/assetHighlight` 里，
 * 这里只负责把切分结果渲染成 HTML。资产名用实线 tag、状态名用虚线 tag（同一资产类型同色）。
 *
 * 用「透明 textarea + 底层渲染层」实现（textarea 无法只给部分文字着色）。
 * 两层必须同字体、同行高、同 padding、同滚动条宽度，否则文字会错位。
 */
const highlightRef = ref<HTMLElement | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

const highlightedPrompt = computed(() => {
  const text = activeSlot.value?.text ?? ''
  if (!text) return ''
  // 只标「画面内容」（与绑定扫描同口径）：台词/旁白/景别里的名字不算出场，标了只会误导。
  const segments = splitAssetHighlight(text, props.assets ?? [], visualContentRanges(text))
  let offset = 0
  // 每个资产的第几次出现：同一资产名在正文里出现多次时，每一处可以选不同状态
  const counters = new Map<string, number>()
  return segments
    .map((segment) => {
      const start = offset
      offset += segment.text.length
      if (!segment.hits.length) return escapeHtml(segment.text)
      if (segment.hits.length > 1) {
        // 命中多个资产（例如两个角色同名片段）→ 标成「未匹配」色，提示用户写全名。
        // 也带 data-offset：这类 tag 不弹浮层，但点击仍要把光标还回输入框。
        const names = segment.hits.map((hit) => hit.assetName).join('、')
        return `<span class="${assetTagClass(null)}" data-offset="${start}" title="这个词对应多个资产：${escapeHtml(names)}">${escapeHtml(segment.text)}</span>`
      }
      const [hit] = segment.hits
      const occurrence = counters.get(hit.assetId) ?? 0
      counters.set(hit.assetId, occurrence + 1)
      const picked = mentionVariantName(hit.assetId, occurrence)
      const tip = picked ? `${hit.assetName} · ${picked}` : `${hit.assetName} · 未选状态`
      // data-offset 记录这段文字在正文里的起点：点击 tag 时靠它把光标还回 textarea 的正确位置
      // data-occurrence 记录这是该资产第几次出现：每处独立选状态
      return `<span class="${assetTagClass(hit.type)}" data-asset-id="${hit.assetId}" data-offset="${start}" data-occurrence="${occurrence}" title="${escapeHtml(tip)}">${escapeHtml(segment.text)}</span>`
    })
    .join('')
})

/** 输入框滚动时把镜像层挪到同一位置。 */
function syncHighlightScroll(event: Event) {
  const target = event.target as HTMLTextAreaElement
  const layer = highlightRef.value
  if (!layer) return
  layer.scrollTop = target.scrollTop
  layer.scrollLeft = target.scrollLeft
}

/**
 * 状态选择浮层 —— 悬停资产名时选「这一镜用哪个视觉状态」。
 *
 * 设计口径（2026-12-03 用户定）：
 * - **文本只写资产名**，状态不写进正文；状态由这里的手动选择决定，或由导入的 JSON 自动给；
 * - 手动选择后**以手动为准**（`matchSource: 'manual'`），扫描不会覆盖它；
 * - 一个资产可勾多个状态（换装过渡、变身前后）→ 每勾一个就是一条绑定、一张参考图；
 *   两个状态相同则只有一条（去重），所以「两处都写便装」= 一张图，符合预期。
 */
interface StatePopoverState {
  asset: LongProjectAsset
  /** 这是该资产在正文里的第几次出现：每处独立选状态 */
  occurrence: number
  top: number
  left: number
}
const statePopover = ref<StatePopoverState | null>(null)
let popoverHideTimer: ReturnType<typeof setTimeout> | null = null

function cancelHidePopover() {
  if (popoverHideTimer) {
    clearTimeout(popoverHideTimer)
    popoverHideTimer = null
  }
}

function scheduleHidePopover() {
  cancelHidePopover()
  popoverHideTimer = setTimeout(() => { statePopover.value = null }, 160)
}

/** 事件委托：镜像层里所有资产名 tag 都带 `data-asset-id`。 */
function onHighlightMouseOver(event: MouseEvent) {
  const element = (event.target as HTMLElement | null)?.closest?.('[data-asset-id]') as HTMLElement | null
  if (!element) return
  const assetId = element.dataset.assetId
  const asset = (props.assets ?? []).find((item) => item.id === assetId)
  if (!asset) return
  cancelHidePopover()
  const rect = element.getBoundingClientRect()
  const width = 240
  statePopover.value = {
    asset,
    occurrence: Number(element.dataset.occurrence ?? '0'),
    top: rect.bottom + 6,
    left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
  }
}

function onHighlightMouseLeave() {
  scheduleHidePopover()
}

/**
 * 点击 tag 时把光标**还给 textarea**。
 *
 * tag 为了能接住 hover 必须 `pointer-events: auto`，代价是它把点击从输入框手里抢走了：
 * 光标不动、文字删不掉，用户会觉得「这一块点不进去」。
 * 所以这里按 tag 的起始偏移 + 点击落在 tag 内的字符位置，手动定位光标并聚焦输入框——
 * 编辑行为与点在普通文字上完全一致。
 */
function onHighlightMouseDown(event: MouseEvent) {
  // 用 `[data-offset]` 而不是 `[data-asset-id]`：歧义 tag 不弹浮层，但同样要能点进去改字
  const element = (event.target as HTMLElement | null)?.closest?.('[data-offset]') as HTMLElement | null
  if (!element) return
  const textarea = textareaRef.value
  if (!textarea) return
  const start = Number(element.dataset.offset ?? '0')
  let caret = start
  // 尽量落到点击的那个字符上（span 内部是纯文本节点，caretRangeFromPoint 能给出偏移）
  const fromPoint = (document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }).caretRangeFromPoint
  const range = typeof fromPoint === 'function' ? fromPoint.call(document, event.clientX, event.clientY) : null
  if (range && element.contains(range.startContainer)) {
    caret = start + range.startOffset
  } else {
    // 兜底（点在了 tag 的字缝/边缘）：点右半边就落到词尾，点左半边留在词首
    const rect = element.getBoundingClientRect()
    const length = element.textContent?.length ?? 0
    caret = event.clientX > rect.left + rect.width / 2 ? start + length : start
  }
  event.preventDefault()
  textarea.focus()
  const caretAt = Math.min(caret, textarea.value.length)
  textarea.setSelectionRange(caretAt, caretAt)
}

/** 这一处（该资产的第 occurrence 次出现）选的状态名；没选过返回空串。 */
function mentionVariantName(assetId: string, occurrence: number): string {
  const mention = (props.panel.assetMentions ?? []).find(
    (item) => item.assetId === assetId && item.occurrence === occurrence,
  )
  if (!mention?.visualVersionId) return ''
  const asset = (props.assets ?? []).find((item) => item.id === assetId)
  return asset?.variants.find((variant) => variant.id === mention.visualVersionId)?.name ?? ''
}

/** 这一处是否选中了某个状态。 */
function isMentionVariant(assetId: string, occurrence: number, variantId: string): boolean {
  return (props.panel.assetMentions ?? []).some(
    (item) => item.assetId === assetId && item.occurrence === occurrence && item.visualVersionId === variantId,
  )
}

/**
 * 给某一处 tag 选视觉状态（**只改这一处**）。
 *
 * - 同一个资产的其它出现位置保持各自的选择；
 * - 绑定按「资产 + 状态」去重：这一处选的这个状态如果本镜已经绑了（别处选的），复用那一张图；
 *   没绑过就新增一条绑定（多一张参考图）；
 * - 再点已选中的状态 = 这一处取消选择。
 */
function selectVariantBinding(asset: LongProjectAsset, variant: LongProjectAsset['variants'][number]) {
  const occurrence = statePopover.value?.occurrence ?? 0
  const mentions = [...(props.panel.assetMentions ?? [])]
  const index = mentions.findIndex((item) => item.assetId === asset.id && item.occurrence === occurrence)
  const already = index >= 0 && mentions[index].visualVersionId === variant.id

  if (already) {
    mentions.splice(index, 1)
  } else if (index >= 0) {
    mentions[index] = { ...mentions[index], visualVersionId: variant.id }
  } else {
    mentions.push({ assetId: asset.id, occurrence, visualVersionId: variant.id })
  }

  // 该资产的绑定 = 它所有出现位置选过的状态去重（其它资产的绑定原样保留）
  const usedVariantIds = [...new Set(
    mentions
      .filter((item) => item.assetId === asset.id && item.visualVersionId)
      .map((item) => item.visualVersionId as string),
  )]
  const rebuilt = usedVariantIds
    .map((variantId) => asset.variants.find((item) => item.id === variantId))
    .filter((item): item is LongProjectAsset['variants'][number] => Boolean(item))
    .map((item) => ({
      assetId: asset.id,
      assetName: asset.name,
      visualVersionId: item.id,
      visualVersionName: item.name,
      matchSource: 'manual' as const,
      referenceImageIds: storyboardVariantImages(item),
    }))
  const others = (props.panel.assetBindings ?? []).filter((binding) => binding.assetId !== asset.id)
  emit('update-mentions', mentions, [...others, ...rebuilt])
}

/** 状态缩略图（没有可用图时返回 undefined，浮层显示「无图」占位）。 */
function variantThumb(variant: LongProjectAsset['variants'][number]): string | undefined {
  return storyboardVariantImages(variant)[0]
}

/** 有文本改动才保存：第 1 条正文决定 `imagePrompt`，别条只进自己的候选条。 */
const isDirty = computed(() => {
  const textChanged = (slots.value[0]?.text ?? '').trim() !== (props.artwork?.imagePrompt ?? '').trim()
  const baseline = storedSlots()
  const slotsChanged = baseline
    ? JSON.stringify(slots.value) !== JSON.stringify(baseline)
    : (props.artwork?.genPrompts?.length ?? 0) > 0
  return textChanged || slotsChanged
})

/**
 * 输入框防抖保存。
 * ⚠️ 监听源是**候选条的正文集合**，刻意不含 `activeId`：切换选中条只是「这次编辑 / 发送哪条」，
 * 不是「描述改了」—— 若换成监听「当前条正文」，切到一条空白候选就会在 500ms 后把 `imagePrompt` 清空。
 * 只有第 1 条（= 画面描述）的改动才写 `imagePrompt`，别条只落进自己的候选条。
 */
let saveTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => JSON.stringify(slots.value.map((slot) => slot.text ?? '')),
  () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (!isDirty.value) return
      const primary = slots.value[0]
      const primaryDirty = (primary?.text ?? '').trim() !== (props.artwork?.imagePrompt ?? '').trim()
      emit(
        'save',
        primaryDirty && primary ? primary.text.trim() : null,
        slots.value.map((slot) => ({ ...slot })),
        activeId.value,
      )
    }, 500)
  },
)

/** 结构变化立刻落库（开关 / 增删条 / 上传图 / 切换选中）；记下签名让存储回环不重建。 */
function persistSlots() {
  const payload = slots.value.map((slot) => ({ ...slot }))
  persistedSlotsSignature = `${props.panel.id}::${JSON.stringify(payload)}`
  emit('update-slots', payload, activeId.value)
}

/** 当前选中条的下标（「查看提示词」标题里标出是第几条，避免看错）。 */
const activeSlotIndex = computed(() => Math.max(0, slots.value.findIndex((slot) => slot.id === activeId.value)))

/** 切换选中条：输入框随即换成那条正文；只落选中项，不改 imagePrompt。 */
function selectSlot(id: string) {
  if (id === activeId.value) return
  activeId.value = id
  persistSlots()
}

/** 开关写回：自己接值再赋值，避免 v-model 与额外监听器的执行顺序问题；改完立刻落库。 */
function setAttachShared(value: boolean) {
  if (activeSlot.value) activeSlot.value.attachShared = value
  persistSlots()
}

function setUseAssetRefs(value: boolean) {
  if (activeSlot.value) activeSlot.value.useAssetRefs = value
  persistSlots()
}

/** 新增一条：**空白**起步 —— 复制当前正文会让切换看起来「没变化」，看不出到底选中了哪条。 */
function addSlot() {
  const slot = makeSlot('')
  slots.value.push(slot)
  activeId.value = slot.id
  persistSlots()
}

/** 删除当前条；至少保留一条。 */
function removeActiveSlot() {
  if (slots.value.length <= 1) return
  const index = slots.value.findIndex((slot) => slot.id === activeId.value)
  if (index < 0) return
  slots.value.splice(index, 1)
  activeId.value = slots.value[Math.min(index, slots.value.length - 1)].id
  persistSlots()
}

/** 推导结果一旦被人工编辑（含导入的人工内容），在操作区持续标识。 */
const isManuallyEdited = computed(() =>
  props.artwork?.promptSource === 'manual'
  || (activeSlotIndex.value === 0 && (slots.value[0]?.text ?? '').trim() !== (props.artwork?.imagePrompt ?? '').trim()),
)

/** 当前追加参考图：上一版结果图（可选）+ 本条上传图；图号接在这一条的清单之后。 */
const extraReferences = computed(() => {
  const entries: Array<{ image: string; label: string }> = []
  if (refConfig.useGeneratedImage && props.generatedImage) {
    entries.push({ image: props.generatedImage, label: '本镜上一版结果图，用于构图与连续性参考' })
  }
  activeUploads.value.forEach((image, index) => entries.push({ image, label: `自定义参考图 ${index + 1}` }))
  return entries
})

/**
 * 最终送生图的完整提示词：动态参考图定义不进入 LLM 模板，在复制/生图时实时拼接。
 * 清单与共用属性都按**当前这条**的开关裁剪 —— 预览与「单独生成」必须同源。
 * 描述里的资产名先标上「[图N]」（同一资产多状态时才能分清哪处用哪张图），再交给拼接。
 */
const finalPrompt = computed(() => composeFinalPrompt(
  annotatePromptRefs(
    promptText.value.trim(),
    props.assets ?? [],
    props.panel.assetMentions,
    slotManifest.value.entries,
  ),
  props.sharedBlocks ?? [],
  slotManifest.value,
  extraReferences.value,
  { attachShared: activeSlot.value?.attachShared },
))

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

/** 复制完整提示词到剪贴板（用于在外部 AI 里生成，再粘回导入）。 */
async function copyFinalPrompt() {
  const text = finalPrompt.value.trim()
  if (!text) {
    toast.warning('提示词为空，请先输入画面描述')
    return
  }
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copied.value = false }, 1600)
    toast.success('已复制完整提示词（含前置/后置共用属性）')
  } catch {
    toast.error('复制失败，请手动选择文本复制')
  }
}

/** 随这条发送的参考图总数 */
const selectedRefCount = computed(() => {
  let count = slotManifest.value.images.length
  if (refConfig.useGeneratedImage && props.generatedImage) count += 1
  count += activeUploads.value.length
  return count
})

/** 清掉旧版上传参考图（入口已下线，只是给存量数据一个出口）。 */
function clearLegacyUploads() {
  if (!activeSlot.value) return
  activeSlot.value.uploadedRefs = []
  persistSlots()
  toast.success('已清除本条的附加参考图')
}

/** 单独生成：把当前这条的正文与开关一起发出去（父组件按同一套开关裁剪清单）。 */
function handleSingleGenerate() {
  const value = promptText.value.trim()
  if (!value) return
  emit('single-generate', value, {
    ...refConfig,
    customImages: [...activeUploads.value],
    attachShared: activeSlot.value?.attachShared,
    useAssetRefs: activeSlot.value?.useAssetRefs,
  })
}
</script>

<style scoped>
/**
 * 高亮镜像层与输入框必须逐像素对齐：
 * - 两层都 `scrollbar-gutter: stable` + 同宽滚动条，正文可用宽度才一致，否则右边换行位置不同；
 * - 镜像层把滚动条画成透明（看不见、仍占位）；不要用 `scrollbar-width: none`，
 *   Chromium 里它会覆盖 `::-webkit-scrollbar` 的宽度，占位直接变 0。
 * - 🔴 镜像层必须在**上层**（`z-index: 2`）：两层 z-index 同 auto 时按 DOM 顺序叠放，
 *   textarea 在后就压在上面，鼠标永远命中 textarea，tag 的悬停浮层根本不会出现。
 *   镜像层整体 `pointer-events: none`，除 tag 以外照常穿透，输入不受影响。
 */
.prompt-input,
.prompt-highlight {
  scrollbar-gutter: stable;
  font-family: inherit;
  word-break: break-word;
}
.prompt-highlight {
  z-index: 2;
  overflow-y: scroll;
  color: var(--text-primary);
}
.prompt-highlight::-webkit-scrollbar {
  width: 4px;
}
.prompt-highlight::-webkit-scrollbar-track,
.prompt-highlight::-webkit-scrollbar-thumb {
  background: transparent;
}
/**
 * 光标颜色跟随主题正文色（浅色模式黑、暗黑模式白）。
 *
 * 不能用 `currentColor`：这个 textarea 的文字是 `text-transparent`（真正显示的是底下那层镜像），
 * currentColor 会把光标也变透明。所以直接取正文令牌。
 */
.prompt-input {
  position: relative;
  z-index: 1;
  caret-color: var(--text-primary);
}
/**
 * 🔴 tag 必须**对排版零影响**，否则镜像层与 textarea 逐字错位、光标落点全歪。
 *
 * 三个来源会改变字宽，一个都不能有：
 * - `padding` → 用等量负 `margin` 抵消（布局占位不变，但腾出了视觉留白）；
 * - `border` → 不用 border（会压到邻字），改用 `background-clip: content-box`：
 *   背景只画在**文字自身**的范围，padding 区留空 —— 于是 tag 左右自然出现间隙，
 *   而相邻文字的位置一点没动；
 * - `font-size` / `line-height` → 继承正文（全局 `.asset-tag` 是 10px/1rem，会把行盒撑变形）。
 * 一行里出现多个 tag 时，每处多出来的几像素会累加，越往后错得越狠 —— 这就是「光标落到文字上面」的原因。
 */
.prompt-highlight :deep(.asset-tag) {
  display: inline;
  font-size: inherit;
  line-height: inherit;
  padding: 0 0.18em;
  margin: 0 -0.18em;
  border: 0;
  border-radius: 0.2em;
  vertical-align: baseline;
  /* 背景内缩：只覆盖文字本身，两侧 padding 区留白 = 与相邻文字的间隙 */
  background-clip: content-box;
  /* 镜像层整体 pointer-events:none（要让下面的 textarea 可编辑），
     只有 tag 自己接收 hover —— 悬停它才能弹出状态选择浮层 */
  pointer-events: auto;
  cursor: pointer;
}
/* 颜色在组件内显式写一份：不依赖全局 @layer components 的顺序，避免被 Tailwind 层级吃掉 */
.prompt-highlight :deep(.asset-tag--character) {
  background-color: color-mix(in srgb, var(--asset-character) 16%, transparent);
  color: var(--asset-character);
}
.prompt-highlight :deep(.asset-tag--scene) {
  background-color: color-mix(in srgb, var(--asset-scene) 16%, transparent);
  color: var(--asset-scene);
}
.prompt-highlight :deep(.asset-tag--prop) {
  background-color: color-mix(in srgb, var(--asset-prop) 16%, transparent);
  color: var(--asset-prop);
}
.prompt-highlight :deep(.asset-tag--unmatched) {
  background-color: rgba(217, 119, 6, 0.14);
  color: #b45309;
}
html.dark .prompt-highlight :deep(.asset-tag--unmatched) {
  background-color: rgba(245, 158, 11, 0.18);
  color: #fde68a;
}

.collapse-enter-active,
.collapse-leave-active {
  transition: opacity 0.2s ease, max-height 0.2s ease, margin-top 0.2s ease;
  overflow: hidden;
}
.collapse-enter-from,
.collapse-leave-to {
  opacity: 0;
  max-height: 0;
  margin-top: 0;
}
.collapse-enter-to,
.collapse-leave-from {
  opacity: 1;
  max-height: 300px;
}
</style>
