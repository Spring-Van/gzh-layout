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

        <!-- 上一张 / 下一张 -->
        <button
          v-if="images.length > 1 && currentIndex > 0"
          class="absolute left-4 top-1/2 -translate-y-1/2 text-white/80 hover:text-white transition-colors z-10"
          @click.stop="currentIndex -= 1"
        >
          <ChevronLeft :size="36" />
        </button>
        <button
          v-if="images.length > 1 && currentIndex < images.length - 1"
          class="absolute right-4 top-1/2 -translate-y-1/2 text-white/80 hover:text-white transition-colors z-10"
          @click.stop="currentIndex += 1"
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
              <button
                v-if="removable"
                class="rounded border border-white/30 px-3 py-1.5 text-xs hover:border-red-400 hover:text-red-300 transition-colors"
                @click.stop="$emit('remove', currentIndex)"
              >删除</button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 资产参考图大图预览：左右切换、删除、设为首选（复用 ImagePreviewModal 交互模式，扩展操作）。
 */
import { computed, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, LoaderCircle, X, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { toFastDisplayImageUrl } from '@/shared/image/imageUrl'
import { IMAGE_ZOOM_MAX, useImageZoom } from '@comic/composables/useImageZoom'

interface Props {
  modelValue: boolean
  images: string[]
  imageIndex?: number
  alt?: string
  /** 是否显示「删除」操作（纯查看场景如资产库关闭）。 */
  removable?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  imageIndex: 0,
  alt: '图片',
  removable: true,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'remove', index: number): void
}>()

const currentIndex = ref(props.imageIndex)

watch(() => props.imageIndex, (value) => { currentIndex.value = value })
watch(() => props.modelValue, (visible) => {
  if (visible) currentIndex.value = props.imageIndex
})

const currentImage = computed(() => props.images[currentIndex.value] || '')
/** 交给 `<img>` 的地址：内联 dataURL 换缓存的 blob URL（见 toFastDisplayImageUrl）。 */
const displayImage = computed(() => toFastDisplayImageUrl(currentImage.value))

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

function handleClose() {
  emit('update:modelValue', false)
}
</script>
