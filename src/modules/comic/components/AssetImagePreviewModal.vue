<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="modelValue"
        class="fixed inset-0 bg-black/90 z-[200] flex items-center justify-center"
        @click="handleClose"
      >
        <!-- 关闭 -->
        <button class="absolute top-4 right-4 text-white/90 hover:text-white transition-colors z-10" @click.stop="handleClose">
          <X :size="26" />
        </button>

        <!--
          缩放工具栏：右上角（关闭按钮左边）。
          不放底部居中：底部那行是「资产名 + 张数 + 删除」，图高 85vh 时会叠在一起。
          百分比本身就是「复位」按钮 —— 放大后用户第一个念头就是点它回原图。
        -->
        <div class="absolute right-16 top-4 z-10 flex items-center gap-0.5 rounded-md bg-black/50 px-1 py-1 text-white/90 backdrop-blur-sm">
          <button
            class="flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
            :disabled="scale <= 1"
            title="缩小（-）"
            @click.stop="zoomOut"
          >
            <ZoomOut :size="16" />
          </button>
          <button
            class="min-w-12 rounded px-1 text-[11px] tabular-nums transition-colors hover:bg-white/15 hover:text-white"
            :title="zoomed ? '点此还原为原始大小（0）' : '当前为原始大小'"
            @click.stop="reset"
          >{{ percent }}%</button>
          <button
            class="flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
            :disabled="scale >= maxScale"
            title="放大（+），也可直接用滚轮"
            @click.stop="zoomIn"
          >
            <ZoomIn :size="16" />
          </button>
        </div>

        <!-- 上一张 / 下一张（同一分镜的多张成图）：循环切换，最后一张继续右翻回到第一张 -->
        <button
          v-if="images.length > 1"
          class="absolute left-4 top-1/2 -translate-y-1/2 text-white/80 hover:text-white transition-colors z-10"
          @click.stop="switchCandidate(-1)"
        >
          <ChevronLeft :size="36" />
        </button>
        <button
          v-if="images.length > 1"
          class="absolute right-4 top-1/2 -translate-y-1/2 text-white/80 hover:text-white transition-colors z-10"
          @click.stop="switchCandidate(1)"
        >
          <ChevronRight :size="36" />
        </button>

        <div class="max-w-7xl max-h-screen p-8" @click.stop>
          <!--
            缩放视口：负责**裁剪**放大后的溢出（不加的话放大后的图会盖住关闭按钮和工具栏）。
            `w-fit` 只是让裁剪框尽量贴合图片；偏移边界与锚点一律按 `<img>` 自身的布局尺寸算
            （见 useImageZoom 里 imageEl 上的注释 —— 容器可能比图宽，拿它算会允许在空白里空拖）。
            加载过渡的透明度挂在这一层（连同占位一起淡入），切图时不会先闪一下旧图。
          -->
          <div
            ref="viewport"
            class="relative mx-auto flex max-h-[85vh] w-fit max-w-full touch-none select-none items-center justify-center overflow-hidden transition-opacity duration-150"
            :class="imageReady ? 'opacity-100' : 'opacity-0'"
            :style="{ cursor }"
            @wheel="handleWheel"
            @dblclick.stop="handleDoubleClick"
            @pointerdown="handlePointerDown"
            @pointermove="handlePointerMove"
            @pointerup="handlePointerUp"
            @pointercancel="handlePointerUp"
          >
            <img
              ref="imageEl"
              :src="displayImage"
              :alt="alt"
              class="max-h-[85vh] max-w-full object-contain select-none transition-transform duration-150 ease-out"
              :style="{ transform, transition: dragging ? 'none' : undefined }"
              decoding="async"
              draggable="false"
              @load="imageReady = true"
              @error="imageReady = true"
              @contextmenu.prevent.stop="openImageMenu"
            />
          </div>

          <!-- 加载过渡：远程大图切换时不至于白屏干等 -->
          <div v-if="!imageReady" class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center text-white/60">
            <LoaderCircle :size="30" class="animate-spin" />
          </div>

          <!-- 信息与操作 -->
          <div class="mt-4 flex items-center justify-between gap-4 text-white">
            <p class="text-sm font-medium truncate">
              {{ alt }}
              <span class="ml-2 text-xs text-white/70">{{ currentIndex + 1 }}/{{ images.length }}</span>
            </p>
            <div class="flex items-center gap-2">
              <!--
                分镜切换（↑/↓）放右下角；左右留给同一分镜的多张成图。
                序号用 P01 这种形式，和画夹详情保持一致。
              -->
              <div
                v-if="entryTotal > 1"
                class="flex items-center gap-0.5 rounded border border-white/20 px-1 py-0.5"
              >
                <button
                  class="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-white/15 disabled:opacity-30 disabled:hover:bg-transparent"
                  :disabled="entryIndex <= 0"
                  title="上一镜（↑）"
                  @click.stop="$emit('switch-entry', -1)"
                >
                  <ChevronUp :size="14" />
                </button>
                <span class="min-w-[52px] px-1 text-center text-[11px] tabular-nums text-white/80">
                  {{ entryCode }} / {{ entryTotalCode }}
                </span>
                <button
                  class="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-white/15 disabled:opacity-30 disabled:hover:bg-transparent"
                  :disabled="entryIndex >= entryTotal - 1"
                  title="下一镜（↓）"
                  @click.stop="$emit('switch-entry', 1)"
                >
                  <ChevronDown :size="14" />
                </button>
              </div>
              <button
                v-if="removable"
                class="rounded border border-white/30 px-3 py-1.5 text-xs hover:border-red-400 hover:text-red-300 transition-colors"
                @click.stop="$emit('remove', currentIndex)"
              >删除</button>
            </div>
          </div>
        </div>

        <!-- 图片右键：复制到剪贴板 / 下载（预览内同样可用） -->
        <ImageContextMenu
          v-model:visible="menuVisible"
          :x="menuX"
          :y="menuY"
          @copy="copyImage(currentImage)"
          @download="downloadImage(currentImage, downloadFilename)"
        />
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 资产参考图大图预览：左右切换、删除、设为首选（复用 ImagePreviewModal 交互模式，扩展操作）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, LoaderCircle, X, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { toFastDisplayImageUrl } from '@/shared/image/imageUrl'
import { IMAGE_ZOOM_MAX, useImageZoom } from '@comic/composables/useImageZoom'
import ImageContextMenu from '@comic/components/common/ImageContextMenu.vue'
import { useImageContextMenu } from '@comic/composables/useImageContextMenu'

