<template>
  <div class="flex min-h-0 flex-1 gap-2">
    <!-- 画布区：canvas 元素必须始终挂载，否则 ref 为空、初始化的 tick 里永远拿不到节点 -->
    <div ref="boxRef" class="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#11161d] p-4 pl-12">
      <div class="relative">
        <EditToolbar
          v-if="canvasReady"
          class="absolute -left-10 top-1/2 z-10 -translate-y-1/2"
          :active="editPanel === 'sticker' ? 'sticker' : null"
          :can-undo="historyIndex > 0"
          :can-redo="historyIndex < history.length - 1"
          :has-selection="hasSelection"
          @pick="handleToolPick"
          @undo="undo"
          @redo="redo"
          @delete-selected="removeSelected"
        />
        <div
          class="relative overflow-hidden rounded bg-white shadow-2xl shadow-black/50"
          :style="{ width: `${displaySize.w}px`, height: `${displaySize.h}px` }"
        >
          <canvas ref="canvasElRef" />
          <!-- 吸附辅助线：拖动到画布中线/槽位中线时闪现，松手即消失（不进导出） -->
          <div class="pointer-events-none absolute inset-0">
            <div
              v-if="guideX !== null"
              class="absolute inset-y-0 w-px bg-cyan-400/90"
              :style="{ left: `${(guideX / canvasSize.width) * 100}%` }"
            />
            <div
              v-if="guideY !== null"
              class="absolute inset-x-0 h-px bg-cyan-400/90"
              :style="{ top: `${(guideY / canvasSize.height) * 100}%` }"
            />
          </div>
        </div>
      </div>
      <div v-if="!canvasReady" class="absolute inset-0 flex items-center justify-center text-xs text-white/50">
        正在准备画布…
      </div>
    </div>

    <!-- 右栏：选中元素参数 / 贴纸库 / 提示 -->
    <aside class="flex w-[318px] shrink-0 flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface">
      <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
        <!-- 素材顺序：拖动缩略图调整，拼贴按从左到右填格 -->
        <div v-if="orderedImages.length" class="mb-3 rounded-lg border border-border-subtle bg-app-bg p-2">
          <div class="mb-1.5 flex items-center justify-between">
            <span class="text-[11px] font-medium text-text-secondary">图片顺序</span>
            <span class="text-[9px] text-text-muted">拖动调整，按序填格</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <div
              v-for="(url, index) in orderedImages"
              :key="`order-${index}-${url.slice(-16)}`"
              class="relative h-12 w-12 cursor-grab overflow-hidden rounded border active:cursor-grabbing"
              :class="orderDragIndex === index ? 'border-cyan-400 opacity-40' : 'border-border-subtle'"
              draggable="true"
              :title="`第 ${index + 1} 张`"
              @dragstart="orderDragIndex = index"
              @dragend="orderDragIndex = null"
              @dragover.prevent
              @drop.prevent="dropImageOrder(index)"
            >
              <img :src="url" alt="" class="pointer-events-none h-full w-full object-cover" />
              <span class="absolute left-0 top-0 bg-black/55 px-1 text-[8px] text-white">{{ index + 1 }}</span>
            </div>
          </div>
        </div>

        <ExportTextStyleControls v-if="selectedKind === 'text'" :layer="textStyle" simple-bg />

        <div v-else-if="selectedKind === 'slot'" class="space-y-2.5">
          <p class="text-[11px] text-text-secondary">已选中拼贴格（第 {{ (selectedSlot ?? 0) + 1 }} 格）</p>

          <div class="flex items-center gap-2">
            <span class="w-8 shrink-0 text-[10px] text-text-muted">缩放</span>
            <input type="range" min="30" max="100" step="1" class="min-w-0 flex-1 accent-cyan-500" :value="slotZoom" @input="handleSlotZoom" />
            <b class="w-11 shrink-0 text-right text-[10px] font-normal tabular-nums text-text-primary">{{ slotZoom }}%</b>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-8 shrink-0 text-[10px] text-text-muted">水平</span>
            <input type="range" min="-0.4" max="0.4" step="0.005" class="min-w-0 flex-1 accent-cyan-500" :value="slotOffsetX" @input="handleSlotOffsetX" />
            <b class="w-11 shrink-0 text-right text-[10px] font-normal tabular-nums text-text-primary">{{ offsetShort(slotOffsetX, '左', '右') }}</b>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-8 shrink-0 text-[10px] text-text-muted">垂直</span>
            <input type="range" min="-0.4" max="0.4" step="0.005" class="min-w-0 flex-1 accent-cyan-500" :value="slotOffsetY" @input="handleSlotOffsetY" />
            <b class="w-11 shrink-0 text-right text-[10px] font-normal tabular-nums text-text-primary">{{ offsetShort(slotOffsetY, '上', '下') }}</b>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-8 shrink-0 text-[10px] text-text-muted">旋转</span>
            <input type="range" min="-180" max="180" step="1" class="min-w-0 flex-1 accent-cyan-500" :value="slotRotation" @input="handleSlotRotation" />
            <b class="w-11 shrink-0 text-right text-[10px] font-normal tabular-nums text-text-primary">{{ slotRotation }}°</b>
          </div>

          <div class="flex items-center justify-between">
            <ToggleSwitch :model-value="slotBorder" label="边框" @update:model-value="setSlotBorder" />
            <div v-if="slotBorder" class="flex items-center gap-1">
              <input type="color" :value="slotBorderColor" class="h-5 w-6 cursor-pointer rounded border border-border-subtle bg-transparent p-0" title="边框色" @input="setSlotBorderColor" />
              <input
                :value="slotBorderColor"
                maxlength="7"
                class="xp-input h-5 w-16 px-1 text-[10px]"
                @change="setSlotBorderColor"
              />
            </div>
          </div>
          <div v-if="slotBorder" class="flex items-center gap-2">
            <span class="w-8 shrink-0 text-[10px] text-text-muted">宽度</span>
            <input type="range" min="0.2" max="6" step="0.1" class="min-w-0 flex-1 accent-cyan-500" :value="slotBorderWidth" @input="handleSlotBorderWidth" />
            <b class="w-11 shrink-0 text-right text-[10px] font-normal tabular-nums text-text-primary">{{ slotBorderWidth.toFixed(1) }}%</b>
          </div>
          <div v-if="slotBorder" class="flex items-center gap-2">
            <span class="w-8 shrink-0 text-[10px] text-text-muted">圆角</span>
            <input type="range" min="0" max="10" step="0.1" class="min-w-0 flex-1 accent-cyan-500" :value="slotRadius" @input="handleSlotRadius" />
            <b class="w-11 shrink-0 text-right text-[10px] font-normal tabular-nums text-text-primary">{{ slotRadius.toFixed(1) }}%</b>
          </div>

          <div class="flex items-center justify-between">
            <ToggleSwitch :model-value="slotShadow" label="投影" @update:model-value="setSlotShadow" />
            <span class="text-[10px] text-text-muted">像贴上去的卡片</span>
          </div>
          <div v-if="slotShadow" class="flex items-center gap-2">
            <span class="w-8 shrink-0 text-[10px] text-text-muted">浓度</span>
            <input type="range" min="0" max="100" step="2" class="min-w-0 flex-1 accent-cyan-500" :value="slotShadowOpacity" @input="handleSlotShadowOpacity" />
            <b class="w-11 shrink-0 text-right text-[10px] font-normal tabular-nums text-text-primary">{{ slotShadowOpacity }}%</b>
          </div>

          <p class="text-[10px] leading-4 text-text-muted">
            画布上：拖动移动（靠近中线自动吸附）· 拖四角缩放 · 拖顶部圆点旋转 · 方向键微调。
          </p>
          <div class="flex gap-2">
            <button class="flex-1 rounded-md border border-border-subtle px-2 py-1.5 text-[11px] text-text-secondary hover:text-text-primary" @click="resetSlotTransform">重置</button>
            <button class="flex-1 rounded-md border border-border-subtle px-2 py-1.5 text-[11px] text-text-secondary hover:border-cyan-500/50 hover:text-cyan-400" @click="replaceFileInput?.click()">换这张图</button>
          </div>
        </div>

        <div v-else-if="editPanel === 'sticker'" class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium text-text-secondary">内置贴纸</span>
            <button class="text-[10px] text-text-muted hover:text-text-primary" @click="editPanel = null">收起</button>
          </div>
          <div class="grid grid-cols-6 gap-1">
            <button
              v-for="symbol in builtinStickers"
              :key="symbol"
              class="aspect-square rounded border border-border-subtle text-lg leading-none transition-colors hover:border-cyan-500/50"
              @click="addSymbolSticker(symbol)"
            >{{ symbol }}</button>
          </div>
          <div class="flex items-center justify-between pt-1">
            <span class="text-[10px] text-text-muted">我的贴纸 {{ stickerLibrary.length }}/{{ stickerLimit }}</span>
            <button class="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary hover:border-cyan-500/50" @click="stickerFileInput?.click()">上传</button>
          </div>
          <div v-if="stickerLibrary.length" class="grid grid-cols-6 gap-1">
            <button
              v-for="item in stickerLibrary"
              :key="item.id"
              class="aspect-square overflow-hidden rounded border border-border-subtle bg-app-bg"
              :title="item.name"
              @click="addStickerImage(item.dataUrl)"
            >
              <img :src="item.dataUrl" alt="" class="h-full w-full object-contain" />
            </button>
          </div>
        </div>

        <p v-else class="text-[11px] leading-5 text-text-muted">
          左侧工具可加文字与贴纸；拼贴格选中后可换图。<br />
          文字参数与导出水印面板一致。<br />
          封面导出时不套用本章水印与页码。
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2 border-t border-border-subtle p-2.5">
        <button class="flex-1 rounded-lg border border-border-subtle px-2 py-1.5 text-[11px] text-text-secondary hover:text-text-primary" @click="emit('cancel')">取消</button>
        <button
          class="flex flex-1 items-center justify-center gap-1 rounded-lg bg-cyan-500 px-2 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          :disabled="saving || !canvasReady"
          @click="saveCover"
        >
          <LoaderCircle v-if="saving" :size="12" class="animate-spin" />
          <Save v-else :size="12" />
          保存封面
        </button>
      </div>
    </aside>

    <input ref="replaceFileInput" type="file" accept="image/*" class="hidden" @change="handleReplaceSlot" />
    <input ref="stickerFileInput" type="file" accept="image/*" class="hidden" @change="handleStickerUpload" />
  </div>
