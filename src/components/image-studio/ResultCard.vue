<template>
  <!--
    生成结果卡片（参考 gpt_image_playground）：只保留图片本身，按图片真实比例铺满卡片宽度，
    配合外层瀑布流从左往右排列。悬停时底部浮出操作条：收藏 / 复用提示词 / 复用为参考图 / 删除。
    点击卡片打开「图片详情」弹窗。
  -->
  <div
    class="group relative h-full cursor-pointer overflow-hidden rounded-xl border border-border-subtle bg-surface transition-colors hover:border-border-default"
    @click="emit('open', image)"
  >
    <div class="relative h-full w-full">
      <img
        :src="image.url"
        class="absolute inset-0 h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        alt=""
      />

      <!-- 左上角：比例 + 像素 -->
      <div class="pointer-events-none absolute left-1.5 top-1.5 flex items-center gap-1">
        <span class="rounded bg-black/55 px-1.5 py-0.5 text-[10px] leading-none text-white/90 backdrop-blur-sm">
          {{ ratioText }}
        </span>
        <span
          v-if="sizeText"
          class="rounded bg-black/55 px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-white/90 backdrop-blur-sm"
        >
          {{ sizeText }}
        </span>
      </div>

      <!-- 底部操作条：悬停浮出，避免常驻按钮挤占图片 -->
      <div
        class="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/70 via-black/40 to-transparent px-1.5 pb-1.5 pt-5 opacity-0 transition-opacity group-hover:opacity-100"
        @click.stop
      >
        <span class="truncate pl-0.5 text-[10px] text-white/80">{{ store.formatRelativeTime(image.createdAt) }}</span>
        <div class="flex items-center gap-0.5">
          <!-- 收藏 -->
          <button
            class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-white/15 hover:text-white"
            :title="image.favorited ? '取消收藏' : '收藏'"
            @click="store.toggleImageFavorite(image.id)"
          >
            <Star class="h-3.5 w-3.5" :fill="image.favorited ? 'currentColor' : 'none'" />
          </button>
          <!-- 复用：提示词 + 参考图 + 参数回填输入区 -->
          <button
            class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-white/15 hover:text-white"
            title="复用提示词与参数"
            @click="store.reuseImage(image)"
          >
            <RotateCcw class="h-3.5 w-3.5" />
          </button>
          <!-- 复用参考图：把这张图作为参考图 -->
          <button
            class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-white/15 hover:text-white"
            title="复用为参考图"
            @click="store.useAsReference(image)"
          >
            <ImagePlus class="h-3.5 w-3.5" />
          </button>
          <!-- 删除 -->
          <button
            class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-red-500/70 hover:text-white"
            title="删除"
            @click="emit('delete', image)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ImagePlus, RotateCcw, Star, Trash2 } from 'lucide-vue-next'
import { useImageStudioStore } from '@/stores/imageStudio'
import type { GeneratedImage } from '@/stores/imageStudio'

defineOptions({ name: 'ResultCard' })

const props = defineProps<{ image: GeneratedImage }>()
const emit = defineEmits<{
  /** 点击卡片查看详情 */
  open: [image: GeneratedImage]
  /** 请求删除：由父组件弹窗确认后再真正删除 */
  delete: [image: GeneratedImage]
}>()

const store = useImageStudioStore()

/** 比例角标：优先请求尺寸里的比例，旧记录退回 aspectRatio */
const ratioText = computed(() => props.image.requestedSize?.ratio || props.image.aspectRatio || '1:1')

/** 像素文案：优先接口实际返回的尺寸，其次请求尺寸快照 */
const sizeText = computed(() => {
  if (props.image.actualParams?.size) return props.image.actualParams.size
  const size = props.image.requestedSize
  if (size?.width && size.height) return `${size.width}×${size.height}`
  return ''
})

</script>