interface Props {
  modelValue: boolean
  images: string[]
  imageIndex?: number
  alt?: string
  /** 是否显示「删除」操作（纯查看场景如资产库关闭）。 */
  removable?: boolean
  /** 上级条目（分镜）序号，从 0 开始；与 `entryTotal` 一起传入才启用 ↑/↓ 切换。 */
  entryIndex?: number
  /** 上级条目总数；> 1 时显示 ↑/↓ 与「P01 / 05」。 */
  entryTotal?: number
}

const props = withDefaults(defineProps<Props>(), {
  imageIndex: 0,
  alt: '图片',
  removable: true,
  entryIndex: -1,
  entryTotal: 0,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'remove', index: number): void
  /** 切换到相邻分镜：-1 上一镜 / 1 下一镜，由父级换数据。 */
  (e: 'switch-entry', direction: -1 | 1): void
}>()

/** 分镜序号文案：P01 / P02…（补零到两位，和张数多的场景对齐）。 */
const entryCode = computed(() => `P${String(Math.max(1, props.entryIndex + 1)).padStart(2, '0')}`)
const entryTotalCode = computed(() => String(props.entryTotal).padStart(2, '0'))

const currentIndex = ref(props.imageIndex)

watch(() => props.imageIndex, (value) => { currentIndex.value = value })

/**
 * 同一分镜的多张成图：循环切换 —— 最后一张继续往右回到第一张，不把箭头做成死角。
 * 只有一张时不动。
 */
function switchCandidate(step: -1 | 1) {
  const count = props.images.length
  if (count < 2) return
  const from = Math.min(count - 1, Math.max(0, currentIndex.value))
  currentIndex.value = (from + step + count) % count
}
watch(() => props.modelValue, (visible) => {
  if (visible) currentIndex.value = props.imageIndex
})

const currentImage = computed(() => props.images[currentIndex.value] || '')
/** 交给 `<img>` 的地址：内联 dataURL 换缓存的 blob URL（见 toFastDisplayImageUrl）。 */
const displayImage = computed(() => toFastDisplayImageUrl(currentImage.value))

/** 右键菜单：复制到剪贴板 / 下载（缩略图与预览共用同一套行为）。 */
const { menuVisible, menuX, menuY, openImageMenu, copyImage, downloadImage } = useImageContextMenu()

/** 下载文件名：资产名 + 图序号（扩展名由主进程按真实格式补）。 */
const downloadFilename = computed(() => `${props.alt}_${currentIndex.value + 1}`)

/** 当前大图是否已加载完成（未完成前显示占位过渡，避免白屏干等的卡顿感）。 */
const imageReady = ref(false)

/**
 * 缩放交互（滚轮 / 拖动 / 双击 / 工具栏按钮 / `+ - 0` 快捷键）。
 * 逻辑住在 `useImageZoom`，与通用版预览 `ImagePreviewModal` 共用同一份实现。
 */
const {
  scale,
  percent,
  zoomed,
  dragging,
  cursor,
  transform,
  viewport,
  imageEl,
  reset,
  zoomIn,
  zoomOut,
  handleWheel,
  handleDoubleClick,
  handlePointerDown,
  handlePointerMove,
  handlePointerUp,
} = useImageZoom({ visible: () => props.modelValue })

/** 放大按钮的禁用上限（与 composable 内的钳制常量同源）。 */
const maxScale = IMAGE_ZOOM_MAX

/** 切图：重新走一遍加载过渡 + 复位缩放（上一张放大到的位置对下一张毫无意义）。 */
watch(currentImage, () => {
  imageReady.value = false
  reset()
})

/**
 * 预加载当前图前后各 2 张：多状态资产 / 多张成图左右切换时不再现等。
 * 预加载走同一个 blob URL —— 既让浏览器提前解码，又顺手把转换缓存热好，切换时直接命中。
 */
watch([() => props.modelValue, currentIndex], ([visible]) => {
  if (!visible) return
  for (const offset of [-2, -1, 1, 2]) {
    const url = props.images[currentIndex.value + offset]
    if (url) { const probe = new Image(); probe.src = toFastDisplayImageUrl(url) }
  }
}, { immediate: true })

/**
 * 键盘导航：←/→ 切同一分镜的多张成图，↑/↓ 切分镜（仅在父级传入分镜上下文时）。
 * 故意不接管 Esc —— 预览可能叠在别的弹窗上，Esc 由上层各自处理。
 */
function handleKeydown(event: KeyboardEvent) {
  if (!props.modelValue) return
  const target = event.target as HTMLElement | null
  const tag = target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (props.images.length <= 1) return
    event.preventDefault()
    switchCandidate(event.key === 'ArrowLeft' ? -1 : 1)
    return
  }

  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    if (props.entryTotal <= 1 || props.entryIndex < 0) return
    event.preventDefault()
    emit('switch-entry', event.key === 'ArrowUp' ? -1 : 1)
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown))

function handleClose() {
  emit('update:modelValue', false)
}
</script>