</template>

<script setup lang="ts">
/**
 * 封面 fabric 编辑器。
 *
 * 与 `PanelImageAdjustModal` 的自由编辑同源：
 * - 画布 backstore = 封面输出像素（长边 1440），CSS 只负责等比缩放；
 * - 拼贴格是**背景层**，不进撤销快照（每格 src 是几 MB 的 dataURL，25 步撤回会顶爆内存）；
 * - 文字参数直接复用 `ExportTextStyleControls` + `freeTextStyle`；
 * - 保存同时产出 PNG 与工程 JSON，工程用于下次继续编辑。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { LoaderCircle, Save } from 'lucide-vue-next'
import type { Canvas as FabricCanvas, FabricImage as FabricImageType, FabricObject as FabricObjectType } from 'fabric'
import EditToolbar, { type EditToolId } from '@comic/components/panel-gen/EditToolbar.vue'
import ExportTextStyleControls from '@comic/components/long-export/ExportTextStyleControls.vue'
import ToggleSwitch from '@comic/components/common/ToggleSwitch.vue'
import { applyCanvasSelectionStyle } from '@comic/utils/canvasSelectionStyle'
import {
  applyLayerToTextObject,
  bakeTextScale,
  styleFromTextObject,
  type ShadowCtor,
  type TextObjectLike,
} from '@comic/utils/freeTextStyle'
import { defaultTextLayer } from '@comic/utils/longExport'
import {
  STICKER_LIBRARY_KEY,
  STICKER_LIBRARY_LIMIT,
  addStickerToLibrary,
  nextStickerId,
  parseStickerLibrary,
  validateStickerDataUrl,
  type SavedSticker,
} from '@comic/utils/panelEditStickers'
import { useToast } from '@comic/composables/useToast'
import { fitDisplaySize } from '@comic/utils/panelImageAdjust'
import {
  computeCoverSlots,
  coverCrop,
  fitImagesToSlots,
  resolveCoverSize,
  type CoverSlotRect,
  type CoverTemplateId,
  type CoverTemplateSlot,
} from '@comic/utils/coverLayoutTemplates'
import { fileToDataUrl, toInlineImageUrl } from '@comic/services/coverStudio'
import type { LongExportCoverRatio, LongExportTextLayer } from '@comic/types'

const props = defineProps<{
  ratio: LongExportCoverRatio
  template: CoverTemplateId
  /** 自定义布局槽位（优先于 template） */
  slots?: CoverTemplateSlot[]
  /** 拼贴素材（任意来源，进入画布前统一转 dataURL） */
  images: string[]
  /** 上次保存的 fabric 工程 */
  initialDesign?: string
  /** 没有工程时的兜底底图（已保存的封面 PNG） */
  initialCoverImage?: string
}>()

