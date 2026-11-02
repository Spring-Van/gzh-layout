<template>
  <!--
    图片详情弹窗：布局参考 gpt_image_playground 的详情页
    左侧为（同一任务）生成结果图，左上角叠加比例 / 像素，右上角下载；
    右侧为「输入内容」纯文本提示词、出图比例与尺寸、参考图，以及参数详情。
  -->
  <Teleport to="body">
    <div
      v-if="image"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      @click.self="emit('update:image', null)"
    >
      <!-- 宽度贴合内容：左侧按图片尺寸收边，右侧固定窄栏，整体弹窗随之变小 -->
      <div class="relative flex max-h-[86vh] w-fit max-w-full overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <!-- 关闭 -->
        <button
          class="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary"
          title="关闭"
          @click="emit('update:image', null)"
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        <div class="flex min-h-0 flex-1 flex-col md:flex-row">
          <!--
            左：生成结果图。
            宽度由图片自身尺寸决定（w-fit + 定高宽自适应），容器贴着图片收边；
            整体弹窗变窄后这里保持原样，不被右侧改动拉宽。
          -->
          <div class="flex w-full shrink-0 flex-col bg-elevated/40 p-3 md:w-auto md:min-w-[340px] md:max-w-[58%]">
            <!-- 图片块在左栏内上下左右居中：图片比栏短时不会只剩上方贴顶、底部一片空白 -->
            <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
              <!-- 内容比左栏矮时上下居中；更高时 min-h-full 撑开，滚动不会裁掉顶部 -->
              <div class="flex min-h-full items-center justify-center"><div class="relative">
                <!-- 同一任务的整批图（单张时就是这一张） -->
                <div
                  v-if="siblings.length > 1"
                  class="grid w-fit grid-cols-2 gap-1.5"
                >
                  <button
                    v-for="item in siblings"
                    :key="item.id"
                    class="overflow-hidden rounded-lg border-2 transition-colors"
                    :class="item.id === image.id ? 'border-cyan-500/60' : 'border-transparent hover:border-border-default'"
                    @click="item.id === image.id ? openPreview(item.url) : emit('update:image', item)"
                  >
                    <img :src="item.url" :class="tileHeightClass" class="w-auto max-w-full object-contain" alt="" />
                  </button>
                </div>
                <img
                  v-else
                  :src="image.url"
                  class="h-auto max-h-[70vh] w-auto max-w-full cursor-zoom-in object-contain"
                  title="点击放大查看"
                  alt="图片详情"
                  @click="openPreview(image.url)"
                />

                <!-- 左上角：条目序号 + 比例 + 像素 -->
                <div class="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5">
                  <span
                    v-if="images.length > 1"
                    class="rounded-md bg-black/60 px-2 py-1 text-[11px] leading-none tabular-nums text-white/90 backdrop-blur-sm"
                  >
                    {{ imageLabel }}
                  </span>
                  <span
                    v-if="ratioLine"
                    class="rounded-md bg-black/60 px-2 py-1 text-[11px] leading-none text-white/90 backdrop-blur-sm"
                  >
                    {{ ratioLine }}
                  </span>
                  <span
                    v-if="sizeLine"
                    class="rounded-md bg-black/60 px-2 py-1 text-[11px] leading-none tabular-nums text-white/90 backdrop-blur-sm"
                  >
                    {{ sizeLine }}
                  </span>
                </div>

                <!-- 右上角：下载 -->
                <button
                  class="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-lg bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
                  title="下载图片"
                  @click="download"
                >
                  <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                </button>
              </div>
              </div>
            </div>
          </div>

          <!-- 右：输入内容与参数。固定窄栏（450px ≈ 原 360px 再宽 1/4） -->
          <div class="custom-scrollbar flex min-h-0 w-full flex-col overflow-y-auto px-4 py-5 md:w-[450px] md:flex-none">
            <div class="mb-2 flex items-center gap-1.5 pr-8">
              <h3 class="text-sm font-semibold text-text-primary">输入内容</h3>
              <span
                class="text-text-muted"
                title="完整提示词；模型改写后的提示词与实际参数见页面底部"
              >
                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="9" stroke-width="2" />
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8h.01M11 12h1v4h1" />
                </svg>
              </span>
              <button
                class="ml-auto flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-text-muted transition-colors hover:bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
                title="复制提示词"
                :disabled="!image.prompt"
                @click="copyPrompt"
              >
                <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <rect x="9" y="9" width="11" height="11" rx="2" stroke-width="2" />
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15V5a2 2 0 012-2h8" />
                </svg>
                复制
              </button>
            </div>
            <p class="whitespace-pre-wrap break-words text-sm leading-[1.9] text-text-primary">
              {{ image.prompt || '（无提示词）' }}
            </p>

            <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
              <span v-if="ratioLine">出图比例：{{ ratioLine }}</span>
              <span v-if="sizeLine">出图尺寸：{{ sizeLine }}</span>
            </div>

            <div v-if="image.referenceImages?.length" class="mt-5">
              <h4 class="mb-2 text-sm font-semibold text-text-primary">参考图</h4>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="(refImg, idx) in image.referenceImages"
                  :key="idx"
                  type="button"
                  class="h-16 w-16 cursor-zoom-in overflow-hidden rounded-lg border border-border-subtle transition-colors hover:border-cyan-500/50"
                  title="点击预览"
                  @click="openPreview(refImg)"
                >
                  <img :src="refImg" class="h-full w-full object-cover" alt="参考图" />
                </button>
              </div>
            </div>

            <!-- 归入画夹 -->
            <div class="mt-5">
              <div class="mb-2 flex items-center justify-between">
                <h4 class="text-sm font-semibold text-text-primary">归入画夹</h4>
                <button class="text-xs text-accent transition-colors hover:underline" @click="showAddCategory = !showAddCategory">
                  {{ showAddCategory ? '取消' : '+ 新建' }}
                </button>
              </div>
              <div v-if="showAddCategory" class="mb-2 flex gap-2">
                <input
                  v-model="newCategoryName"
                  type="text"
                  class="flex-1 rounded-lg border border-border-subtle bg-input-bg px-2.5 py-1.5 text-sm text-text-primary transition-colors placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
                  placeholder="分类名称"
                  @keyup.enter="confirmAddCategory"
                />
                <button
                  class="rounded-lg bg-accent-gradient px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                  @click="confirmAddCategory"
                >
                  添加
                </button>
              </div>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="cat in store.categories"
                  :key="cat.id"
                  class="rounded-md border px-2.5 py-1 text-xs font-medium transition-all duration-200"
                  :class="
                    image.categoryIds.includes(cat.id)
                      ? 'border-cyan-500/50 bg-cyan-500/10 text-accent'
                      : 'border-border-subtle bg-input-bg text-text-secondary hover:border-border-default hover:text-text-primary'
                  "
                  @click="toggleCategory(cat.id)"
                >
                  {{ cat.name }}
                </button>
              </div>
            </div>

            <!-- 参数信息：请求参数 + 接口实际参数 + 原始响应 -->
            <div class="mt-5 border-t border-border-subtle pt-4">
              <ImageParamsDetail :image="image" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 操作提示 toast -->
    <div
      v-if="toastMessage"
      class="fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-xl bg-cyan-500/90 px-4 py-2 text-sm text-white shadow-lg backdrop-blur-sm animate-fade-in"
    >
      <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
      </svg>
      {{ toastMessage }}
    </div>

    <!-- 放大预览：滚轮 / 双击 / 按钮缩放，放大后可拖动查看细节 -->
    <div
      v-if="previewOpen && image"
      class="fixed inset-0 z-[70] flex flex-col bg-black/90"
      @click.self="closePreview"
    >
      <div class="flex shrink-0 items-center justify-between gap-1 px-4 py-2.5 text-white/85">
        <!-- 画夹条目序号：预览的左右方向键直接翻看列表里的图片 -->
        <span class="min-w-[92px] text-xs tabular-nums text-white/85">
          {{ imageLabel }} / {{ images.length }}
        </span>

        <div class="flex items-center gap-1">
          <button
            class="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-white/15 disabled:opacity-40"
            title="缩小"
            :disabled="previewZoom <= MIN_ZOOM"
            @click="zoomBy(-ZOOM_STEP)"
          >
            <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-width="2" d="M5 12h14" />
            </svg>
          </button>
          <span class="w-12 text-center text-xs tabular-nums">{{ Math.round(previewZoom * 100) }}%</span>
          <button
            class="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-white/15 disabled:opacity-40"
            title="放大"
            :disabled="previewZoom >= MAX_ZOOM"
            @click="zoomBy(ZOOM_STEP)"
          >
            <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-width="2" d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <button
            class="flex h-8 items-center justify-center rounded-lg px-2 text-xs transition-colors hover:bg-white/15"
            title="还原到 100%"
            @click="resetPreview"
          >
            还原
          </button>
          <button
            class="ml-1 flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-white/15"
            title="关闭预览（Esc）"
            @click="closePreview"
          >
            <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      <!-- 左右切换画夹里的图片（键盘 ←/→ 同效） -->
      <template v-if="images.length > 1">
        <button
          class="absolute left-4 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white/85 transition-colors hover:bg-black/60 hover:text-white disabled:opacity-25 disabled:hover:bg-black/40"
          title="上一张（←）"
          :disabled="!canPrevImage"
          @click.stop="switchImage(-1)"
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <button
          class="absolute right-4 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white/85 transition-colors hover:bg-black/60 hover:text-white disabled:opacity-25 disabled:hover:bg-black/40"
          title="下一张（→）"
          :disabled="!canNextImage"
          @click.stop="switchImage(1)"
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </template>

      <div
        class="flex min-h-0 flex-1 items-center justify-center overflow-hidden"
        @wheel.prevent="onPreviewWheel"
        @click.self="closePreview"
      >
        <img
          :src="previewSrc"
          class="max-h-full max-w-full select-none object-contain"
          :class="previewZoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'"
          :style="{ transform: `translate(${previewOffset.x}px, ${previewOffset.y}px) scale(${previewZoom})` }"
          draggable="false"
          alt="放大预览"
          @dblclick="togglePreviewZoom"
          @pointerdown="onPreviewDragStart"
          @pointermove="onPreviewDragMove"
          @pointerup="onPreviewDragEnd"
          @pointercancel="onPreviewDragEnd"
        />
      </div>

      <p class="shrink-0 pb-3 text-center text-[11px] text-white/50">
        <span v-if="images.length > 1">←/→ 切换图片 · </span>
        <span>滚轮或双击缩放，放大后可拖动 · 点击空白或按 Esc 关闭</span>
      </p>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, onBeforeUnmount, onMounted } from 'vue'
