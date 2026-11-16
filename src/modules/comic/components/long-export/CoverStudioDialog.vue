<template>
  <Teleport to="body">
    <Transition name="confirm">
      <div v-if="modelValue" class="fixed inset-0 z-[125] flex items-center justify-center bg-black/65 backdrop-blur-sm" @click.self="close">
        <div class="confirm-card flex h-[88vh] w-[1100px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface p-4 shadow-2xl shadow-black/40">
          <!-- 标题 + 步骤条 -->
          <div class="flex shrink-0 items-center gap-3">
            <h3 class="text-base font-semibold text-text-primary">制作封面</h3>
            <span class="rounded bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-400">导出第一张</span>
            <div class="flex-1" />
            <div class="flex items-center gap-1">
              <template v-for="(step, index) in steps" :key="step.id">
                <span v-if="index > 0" class="h-px w-4 bg-border-subtle" />
                <button
                  type="button"
                  class="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors disabled:cursor-default"
                  :class="stepIndex === index
                    ? 'bg-cyan-500/15 text-cyan-300'
                    : stepIndex > index ? 'text-text-secondary hover:bg-app-bg hover:text-text-primary' : 'text-text-muted'"
                  :disabled="stepIndex <= index"
                  :title="stepIndex > index ? '返回这一步' : ''"
                  @click="stepIndex = index"
                >
                  <span class="flex h-4 w-4 items-center justify-center rounded-full border text-[9px]" :class="stepIndex >= index ? 'border-cyan-400 text-cyan-300' : 'border-border-default'">{{ index + 1 }}</span>
                  {{ step.label }}
                </button>
              </template>
            </div>
            <button class="rounded-md p-1 text-text-muted transition-colors hover:text-text-primary" @click="close"><X :size="16" /></button>
          </div>

          <!-- 画布 -->
          <div v-if="stepIndex === 0" class="mt-4 flex min-h-0 flex-1 flex-col gap-4">
            <section class="rounded-lg border border-border-subtle bg-surface p-3">
              <p class="text-xs font-medium text-text-secondary">封面比例</p>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  v-for="option in COVER_RATIO_OPTIONS"
                  :key="option.value"
                  class="rounded-lg border px-3 py-1.5 text-[11px] transition-colors"
                  :class="ratio === option.value
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-text-primary'
                    : 'border-border-subtle text-text-secondary hover:border-border-default'"
                  @click="selectRatio(option.value)"
                >{{ option.label }}</button>
              </div>
              <div class="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-text-muted">
                <span>自定义</span>
                <input
                  v-model.number="customWidth"
                  type="number"
                  min="1"
                  max="999"
                  class="xp-input h-6 w-16 px-1 text-[11px]"
                  aria-label="比例宽"
                  @keydown.enter="applyCustomRatio"
                />
                <span>:</span>
                <input
                  v-model.number="customHeight"
                  type="number"
                  min="1"
                  max="999"
                  class="xp-input h-6 w-16 px-1 text-[11px]"
                  aria-label="比例高"
                  @keydown.enter="applyCustomRatio"
                />
                <button
                  class="rounded border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:border-cyan-500/50 hover:text-cyan-400"
                  @click="applyCustomRatio"
                >应用</button>
                <span class="ml-auto">输出 {{ sizeLabel }}（长边 1440px）</span>
              </div>
            </section>

            <section class="min-h-0 flex-1 overflow-y-auto rounded-lg border border-border-subtle p-3">
              <p class="text-xs font-medium text-text-secondary">画布布局</p>
              <p class="mt-0.5 text-[10px] text-text-muted">多张素材按布局填格，进入编辑器后还能逐格平移与换图</p>
              <div class="mt-3 grid grid-cols-3 gap-2">
                <button
                  v-for="template in COVER_TEMPLATES"
                  :key="template.id"
                  class="rounded-lg border-2 p-1.5 transition-colors"
                  :class="layoutMode === 'preset' && templateId === template.id ? 'border-cyan-500/70' : 'border-border-subtle hover:border-border-default'"
                  @click="selectTemplate(template.id)"
                >
                  <div class="flex h-24 w-full items-center justify-center overflow-hidden rounded bg-app-bg">
                    <div class="relative h-full" :style="{ aspectRatio: ratioAspect, maxWidth: '100%' }">
                      <div
                        v-for="(slot, index) in template.slots"
                        :key="index"
                        class="absolute border border-surface bg-cyan-500/25"
                        :style="{
                          left: `${slot.x * 100}%`,
                          top: `${slot.y * 100}%`,
                          width: `${slot.w * 100}%`,
                          height: `${slot.h * 100}%`,
                        }"
                      />
                    </div>
                  </div>
                  <span class="mt-1 block text-center text-[10px]" :class="layoutMode === 'preset' && templateId === template.id ? 'text-cyan-300' : 'text-text-muted'">{{ template.name }}</span>
                </button>

                <button
                  class="rounded-lg border-2 p-1.5 transition-colors"
                  :class="layoutMode === 'custom' ? 'border-cyan-500/70' : 'border-border-subtle hover:border-border-default'"
                  @click="openLayoutDesigner"
                >
                  <div class="flex h-24 w-full items-center justify-center overflow-hidden rounded bg-app-bg">
                    <div v-if="customSlots.length" class="relative h-full" :style="{ aspectRatio: ratioAspect, maxWidth: '100%' }">
                      <div
                        v-for="(slot, index) in customSlots"
                        :key="index"
                        class="absolute border border-surface bg-cyan-500/25"
                        :style="{
                          left: `${slot.x * 100}%`,
                          top: `${slot.y * 100}%`,
                          width: `${slot.w * 100}%`,
                          height: `${slot.h * 100}%`,
                        }"
                      />
                    </div>
                    <span v-else class="text-[10px] text-text-muted">＋ 自定义</span>
                  </div>
                  <span class="mt-1 block text-center text-[10px]" :class="layoutMode === 'custom' ? 'text-cyan-300' : 'text-text-muted'">自定义排版</span>
                </button>
              </div>
            </section>

            <div class="flex shrink-0 justify-end gap-2">
              <button class="rounded-lg border border-border-subtle px-3 py-1.5 text-[11px] text-text-secondary hover:text-text-primary" @click="close">取消</button>
              <button
                class="rounded-lg bg-cyan-500 px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                :disabled="layoutMode === 'custom' && !customSlots.length"
                @click="stepIndex = 1"
              >下一步：选素材</button>
            </div>
          </div>

          <!-- 素材 -->
          <div v-else-if="stepIndex === 1" class="mt-3 flex min-h-0 flex-1 flex-col">
            <CoverSourcePanel
              :assets="assets"
              :chapter-images="chapterImages"
              :image-models="imageModels"
              :ratio="ratio"
              :images="images"
              :base-image="baseImage"
              :default-model-id="defaultModelId"
              :uploaded-images="uploadedImages"
              :ai-images="aiImages"
              :ai-ratio="aiRatio"
              @update:images="images = $event"
              @update:base-image="baseImage = $event"
              @update:uploaded-images="handleUploadedImagesChange"
              @update:ai-images="handleAiImagesChange"
              @update:ai-ratio="handleAiRatioChange"
            />
            <div class="mt-2 flex shrink-0 justify-between gap-2">
              <button class="rounded-lg border border-border-subtle px-3 py-1.5 text-[11px] text-text-secondary hover:text-text-primary" @click="stepIndex = 0">上一步</button>
              <button class="rounded-lg bg-cyan-500 px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50" :disabled="!editorImages.length" @click="enterEditor">
                下一步：编辑封面
              </button>
            </div>
          </div>

          <!-- 编辑 -->
          <div v-else class="mt-3 flex min-h-0 flex-1 flex-col">
            <CoverCanvasEditor
              :key="editorKey"
              :ratio="ratio"
              :template="templateId"
              :slots="layoutMode === 'custom' ? customSlots : undefined"
              :images="editorImages"
              :initial-design="design"
              :initial-cover-image="coverImage"
              @save="handleSave"
              @cancel="close"
              @reorder-images="handleEditorReorder"
            />
          </div>
        </div>
      </div>
    </Transition>

    <!-- 排版格子设计器（弹窗：左拖拽、右预览） -->
    <CoverLayoutDesigner
      v-model="designerVisible"
      :aspect="ratioAspectValue"
      @confirm="handleLayoutConfirm"
    />
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 封面制作弹窗：比例/模板 → 素材（上传/资产库/本章图/AI）→ fabric 编辑。
 *
 * 只负责编排与状态；保存时把最终 PNG + 工程 JSON 交给父级（导出页），
 * 由父级写进 `settings.cover` 并立即落库。
 */