const emit = defineEmits<{
  (e: 'save', payload: { coverImage: string; design: string }): void
  (e: 'cancel'): void
  (e: 'reorder-images', value: string[]): void
}>()

const toast = useToast()
const canvasElRef = ref<HTMLCanvasElement | null>(null)
const boxRef = ref<HTMLElement | null>(null)
const replaceFileInput = ref<HTMLInputElement | null>(null)
const stickerFileInput = ref<HTMLInputElement | null>(null)

const canvasReady = ref(false)
const saving = ref(false)
const hasSelection = ref(false)
const selectedKind = ref<'text' | 'slot' | 'other' | null>(null)
const selectedSlot = ref<number | null>(null)
/** 吸附辅助线（画布坐标；null = 当前轴没吸附到东西） */
const guideX = ref<number | null>(null)
const guideY = ref<number | null>(null)
/** 素材顺序（右侧可拖动调整，按序填拼贴格） */
const orderedImages = ref<string[]>([...props.images])
const orderDragIndex = ref<number | null>(null)

watch(() => props.images, (list) => {
  orderedImages.value = [...list]
})

/** 拖到某个位置：交换顺序并立即重铺拼贴格（文字、贴纸保留） */
async function dropImageOrder(target: number) {
  const from = orderDragIndex.value
  orderDragIndex.value = null
  if (from === null || from === target) return
  const next = [...orderedImages.value]
  const [moved] = next.splice(from, 1)
  next.splice(target, 0, moved)
  await applyImageOrder(next)
}

async function applyImageOrder(next: string[]) {
  orderedImages.value = next
  emit('reorder-images', next)
  if (!canvas) return
  const token = initToken
  slotObjects.forEach((object) => canvas?.remove(object))
  slotObjects = []
  selectedSlot.value = null
  selectedKind.value = null
  hasSelection.value = false
  canvas.discardActiveObject()
  await buildSlotLayers(token, next)
  slotObjects.slice().reverse().forEach((object) => canvas?.sendObjectToBack(object))
  canvas.requestRenderAll()
  pushHistory()
}
/** 拼贴格参数（口径与导出预览的「图片」页一致） */
const slotZoom = ref(100)
const slotOffsetX = ref(0)
const slotOffsetY = ref(0)
const slotRotation = ref(0)
const slotRadius = ref(0)
const slotBorder = ref(false)
const slotBorderColor = ref('#ffffff')
const slotBorderWidth = ref(0.6)
const slotShadow = ref(false)
const slotShadowOpacity = ref(26)
const editPanel = ref<EditToolId | null>(null)
const builtinStickers = ['💥', '✨', '❗', '❤️', '🔥', '💧', '😱', '🎵']
const stickerLimit = STICKER_LIBRARY_LIMIT
const stickerLibrary = ref<SavedSticker[]>([])

const size = resolveCoverSize(props.ratio)
const canvasSize = { width: size.width, height: size.height }
const boxSize = reactive({ w: 0, h: 0 })
/**
 * CSS 显示尺寸：始终按「画布区的内容宽高」等比缩放。
 * 还没量到容器时先给一个安全默认值 —— 否则 canvas 会按 backstore（1440）原尺寸渲染，
 * 16:9 这种宽画布会直接把弹窗撑爆。
 */
const displaySize = computed(() => {
  const box = boxSize.w > 0 && boxSize.h > 0 ? boxSize : { w: 560, h: 560 }
  return fitDisplaySize({ w: box.w, h: box.h }, { w: canvasSize.width, h: canvasSize.height })
})
const textStyle = reactive<LongExportTextLayer>(defaultTextLayer({ text: '双击编辑文字' }))

let canvas: FabricCanvas | null = null
let fabricModule: typeof import('fabric') | null = null
let textStyleObject: FabricObjectType | null = null
let boxObserver: ResizeObserver | null = null
let initToken = 0
let suppressHistory = false
let suppressTextApply = false
let historyTimer: ReturnType<typeof setTimeout> | null = null
let history: string[] = []
const historyIndex = ref(-1)
/** 拼贴格图层：始终留在最底层，不进撤销快照 */
let slotObjects: FabricImageType[] = []

async function loadFabric(): Promise<typeof import('fabric')> {
  if (!fabricModule) fabricModule = await import('fabric')
  return fabricModule
}

function isTextObject(object: FabricObjectType | undefined): boolean {
  return typeof (object as unknown as { text?: unknown })?.text === 'string'
}