import { useImageStudioStore } from '@/stores/imageStudio'
import type { GeneratedImage } from '@/stores/imageStudio'
import { downloadDirect } from '@/modules/comic/services/downloadService'
import ImageParamsDetail from './ImageParamsDetail.vue'

defineOptions({ name: 'ImageDetailDialog' })

const props = defineProps<{
  /** 当前查看的图片，null 表示关闭 */
  image: GeneratedImage | null
  /** 同批图片列表（用于右侧参数与同任务多图展示） */
  images: GeneratedImage[]
}>()

const emit = defineEmits<{ 'update:image': [GeneratedImage | null] }>()

const store = useImageStudioStore()

// ===== 放大预览 =====
/** 缩放上下限与每次按钮/滚轮的步进 */
const MIN_ZOOM = 1
const MAX_ZOOM = 4
const ZOOM_STEP = 0.25

const previewOpen = ref(false)
/** 当前预览的图片地址：结果图或参考图 */
const previewSrc = ref('')
const previewZoom = ref(1)
/** 放大后拖动产生的位移（像素） */
const previewOffset = ref({ x: 0, y: 0 })

/** 打开预览，每次从 100% 居中开始；不传地址时预览当前结果图 */
const openPreview = (src?: string) => {
  previewSrc.value = src ?? props.image?.url ?? ''
  previewZoom.value = 1
  previewOffset.value = { x: 0, y: 0 }
  previewOpen.value = true
}