import { computed, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import CoverSourcePanel from '@comic/components/long-export/CoverSourcePanel.vue'
import CoverCanvasEditor from '@comic/components/long-export/CoverCanvasEditor.vue'
import CoverLayoutDesigner from '@comic/components/long-export/CoverLayoutDesigner.vue'
import {
  COVER_RATIO_OPTIONS,
  COVER_TEMPLATES,
  canonicalCoverRatio,
  resolveCoverSize,
  type CoverTemplateId,
  type CoverTemplateSlot,
} from '@comic/utils/coverLayoutTemplates'
import { useToast } from '@comic/composables/useToast'
import type { CoverSourceImage } from '@comic/services/coverStudio'
import type {
  LongExportCover,
  LongExportCoverRatio,
  LongProjectAsset,
  ModelConfig,
} from '@comic/types'

const props = defineProps<{
  modelValue: boolean
  /** 当前章节已有的封面（再次编辑时恢复工程） */
  initialCover?: LongExportCover
  /** 上次用的比例（新封面默认沿用） */
  defaultRatio?: LongExportCoverRatio
  assets: LongProjectAsset[]
  chapterImages: CoverSourceImage[]
  imageModels: ModelConfig[]
  defaultModelId?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', cover: LongExportCover): void
  /** 素材池（上传 / AI 候选 + 生成比例）变化：立即交给父级落库，中途关掉弹窗也不丢 */
  (e: 'materials', payload: { uploadedImages: string[]; aiImages: string[]; aiRatio?: string }): void
}>()

const steps = [
  { id: 'canvas', label: '画布' },
  { id: 'source', label: '素材' },
  { id: 'edit', label: '编辑' },
]

const toast = useToast()
const stepIndex = ref(0)
const ratio = ref<LongExportCoverRatio>(props.defaultRatio ?? '3:4')
/** 自定义比例输入（宽:高），常用比例点选时同步过来 */
const customWidth = ref(3)
const customHeight = ref(4)
const templateId = ref<CoverTemplateId>('single')
const images = ref<string[]>([])
const baseImage = ref('')
/** 按章持久化的素材池：本地上传 / AI 候选，重进还能继续挑 */
const uploadedImages = ref<string[]>([])
const aiImages = ref<string[]>([])
/** AI 候选生成时用的比例：重进时候选按它展示 */
const aiRatio = ref('')
const design = ref('')
const coverImage = ref('')
const editorKey = ref(0)
/** 布局模式：预设宫格 / 自己排的格子 */
const layoutMode = ref<'preset' | 'custom'>('preset')
const customSlots = ref<CoverTemplateSlot[]>([])
const designerVisible = ref(false)

const size = computed(() => resolveCoverSize(ratio.value))
const sizeLabel = computed(() => `${size.value.width} × ${size.value.height}px`)
const ratioAspect = computed(() => `${size.value.width} / ${size.value.height}`)
const ratioAspectValue = computed(() => size.value.width / size.value.height)
const editorImages = computed(() => (baseImage.value ? [baseImage.value, ...images.value] : images.value))

/**
 * 编辑器里拖动调整图片顺序：写回素材。
 * 若存在旧版「AI 底图」，重排后第一张继续当底图，其余回到素材列表。
 */
function handleEditorReorder(next: string[]) {
  if (!baseImage.value) {
    images.value = next
    return
  }
  baseImage.value = next[0] ?? ''
  images.value = next.filter((url) => url !== baseImage.value)
}

watch(() => props.modelValue, (visible) => {
  if (!visible) return
  stepIndex.value = props.initialCover?.coverImage ? 2 : 0
  ratio.value = props.initialCover?.ratio ?? props.defaultRatio ?? '3:4'
  syncCustomInputs(ratio.value)
  templateId.value = 'single'
  layoutMode.value = 'preset'
  customSlots.value = []
  images.value = []
  baseImage.value = ''
  uploadedImages.value = [...(props.initialCover?.uploadedImages ?? [])]
  aiImages.value = [...(props.initialCover?.aiImages ?? [])]
  aiRatio.value = props.initialCover?.aiRatio ?? ''
  design.value = props.initialCover?.design ?? ''
  coverImage.value = props.initialCover?.coverImage ?? ''
  editorKey.value += 1
})

/** 把 `宽:高` 回填到自定义输入框，方便在一个比例基础上微调 */
function syncCustomInputs(value: LongExportCoverRatio) {
  const [width, height] = value.split(':').map((part) => Number(part))
  if (width > 0 && height > 0) {
    customWidth.value = width
    customHeight.value = height
  }
}

/** 自定义比例：两个正整数化简后应用（1080×1440 → 3:4） */
function applyCustomRatio() {
  const next = canonicalCoverRatio(Number(customWidth.value), Number(customHeight.value))
  if (!next) {
    toast.warning('比例需要两个正整数，例如 2 : 3')
    return
  }
  syncCustomInputs(next)
  selectRatio(next)
}

/** 改比例会让旧工程/旧封面尺寸不对，直接作废。 */
function selectRatio(value: LongExportCoverRatio) {
  if (ratio.value === value) return
  ratio.value = value
  syncCustomInputs(value)
  design.value = ''
  coverImage.value = ''
}

/** 选预设宫格：切回预设模式（自定义排版留着，切回来还在） */
function selectTemplate(id: CoverTemplateId) {
  layoutMode.value = 'preset'
  templateId.value = id
}

/** 打开排版格子设计器（弹窗），确认后应用自定义排版 */
function openLayoutDesigner() {
  layoutMode.value = 'custom'
  designerVisible.value = true
}

function handleLayoutConfirm(slots: CoverTemplateSlot[]) {
  customSlots.value = slots
  design.value = ''
  coverImage.value = ''
}

function enterEditor() {
  if (!editorImages.value.length) return
  if (layoutMode.value === 'custom' && !customSlots.value.length) {
    toast.warning('先在网格里框出至少一块排版区域')
    return
  }
  editorKey.value += 1
  stepIndex.value = 2
}

function handleSave(payload: { coverImage: string; design: string }) {
  emit('save', {
    enabled: true,
    ratio: ratio.value,
    coverImage: payload.coverImage,
    design: payload.design,
    uploadedImages: uploadedImages.value.length ? uploadedImages.value : undefined,
    aiImages: aiImages.value.length ? aiImages.value : undefined,
    aiRatio: aiRatio.value || undefined,
    updatedAt: Date.now(),
  })
  emit('update:modelValue', false)
}

/** 上传素材变化：先更新本地池，再同步给父级落库（不然关掉弹窗就没了） */
function handleUploadedImagesChange(next: string[]) {
  uploadedImages.value = next
  emitMaterials()
}

/** AI 候选变化：同上，生成一张就落一张，下次进来还能接着挑 */
function handleAiImagesChange(next: string[]) {
  aiImages.value = next
  emitMaterials()
}

/** 生成比例变化：随素材池一起落库，重进候选不会被封面比例带偏 */
function handleAiRatioChange(next: string) {
  aiRatio.value = next
  emitMaterials()
}

function emitMaterials() {
  emit('materials', {
    uploadedImages: [...uploadedImages.value],
    aiImages: [...aiImages.value],
    aiRatio: aiRatio.value || undefined,
  })
}

function close() {
  emit('update:modelValue', false)
}
</script>