// ========== 初始化 ==========
async function initCanvas() {
  const el = canvasElRef.value
  if (!el) return
  const token = ++initToken
  try {
    const { Canvas } = await loadFabric()
    if (!canvas) {
      canvas = new Canvas(el, {
        preserveObjectStacking: true,
        selection: true,
        backgroundColor: '#ffffff',
        enableRetinaScaling: false,
      })
      bindCanvasEvents()
    }
    canvas.setDimensions({ width: canvasSize.width, height: canvasSize.height })
    bindBoxObserver()
    fitCanvas()

    if (props.initialDesign) {
      suppressHistory = true
      try {
        await canvas.loadFromJSON(props.initialDesign)
      } finally {
        suppressHistory = false
      }
      if (token !== initToken) return
      // loadFromJSON 会清掉画布底色：白底要补回来，否则空槽位导出成透明 PNG
      canvas.backgroundColor = '#ffffff'
      canvas.forEachObject((object) => {
        applyCanvasSelectionStyle(object)
      })
      slotObjects = canvas.getObjects().filter(
        (object) => typeof (object as unknown as { coverSlotIndex?: number }).coverSlotIndex === 'number',
      ) as FabricImageType[]
      slotBorders.clear()
      canvas.getObjects().forEach((object) => {
        const borderIndex = (object as unknown as { coverBorderIndex?: number }).coverBorderIndex
        if (typeof borderIndex === 'number') slotBorders.set(borderIndex, object as unknown as SlotBorderRect)
      })
      canvas.requestRenderAll()
    } else {
      // 素材读取失败不应该把整个编辑器卡在「正在准备画布」：先亮画布，再用提示说明
      await buildSlotLayers(token).catch((error) => {
        toast.error(error instanceof Error ? error.message : '封面素材加载失败，可先编辑文字/贴纸')
      })
      if (token !== initToken) return
    }

    canvas.discardActiveObject()
    syncSelection()
    canvasReady.value = true
    history = []
    historyIndex.value = -1
    pushHistory(true)
  } catch (error) {
    canvasReady.value = false
    toast.error(error instanceof Error ? error.message : '封面画布加载失败')
  }
}

/** 当前布局槽位：自定义布局优先，否则用预设模板。 */
function currentSlots(): CoverSlotRect[] {
  return props.slots?.length ? computeCoverSlots(props.slots, size) : computeCoverSlots(props.template, size)
}

/** 没有工程时：按模板槽位铺图。`sourceImages` 缺省用 props，重排时传新顺序。 */
async function buildSlotLayers(token: number, sourceImages: string[] = props.images) {
  if (!canvas) return
  const { FabricImage } = await loadFabric()
  const slots = currentSlots()
  const sources = fitImagesToSlots(slots.length, sourceImages)

  if (!sources.length && props.initialCoverImage) {
    const inline = await toInlineImageUrl(props.initialCoverImage)
    const image = await FabricImage.fromURL(inline)
    if (token !== initToken) return
    const crop = coverCrop(image.width ?? 1, image.height ?? 1, {
      x: 0,
      y: 0,
      width: canvasSize.width,
      height: canvasSize.height,
    })
    image.set({
      left: crop.offsetX,
      top: crop.offsetY,
      originX: 'left',
      originY: 'top',
      scaleX: crop.scale,
      scaleY: crop.scale,
      selectable: false,
      evented: false,
    })
    slotObjects = [image]
    canvas.add(image)
    canvas.requestRenderAll()
    return
  }

  const inline = await Promise.all(sources.map((url) => toInlineImageUrl(url)))
  const loaded = await Promise.all(inline.map((url) => FabricImage.fromURL(url)))
  if (token !== initToken) return
  const nextObjects: FabricImageType[] = []
  loaded.forEach((image, index) => {
    const slot = slots[index]
    placeSlotImage(image, slot, index)
    nextObjects.push(image)
  })
  slotObjects = nextObjects
  if (nextObjects.length) canvas.add(...nextObjects)
  canvas.requestRenderAll()
}

/** 按 cover 规则把一张图放进槽位，并挂固定矩形的 clipPath。 */
function placeSlotImage(image: FabricImageType, slot: CoverSlotRect, slotIndex: number) {
  if (!canvas) return
  const fabric = fabricModule
  if (!fabric) return
  const crop = coverCrop(image.width ?? 1, image.height ?? 1, slot)
  const clip = new fabric.Rect({
    left: slot.x,
    top: slot.y,
    width: slot.width,
    height: slot.height,
    originX: 'left',
    originY: 'top',
    absolutePositioned: true,
    rx: 0,
    ry: 0,
  })
  image.set({
    left: slot.x + slot.width / 2,
    top: slot.y + slot.height / 2,
    originX: 'center',
    originY: 'center',
    scaleX: crop.scale,
    scaleY: crop.scale,
    angle: 0,
    clipPath: clip,
    lockScalingFlip: true,
  })
  // 只留四角缩放：边中点会把图拉扁，和导出预览的手感不一致
  image.setControlsVisibility({ ml: false, mr: false, mt: false, mb: false })
  ;(image as unknown as { coverSlotIndex: number }).coverSlotIndex = slotIndex
  image.setCoords()
}

/** CSS 缩放：只改样式，不动 backstore（导出必须按 1440 输出）。 */
function fitCanvas() {
  if (!canvas) return
  const { w, h } = displaySize.value
  if (!w || !h) return
  canvas.setDimensions({ width: `${w}px`, height: `${h}px` }, { cssOnly: true })
  canvas.calcOffset()
  canvas.requestRenderAll()
}

/** 量画布区的内容宽高（clientWidth 含 padding，必须扣掉，否则 16:9 会顶出右栏） */
function measureBox(el: HTMLElement) {
  const styles = getComputedStyle(el)
  const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0)
  const padY = (parseFloat(styles.paddingTop) || 0) + (parseFloat(styles.paddingBottom) || 0)
  boxSize.w = Math.max(0, el.clientWidth - padX)
  boxSize.h = Math.max(0, el.clientHeight - padY)
}

function bindBoxObserver() {
  const el = boxRef.value
  if (!el) return
  measureBox(el)
  if (!boxObserver) {
    boxObserver = new ResizeObserver(() => {
      const box = boxRef.value
      if (!box) return
      measureBox(box)
      fitCanvas()
    })
  }
  boxObserver.disconnect()
  boxObserver.observe(el)
}