const closePreview = () => {
  previewOpen.value = false
}

/** 按步进缩放并夹在 [MIN_ZOOM, MAX_ZOOM] 内 */
const zoomBy = (delta: number) => {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, previewZoom.value + delta))
  previewZoom.value = Math.round(next * 100) / 100
  // 回到 100% 时复位位移，避免图片偏在一边
  if (previewZoom.value === MIN_ZOOM) previewOffset.value = { x: 0, y: 0 }
}

/** 双击切换：已放大则还原，否则放大到 200% */
const togglePreviewZoom = () => {
  if (previewZoom.value > 1) {
    previewZoom.value = 1
    previewOffset.value = { x: 0, y: 0 }
  } else {
    previewZoom.value = 2
  }
}

const resetPreview = () => {
  previewZoom.value = 1
  previewOffset.value = { x: 0, y: 0 }
}

/** 滚轮缩放（向上放大、向下缩小） */
const onPreviewWheel = (event: WheelEvent) => {
  zoomBy(event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)
}

/** 拖动查看：仅在放大后生效，用 pointer capture 保证拖出图片也能继续 */
let dragState: {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
} | null = null

const onPreviewDragStart = (event: PointerEvent) => {
  if (previewZoom.value <= MIN_ZOOM) return
  dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    originX: previewOffset.value.x,
    originY: previewOffset.value.y,
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

const onPreviewDragMove = (event: PointerEvent) => {
  if (!dragState || dragState.pointerId !== event.pointerId) return
  previewOffset.value = {
    x: dragState.originX + event.clientX - dragState.startX,
    y: dragState.originY + event.clientY - dragState.startY,
  }
}

const onPreviewDragEnd = (event: PointerEvent) => {
  if (!dragState) return
  const target = event.currentTarget as HTMLElement
  if (target.hasPointerCapture(dragState.pointerId)) target.releasePointerCapture(dragState.pointerId)
  dragState = null
}

/**
 * 预览层的键盘操作：只在预览打开时生效，不干扰详情视图。
 * ←/→ 翻看列表里的上一张 / 下一张，Esc 只关预览（不连带关详情）。
 */
const onKeydown = (event: KeyboardEvent) => {
  if (!previewOpen.value) return
  if (event.key === 'Escape') {
    closePreview()
    return
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    switchImage(-1)
    return
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    switchImage(1)
  }
}
onMounted(() => window.addEventListener('keydown', onKeydown))

const showAddCategory = ref(false)
const newCategoryName = ref('')
const toastMessage = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null

/** 显示短暂提示 */
const showToast = (msg: string) => {
  toastMessage.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastMessage.value = '' }, 2000)
}
onBeforeUnmount(() => {
  if (toastTimer) clearTimeout(toastTimer)
  window.removeEventListener('keydown', onKeydown)
})