// ========== 交互 ==========
function bindCanvasEvents() {
  if (!canvas) return
  canvas.on('selection:created', () => syncSelection())
  canvas.on('selection:updated', () => syncSelection())
  canvas.on('selection:cleared', () => {
    hasSelection.value = false
    selectedKind.value = null
    selectedSlot.value = null
    textStyleObject = null
    clearGuides()
  })
  canvas.on('object:added', (event) => {
    const object = event.target
    if (object) applyCanvasSelectionStyle(object)
  })
  canvas.on('object:moving', (event) => {
    if (event.target) snapWhileMoving(event.target)
  })
  canvas.on('object:scaling', (event) => {
    const target = event.target as SlotImage
    if (typeof target.coverSlotIndex !== 'number') return
    updateSlotBorder(target)
    syncSlotMetrics(target)
  })
  canvas.on('object:rotating', (event) => {
    const target = event.target as SlotImage
    if (typeof target.coverSlotIndex !== 'number') return
    // 15° 吸附，和导出预览的手感一致
    const angle = target.angle ?? 0
    const snapped = Math.round(angle / 15) * 15
    if (Math.abs(angle - snapped) <= 3) target.set({ angle: snapped })
    updateSlotBorder(target)
    syncSlotMetrics(target)
  })
  canvas.on('mouse:down', () => clearGuides())
  canvas.on('mouse:up', () => clearGuides())
  canvas.on('object:modified', () => {
    const target = canvas?.getActiveObject()
    if (target && typeof (target as SlotImage).coverSlotIndex === 'number') {
      // 拖角/旋转后把参数夹回合法范围（缩放 30~100、旋转 ±180）
      const slotImage = target as SlotImage
      syncSlotMetrics(slotImage)
      slotZoom.value = clampNumber(slotZoom.value, 30, 100)
      applySlotTransform()
      syncSlotMetrics(slotImage)
    } else if (target && isTextObject(target)) {
      bakeTextScale(target as unknown as TextObjectLike)
      suppressTextApply = true
      textStyle.mode = 'free'
      suppressTextApply = false
      canvas?.requestRenderAll()
      syncSelection()
    }
    markDirty()
  })
  canvas.on('text:editing:exited', () => {
    syncSelection()
    markDirty()
  })
  canvas.on('mouse:dblclick', (event) => {
    const target = event.target as (FabricObjectType & { coverSlotIndex?: number }) | undefined
    if (target && typeof target.coverSlotIndex === 'number') {
      selectedSlot.value = target.coverSlotIndex
      replaceFileInput.value?.click()
    }
  })
}

function syncSelection() {
  const object = canvas?.getActiveObject() as (FabricObjectType & {
    text?: string
    coverSlotIndex?: number
  }) | undefined
  if (!object) {
    hasSelection.value = false
    selectedKind.value = null
    selectedSlot.value = null
    textStyleObject = null
    return
  }
  hasSelection.value = true
  if (isTextObject(object)) {
    selectedKind.value = 'text'
    selectedSlot.value = null
    textStyleObject = object
    Object.assign(textStyle, styleFromTextObject(object as unknown as TextObjectLike, canvasSize.width, defaultTextLayer()))
    return
  }
  textStyleObject = null
  if (typeof object.coverSlotIndex === 'number') {
    selectedKind.value = 'slot'
    selectedSlot.value = object.coverSlotIndex
    syncSlotMetrics(object as SlotImage)
  } else {
    selectedKind.value = 'other'
    selectedSlot.value = null
  }
}

// ========== 拼贴格：参数 + 吸附 ==========
type SlotImage = FabricImageType & { coverSlotIndex?: number }
type SlotBorderRect = FabricObjectType & { coverBorderIndex: number }

/** 每个槽位的边框图层：跟着图片位移/缩放/旋转，永远压在图片上面、文字下面 */
const slotBorders = new Map<number, SlotBorderRect>()

function clearGuides() {
  guideX.value = null
  guideY.value = null
}

function activeSlotImage(): SlotImage | null {
  const object = canvas?.getActiveObject() as SlotImage | undefined
  return object && typeof object.coverSlotIndex === 'number' ? object : null
}

function slotOfImage(image: SlotImage): CoverSlotRect | null {
  const index = image.coverSlotIndex
  if (typeof index !== 'number') return null
  return currentSlots()[index] ?? null
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** 与导出预览一致的位移文案：右4% / 上2% / 居中 */
function offsetShort(value: number, negative: string, positive: string): string {
  const percent = Math.round(value * 100)
  if (!percent) return '居中'
  return percent > 0 ? `${positive}${percent}%` : `${negative}${-percent}%`
}

function shadowOpacityFromColor(color: string | undefined): number | null {
  if (!color) return null
  const match = color.match(/rgba?\(([^)]+)\)/i)
  if (!match) return null
  const parts = match[1].split(',').map((part) => part.trim())
  const alpha = parts.length >= 4 ? Number(parts[3]) : 1
  return Number.isFinite(alpha) ? alpha : null
}

/** 槽位里的图按「中心点」定位：left/top 是图片中心，旋转也绕中心转。 */
function syncSlotMetrics(image: SlotImage) {
  const slot = slotOfImage(image)
  if (!slot) return
  const width = image.width || 1
  const height = image.height || 1
  const base = Math.max(slot.width / width, slot.height / height)
  const scale = image.scaleX || base
  const center = image.getCenterPoint()
  slotZoom.value = Math.round((scale / base) * 100)
  slotOffsetX.value = Number(((center.x - (slot.x + slot.width / 2)) / slot.width).toFixed(3))
  slotOffsetY.value = Number(((center.y - (slot.y + slot.height / 2)) / slot.height).toFixed(3))
  slotRotation.value = Math.round(image.angle ?? 0)

  const clip = image.clipPath as unknown as { rx?: number } | undefined
  const minSlot = Math.min(slot.width, slot.height)
  slotRadius.value = Number((((clip?.rx ?? 0) / minSlot) * 100).toFixed(1))

  const index = image.coverSlotIndex
  const border = typeof index === 'number' ? slotBorders.get(index) : undefined
  slotBorder.value = Boolean(border?.visible && (border.strokeWidth ?? 0) > 0)
  if (border && slotBorder.value) {
    slotBorderColor.value = typeof border.stroke === 'string' ? border.stroke : slotBorderColor.value
    slotBorderWidth.value = Number((((border.strokeWidth ?? 0) / minSlot) * 100).toFixed(1))
  }

  const shadow = image.shadow as { color?: string } | null | undefined
  slotShadow.value = Boolean(shadow)
  const opacity = shadowOpacityFromColor(shadow?.color)
  if (opacity !== null) slotShadowOpacity.value = Math.round(opacity * 100)
}

/** 图片中心夹进槽位：比槽位大时保持盖满，比槽位小时不越出边缘。 */
function clampIntoSlot(
  slot: CoverSlotRect,
  drawW: number,
  drawH: number,
  centerX: number,
  centerY: number,
): { x: number; y: number } {
  const axis = (start: number, size: number, draw: number) => (
    draw >= size ? [start + size - draw / 2, start + draw / 2] : [start + draw / 2, start + size - draw / 2]
  )
  const [minX, maxX] = axis(slot.x, slot.width, drawW)
  const [minY, maxY] = axis(slot.y, slot.height, drawH)
  return {
    x: clampNumber(centerX, minX, maxX),
    y: clampNumber(centerY, minY, maxY),
  }
}

/** 按右栏参数摆图（缩放 30~100%，100% = 铺满槽位）。 */
function applySlotTransform() {
  const image = activeSlotImage()
  if (!image) return
  const slot = slotOfImage(image)
  if (!slot) return
  const width = image.width || 1
  const height = image.height || 1
  const base = Math.max(slot.width / width, slot.height / height)
  const scale = (base * clampNumber(slotZoom.value, 30, 100)) / 100
  const drawW = width * scale
  const drawH = height * scale
  const center = clampIntoSlot(
    slot,
    drawW,
    drawH,
    slot.x + slot.width / 2 + slotOffsetX.value * slot.width,
    slot.y + slot.height / 2 + slotOffsetY.value * slot.height,
  )
  image.set({
    scaleX: scale,
    scaleY: scale,
    left: center.x,
    top: center.y,
    angle: clampNumber(slotRotation.value, -180, 180),
  })
  const clip = image.clipPath as unknown as { set: (options: Record<string, number>) => void } | undefined
  const radiusPx = (slotRadius.value / 100) * Math.min(slot.width, slot.height)
  clip?.set({ rx: radiusPx, ry: radiusPx })
  image.setCoords()
  updateSlotBorder(image)
  canvas?.requestRenderAll()
  // 注意：这里不回写滑块（syncSlotMetrics），否则拖动滑块时会被「夹取后的值」拽回去，
  // 手感像一直被吸住、停不下来。回写只发生在选中/画布拖动结束。
}

/** 边框/投影：边框是独立矩形（能圆角），投影挂在图片上。 */
function updateSlotBorder(image: SlotImage) {
  if (!canvas || !fabricModule) return
  const index = image.coverSlotIndex
  const slot = slotOfImage(image)
  if (typeof index !== 'number' || !slot) return
  const { Rect, Shadow } = fabricModule
  const minSlot = Math.min(slot.width, slot.height)
  const scale = image.scaleX || 1
  const drawW = (image.width || 1) * scale
  const drawH = (image.height || 1) * scale
  const center = image.getCenterPoint()
  const radiusPx = (slotRadius.value / 100) * minSlot

  let border = slotBorders.get(index)
  if (!border) {
    border = new Rect({
      originX: 'center',
      originY: 'center',
      fill: 'transparent',
      selectable: false,
      evented: false,
      hoverCursor: 'default',
    }) as unknown as SlotBorderRect
    border.coverBorderIndex = index
    slotBorders.set(index, border)
    canvas.add(border)
    // 边框必须压在图片上面、文字/贴纸下面
    canvas.moveObjectTo(border, canvas.getObjects().indexOf(image) + 1)
  }
  border.set({
    left: center.x,
    top: center.y,
    width: drawW,
    height: drawH,
    angle: image.angle ?? 0,
    rx: radiusPx,
    ry: radiusPx,
    stroke: slotBorder.value ? slotBorderColor.value : '',
    strokeWidth: slotBorder.value ? (slotBorderWidth.value / 100) * minSlot : 0,
    visible: slotBorder.value,
  })
  border.setCoords()

  const minCard = Math.min(drawW, drawH)
  image.shadow = slotShadow.value
    ? new Shadow({
      color: `rgba(0,0,0,${clampNumber(slotShadowOpacity.value, 0, 100) / 100})`,
      blur: Math.round(minCard * 0.06),
      offsetX: 0,
      offsetY: Math.round(minCard * 0.03),
    })
    : null
}

function handleSlotZoom(event: Event) {
  slotZoom.value = Number((event.target as HTMLInputElement).value)
  applySlotTransform()
}

function handleSlotOffsetX(event: Event) {
  slotOffsetX.value = Number((event.target as HTMLInputElement).value)
  applySlotTransform()
}

function handleSlotOffsetY(event: Event) {
  slotOffsetY.value = Number((event.target as HTMLInputElement).value)
  applySlotTransform()
}

function handleSlotRotation(event: Event) {
  slotRotation.value = Number((event.target as HTMLInputElement).value)
  applySlotTransform()
}

function handleSlotRadius(event: Event) {
  slotRadius.value = Number((event.target as HTMLInputElement).value)
  applySlotTransform()
}

function handleSlotBorderWidth(event: Event) {
  slotBorderWidth.value = Number((event.target as HTMLInputElement).value)
  applySlotTransform()
}

function handleSlotShadowOpacity(event: Event) {
  slotShadowOpacity.value = Number((event.target as HTMLInputElement).value)
  applySlotTransform()
}

function setSlotBorder(value: boolean) {
  slotBorder.value = value
  applySlotTransform()
}

function setSlotBorderColor(event: Event) {
  slotBorderColor.value = (event.target as HTMLInputElement).value
  applySlotTransform()
}

function setSlotShadow(value: boolean) {
  slotShadow.value = value
  applySlotTransform()
}