/**
 * 同一任务（同 taskId）的整批生成图；没有 taskId 或只有一张时，退化为当前图片。
 * 参考仓库详情页：左侧一次性铺开这一批图，点击可在批内切换。
 */
const siblings = computed<GeneratedImage[]>(() => {
  if (!props.image) return []
  if (props.image.taskId) {
    const sameTask = props.images.filter(item => item.taskId === props.image!.taskId)
    if (sameTask.length > 1) return sameTask
  }
  return [props.image]
})

// ===== 画夹条目切换（上一张 / 下一张，序列号 P01、P02…）=====
/** 当前图片在画夹列表中的位置（-1 表示不在列表里，例如从别处只传了单张） */
const imageIndex = computed(() =>
  props.image ? props.images.findIndex(item => item.id === props.image!.id) : -1,
)
const canPrevImage = computed(() => imageIndex.value > 0)
const canNextImage = computed(
  () => imageIndex.value >= 0 && imageIndex.value < props.images.length - 1,
)
/** 序号不是零基下标：列表里第 1 张显示 P01 */
const imageLabel = computed(() => {
  if (imageIndex.value < 0) return '—'
  return `P${String(imageIndex.value + 1).padStart(2, '0')}`
})

/** 预览层换图：重置缩放与位移，避免上一张的放大状态带到下一张 */
const previewToImage = (target: GeneratedImage) => {
  previewSrc.value = target.url
  previewZoom.value = 1
  previewOffset.value = { x: 0, y: 0 }
}