function resetSlotTransform() {
  slotZoom.value = 100
  slotOffsetX.value = 0
  slotOffsetY.value = 0
  slotRotation.value = 0
  slotRadius.value = 0
  slotBorder.value = false
  slotBorderWidth.value = 0.6
  slotShadow.value = false
  slotShadowOpacity.value = 26
  applySlotTransform()
}

/**
 * 拖动时吸附：画布中线、当前槽位中线、其他文字/贴纸中心。
 * 拼贴格额外夹回「必须盖满槽位」的范围，避免拖出白边。
 */
function snapWhileMoving(target: FabricObjectType) {
  if (!canvas) return
  const slotImage = target as SlotImage
  const isSlotImage = typeof slotImage.coverSlotIndex === 'number'
  const slot = isSlotImage ? slotOfImage(slotImage) : null
  const center = target.getCenterPoint()
  let centerX = center.x
  let centerY = center.y

  if (slot && isSlotImage) {
    const drawW = (slotImage.width ?? 0) * (slotImage.scaleX ?? 1)
    const drawH = (slotImage.height ?? 0) * (slotImage.scaleY ?? 1)
    const clamped = clampIntoSlot(slot, drawW, drawH, centerX, centerY)
    centerX = clamped.x
    centerY = clamped.y
  }

  const threshold = Math.max(6, Math.round(canvasSize.width * 0.012))
  const snapXs = [canvasSize.width / 2]
  const snapYs = [canvasSize.height / 2]
  if (slot) {
    snapXs.push(slot.x + slot.width / 2)
    snapYs.push(slot.y + slot.height / 2)
  }
  canvas.getObjects().forEach((object) => {
    if (object === target) return
    if (typeof (object as SlotImage).coverSlotIndex === 'number') return
    const other = object.getCenterPoint()
    snapXs.push(other.x)
    snapYs.push(other.y)
  })

  let snappedX: number | null = null
  let snappedY: number | null = null
  for (const x of snapXs) {
    if (Math.abs(centerX - x) <= threshold) {
      centerX = x
      snappedX = x
      break
    }
  }
  for (const y of snapYs) {
    if (Math.abs(centerY - y) <= threshold) {
      centerY = y
      snappedY = y
      break
    }
  }

  target.set({ left: (target.left ?? 0) + (centerX - center.x), top: (target.top ?? 0) + (centerY - center.y) })
  target.setCoords()
  if (isSlotImage) updateSlotBorder(slotImage)
  guideX.value = snappedX
  guideY.value = snappedY
}

function markDirty() {
  if (suppressHistory) return
  if (historyTimer) clearTimeout(historyTimer)
  historyTimer = setTimeout(() => pushHistory(), 220)
}

/** 快照只序列化非拼贴格对象：格子（含边框）是背景构图，每步都快照一份大图会把内存顶爆。 */
function snapshot(): string {
  if (!canvas) return '{"objects":[]}'
  const data = canvas.toObject(['coverSlotIndex', 'coverBorderIndex']) as unknown as { objects?: Array<Record<string, unknown>> }
  const objects = (data.objects ?? []).filter(
    (item) => typeof item.coverSlotIndex !== 'number' && typeof item.coverBorderIndex !== 'number',
  )
  return JSON.stringify({ objects })
}

function pushHistory(replace = false) {
  if (!canvas) return
  const snap = snapshot()
  if (!replace && history[historyIndex.value] === snap) return
  if (replace && history.length) {
    history[historyIndex.value] = snap
    return
  }
  history = history.slice(0, historyIndex.value + 1)
  history.push(snap)
  if (history.length > 25) history.shift()
  historyIndex.value = history.length - 1
}

async function restoreHistory(index: number) {
  if (!canvas || index < 0 || index >= history.length) return
  suppressHistory = true
  try {
    await canvas.loadFromJSON(history[index])
    canvas.backgroundColor = '#ffffff'
    // 拼贴格与边框在快照之外：恢复后按「格子 → 边框 → 文字」重新铺回去
    const borders = [...slotBorders.values()]
    if (borders.length) canvas.add(...borders)
    if (slotObjects.length) canvas.add(...slotObjects)
    borders.slice().reverse().forEach((object) => canvas?.sendObjectToBack(object))
    slotObjects.slice().reverse().forEach((object) => canvas?.sendObjectToBack(object))
    canvas.requestRenderAll()
    historyIndex.value = index
    hasSelection.value = false
    selectedKind.value = null
    selectedSlot.value = null
    textStyleObject = null
    if (editPanel.value === 'sticker') editPanel.value = null
  } finally {
    suppressHistory = false
  }
}

function undo() {
  if (historyIndex.value <= 0) return
  void restoreHistory(historyIndex.value - 1)
}

function redo() {
  if (historyIndex.value >= history.length - 1) return
  void restoreHistory(historyIndex.value + 1)
}

function handleToolPick(id: EditToolId) {
  if (id === 'text') {
    void addText()
    return
  }
  editPanel.value = editPanel.value === 'sticker' ? null : 'sticker'
}

async function addObject(object: FabricObjectType) {
  if (!canvas) return
  canvas.add(object)
  canvas.setActiveObject(object)
  canvas.requestRenderAll()
  syncSelection()
  markDirty()
}

async function addText() {
  const { IText, Shadow } = await loadFabric()
  if (!canvas) return
  const layer = defaultTextLayer({
    text: '双击编辑文字',
    fontSizePct: 5.2,
    color: '#ffffff',
    strokeEnabled: true,
    strokeColor: '#000000',
    strokeWidthPct: 0.06,
  })
  const text = new IText(layer.text, {
    left: canvasSize.width * 0.12,
    top: canvasSize.height * 0.12,
    originX: 'left',
    originY: 'top',
    fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
    lineHeight: 1.2,
  })
  applyLayerToTextObject(layer, text as unknown as TextObjectLike, canvasSize.width, Shadow as unknown as ShadowCtor)
  await addObject(text)
  Object.assign(textStyle, layer)
  editPanel.value = null
}

async function addSymbolSticker(symbol: string) {
  const { Textbox } = await loadFabric()
  if (!canvas) return
  const fontSize = Math.max(36, Math.round(canvasSize.width * 0.16))
  const sticker = new Textbox(symbol, {
    left: canvasSize.width / 2,
    top: canvasSize.height / 2,
    originX: 'center',
    originY: 'center',
    fontSize,
    fontFamily: '"Segoe UI Emoji", "Apple Color Emoji", sans-serif',
    textAlign: 'center',
  })
  await addObject(sticker)
}

async function addStickerImage(dataUrl: string) {
  try {
    const { FabricImage } = await loadFabric()
    if (!canvas) return
    const image = await FabricImage.fromURL(dataUrl)
    image.scaleToWidth(Math.min(canvasSize.width * 0.22, 400))
    image.set({ left: canvasSize.width / 2, top: canvasSize.height / 2, originX: 'center', originY: 'center' })
    await addObject(image)
  } catch {
    toast.error('贴纸加载失败，换个格式试试')
  }
}

function loadStickerLibrary() {
  try {
    stickerLibrary.value = parseStickerLibrary(localStorage.getItem(STICKER_LIBRARY_KEY))
  } catch {
    stickerLibrary.value = []
  }
}

function persistStickerLibrary(list: SavedSticker[]): boolean {
  try {
    localStorage.setItem(STICKER_LIBRARY_KEY, JSON.stringify(list))
    return true
  } catch {
    toast.error('贴纸库写入失败（本地空间不足）')
    return false
  }
}

async function handleStickerUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const dataUrl = await fileToDataUrl(file).catch(() => '')
  if (!dataUrl) {
    toast.error('读取文件失败')
    return
  }
  const invalid = validateStickerDataUrl(dataUrl)
  if (invalid) {
    toast.error(invalid)
    return
  }
  const next = addStickerToLibrary(stickerLibrary.value, {
    id: nextStickerId(),
    name: file.name.replace(/\.[^.]+$/, '') || '贴纸',
    dataUrl,
    createdAt: Date.now(),
  })
  if (next !== stickerLibrary.value) {
    if (!persistStickerLibrary(next)) return
    stickerLibrary.value = next
  }
  await addStickerImage(dataUrl)
  editPanel.value = 'sticker'
}

function removeSelected() {
  const object = canvas?.getActiveObject()
  if (!canvas || !object) return
  if (typeof (object as unknown as { coverSlotIndex?: number }).coverSlotIndex === 'number') {
    toast.warning('拼贴格不能删除，换一张图或换模板即可')
    return
  }
  canvas.remove(object)
  canvas.discardActiveObject()
  canvas.requestRenderAll()
  hasSelection.value = false
  selectedKind.value = null
  textStyleObject = null
  markDirty()
}

/** 换某一格的图：重算裁切，保留该格图层位置。 */
async function handleReplaceSlot(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const index = selectedSlot.value
  if (!file || index === null) return
  const dataUrl = await fileToDataUrl(file).catch(() => '')
  if (!dataUrl) {
    toast.error('读取文件失败')
    return
  }
  try {
    const { FabricImage } = await loadFabric()
    const image = await FabricImage.fromURL(dataUrl)
    const slots = currentSlots()
    const slot = slots[index] ?? slots[0]
    placeSlotImage(image, slot, index)
    const old = slotObjects[index]
    if (canvas) {
      if (old) canvas.remove(old)
      canvas.add(image)
      canvas.sendObjectToBack(image)
      canvas.requestRenderAll()
    }
    slotObjects[index] = image
    selectedKind.value = 'slot'
    selectedSlot.value = index
    updateSlotBorder(image)
    syncSlotMetrics(image)
    canvas?.requestRenderAll()
  } catch {
    toast.error('图片加载失败')
  }
}

// ========== 面板 → 画布 ==========
watch(textStyle, () => {
  if (suppressTextApply || !textStyleObject || !canvas) return
  const object = textStyleObject
  void (async () => {
    const { Shadow } = await loadFabric()
    if (textStyleObject !== object) return
    applyLayerToTextObject(textStyle, object as unknown as TextObjectLike, canvasSize.width, Shadow as unknown as ShadowCtor)
    canvas?.requestRenderAll()
    markDirty()
  })()
}, { deep: true, flush: 'sync' })

// ========== 保存 ==========
function saveCover() {
  if (!canvas || saving.value) return
  saving.value = true
  try {
    const coverImage = canvas.toDataURL({ format: 'png', multiplier: 1 })
    const design = JSON.stringify(canvas.toObject(['coverSlotIndex', 'coverBorderIndex']))
    emit('save', { coverImage, design })
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '封面导出失败')
  } finally {
    saving.value = false
  }
}

// ========== 快捷键 ==========
function handleKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
  if (!canvas) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!canvas.getActiveObject()) return
    event.preventDefault()
    removeSelected()
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) redo()
    else undo()
    return
  }
  // 方向键微调（与导出预览一致）：1px，Shift 10px
  const arrow: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  }
  const delta = arrow[event.key]
  const active = canvas.getActiveObject()
  if (!delta || !active) return
  event.preventDefault()
  const step = event.shiftKey ? 10 : 1
  active.set({
    left: (active.left ?? 0) + delta[0] * step,
    top: (active.top ?? 0) + delta[1] * step,
  })
  active.setCoords()
  const slotImage = active as SlotImage
  if (typeof slotImage.coverSlotIndex === 'number') {
    syncSlotMetrics(slotImage)
    applySlotTransform()
  } else {
    if (isTextObject(active)) {
      bakeTextScale(active as unknown as TextObjectLike)
      syncSelection()
    }
    canvas.requestRenderAll()
    markDirty()
  }
}

// ========== 生命周期 ==========
onMounted(() => {
  loadStickerLibrary()
  void nextTick().then(() => initCanvas())
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  initToken += 1
  window.removeEventListener('keydown', handleKeydown)
  if (historyTimer) clearTimeout(historyTimer)
  boxObserver?.disconnect()
  boxObserver = null
  slotObjects = []
  slotBorders.clear()
  textStyleObject = null
  canvas?.dispose()
  canvas = null
})
</script>