/**
 * 左右切换画夹里的图片：列表顺序就是画夹当前展示顺序（GalleryView 传入的 filteredImages）。
 * 详情与预览同步换图，预览打开时留在预览层，不会退回详情。
 */
const switchImage = (step: -1 | 1) => {
  if (imageIndex.value < 0) return
  const target = props.images[imageIndex.value + step]
  if (!target) return
  emit('update:image', { ...target })
  if (previewOpen.value) previewToImage(target)
}

/** 批量图每格高度：张数越多压得越矮，保证整批能在一屏内看到 */
const tileHeightClass = computed(() => {
  const count = siblings.value.length
  if (count <= 2) return 'h-[42vh]'
  if (count <= 4) return 'h-[30vh]'
  return 'h-[23vh]'
})

/** 比例：优先请求尺寸里的比例，旧记录退回 aspectRatio */
const ratioLine = computed(() => props.image?.requestedSize?.ratio || props.image?.aspectRatio || '')

/** 像素：优先接口实际返回的尺寸，其次请求尺寸快照 */
const sizeLine = computed(() => {
  const image = props.image
  if (!image) return ''
  if (image.actualParams?.size) return image.actualParams.size
  const size = image.requestedSize
  if (size?.width && size.height) return `${size.width}x${size.height}`
  return ''
})

/** 复制完整提示词到系统剪贴板，复用底部 toast 反馈 */
const copyPrompt = async () => {
  const text = props.image?.prompt
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    showToast('已复制提示词')
  } catch {
    showToast('复制失败，请手动选中复制')
  }
}

/** 下载当前图片：走 blob 下载，避免把 app-image:// 私有协议地址直接交给 <a> 触发整页导航 */
const download = () => {
  if (!props.image) return
  void downloadDirect(props.image.url, `generated_${props.image.id}.png`)
}

/** 切换分类归属，并同步详情视图对象 */
const toggleCategory = (categoryId: string) => {
  if (!props.image) return
  store.toggleImageCategory(props.image.id, categoryId)
  const updated = store.history.find(item => item.id === props.image!.id)
  if (updated) emit('update:image', { ...updated })
}

/** 新建分类并归入当前图片 */
const confirmAddCategory = () => {
  const name = newCategoryName.value.trim()
  if (!name || !props.image) return
  const cat = store.addCategory(name)
  store.toggleImageCategory(props.image.id, cat.id)
  const updated = store.history.find(item => item.id === props.image!.id)
  if (updated) emit('update:image', { ...updated })
  newCategoryName.value = ''
  showAddCategory.value = false
}
</script>

<style scoped>
@keyframes fade-in {
  from { opacity: 0; transform: translateX(-50%) translateY(10px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}
.animate-fade-in {
  animation: fade-in 0.3s ease-out;
}
</style>
