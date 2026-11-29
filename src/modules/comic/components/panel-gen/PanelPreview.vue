<template>
  <div class="flex h-full flex-col overflow-hidden">
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
      <div class="flex min-w-0 items-center gap-1.5">
        <p class="truncate text-xs font-medium text-text-primary">分镜 {{ panel.order }}</p>
        <span class="shrink-0 text-[11px] text-text-muted">·</span>
        <!-- 本镜资产入口：跟标题同一行（原在中栏底部「资产」tab 行右侧）。
             数量在前，一眼知道这一镜绑了几项；0 项时写成动作「绑定资产」，不显示「0 项资产」 -->
        <button
          class="shrink-0 text-[11px] text-text-secondary transition-colors hover:text-cyan-400"
          :title="assetCount ? `本镜已绑 ${assetCount} 项资产，点击查看 / 替换（换状态、补绑、移除）` : '本镜还没有绑定资产，点击从全章名册里选'"
          @click="$emit('open-assets')"
        >{{ assetCount ? `${assetCount} 项资产` : '绑定资产' }}</button>
      </div>
      <!-- 生图入口统一在右栏「单镜操作」；「图片编辑」贴着成图放这里，看到图就能就手改 -->
      <div class="flex shrink-0 items-center gap-1.5">
        <span v-if="isGenerating" class="flex items-center gap-1 text-[11px] text-cyan-400"><LoaderCircle :size="12" class="animate-spin" />生成中</span>
        <span v-else-if="images.length > 1" class="text-[11px] text-text-muted">{{ currentIndex + 1 }}/{{ images.length }}</span>
        <button
          class="flex items-center gap-1 text-[11px] text-cyan-300 transition-colors hover:text-cyan-200 disabled:cursor-not-allowed disabled:text-text-muted"
          :disabled="!images.length"
          :title="images.length ? '打开单图调整：按 AI 要求重画，或在画布上贴纸 / 文字 / 水印' : '先生成一张图再编辑'"
          @click="$emit('edit-image')"
        >
          <Wand2 :size="12" />
          图片编辑
        </button>
      </div>
    </div>

    <!-- 当前成图：显示哪张就用哪张（导出即此张）；多张时悬停左右切换，悬停右下角删除（弹窗确认） -->
    <div class="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
      <div v-if="currentImage" class="group relative flex h-full max-h-full w-full items-center justify-center">
        <img
          :src="displayImage"
          class="max-h-full max-w-full cursor-zoom-in rounded-lg border border-border-subtle object-contain"
          decoding="async"
          :alt="`分镜${panel.order}成图`"
          @click="$emit('preview', { images: images, index: currentIndex })"
          @contextmenu.prevent.stop="openImageMenu"
        />

        <!-- 左右切换（仅多张时显示）：切到哪张就用哪张 -->
        <template v-if="images.length > 1">
          <button
            class="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition-opacity hover:bg-black/70 group-hover:opacity-100"
            title="上一张"
            @click="$emit('switch-image', -1)"
          ><ChevronLeft :size="18" /></button>
          <button
            class="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition-opacity hover:bg-black/70 group-hover:opacity-100"
            title="下一张"
            @click="$emit('switch-image', 1)"
          ><ChevronRight :size="18" /></button>
          <!-- 序号角标 -->
          <span class="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/50 px-2 py-0.5 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100">{{ currentIndex + 1 }}/{{ images.length }}</span>
        </template>

        <!-- 删除当前图（右下角） -->
        <button
          class="absolute bottom-2 right-2 hidden h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-red-500 group-hover:flex"
          title="删除这张图"
          @click="deleteConfirmVisible = true"
        ><Trash2 :size="14" /></button>
      </div>
      <div v-else class="flex flex-col items-center text-center">
        <ImageIcon v-if="!isGenerating" :size="30" class="mb-3 text-text-muted/40" />
        <LoaderCircle v-else :size="28" class="mb-3 animate-spin text-cyan-400" />
        <p class="text-xs text-text-secondary">{{ isGenerating ? '正在生成分镜画面...' : '尚未生成成图' }}</p>
        <p v-if="!isGenerating" class="mt-1 text-[11px] text-text-muted">生图时会自动携带绑定资产的参考图</p>
      </div>
    </div>

    <!-- 图片右键：复制到剪贴板 / 下载（与点击预览的大图行为一致） -->
    <ImageContextMenu
      v-model:visible="menuVisible"
      :x="menuX"
      :y="menuY"
      @copy="copyImage(currentImage)"
      @download="downloadImage(currentImage, downloadFilename)"
    />

    <!-- 删除成图确认 -->
    <ConfirmDialog
      v-model="deleteConfirmVisible"
      title="删除这张成图"
      :content="`将删除分镜 ${panel.order} 当前显示的成图，删除后无法恢复，是否确认？`"
      confirm-text="确认删除"
      @confirm="$emit('delete-image')"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 分镜生图工作台中栏：当前分镜成图预览。
 *
 * 2026-09-19 交互定稿：**没有「候选图 / 点击采纳」环节** —— 显示哪张就用哪张，
 * 导出导的就是当前显示的这张（`selectedImageId`）。同一分镜生成了多张时：
 * 悬停主图出现左右切换箭头，切到哪张立即生效；右下角删除，带确认弹窗。
 */
import { computed, ref } from 'vue'
import { ChevronLeft, ChevronRight, ImageIcon, LoaderCircle, Trash2, Wand2 } from 'lucide-vue-next'
import ConfirmDialog from '@comic/components/ConfirmDialog.vue'
import ImageContextMenu from '@comic/components/common/ImageContextMenu.vue'
import { useImageContextMenu } from '@comic/composables/useImageContextMenu'
import { toFastDisplayImageUrl } from '@/shared/image/imageUrl'
import type { LongProjectPanelArtwork, LongProjectStoryboardPanel } from '@comic/types'

const props = defineProps<{
  panel: LongProjectStoryboardPanel
  artwork?: LongProjectPanelArtwork
  isGenerating?: boolean
  /** 本镜已绑定的资产项数（`assetBindings.length`，与右栏「已绑定 N 项资产」同口径）。 */
  assetCount?: number
}>()

defineEmits<{
  /** 切换成图：参数为方向（-1 上一张 / 1 下一张），落库由父级处理。 */
  (e: 'switch-image', direction: -1 | 1): void
  /** 删除当前显示的成图（确认弹窗已在本组件内通过）。 */
  (e: 'delete-image'): void
  /** 打开「单图调整」弹窗（AI 调整 + 自由编辑）。 */
  (e: 'edit-image'): void
  (e: 'preview', payload: { images: string[]; index: number }): void
  /** 打开「本镜资产」弹层（补绑 / 换状态 / 移除），写库由父级处理。 */
  (e: 'open-assets'): void
}>()

/** 本镜全部生成图（按生成顺序）。 */
const images = computed(() => props.artwork?.generatedImageIds ?? [])

/** 当前显示的下标：以 selectedImageId 定位，悬空（被删/未选）时回落第一张。 */
const currentIndex = computed(() => {
  const list = images.value
  if (!list.length) return 0
  const index = props.artwork?.selectedImageId ? list.indexOf(props.artwork.selectedImageId) : -1
  return index >= 0 ? index : 0
})

const currentImage = computed(() => images.value[currentIndex.value])
/**
 * 交给 `<img>` 的地址：内联 dataURL 换成缓存的 blob URL（见 toFastDisplayImageUrl）。
 * 分镜成图单张 3~11MB，直接用 dataURL 的话每切一次都要重新解析+主线程解码，切图会明显发涩。
 */
const displayImage = computed(() => toFastDisplayImageUrl(currentImage.value))

/** 右键菜单：复制到剪贴板 / 下载（与预览弹窗同一套行为）。 */
const { menuVisible, menuX, menuY, openImageMenu, copyImage, downloadImage } = useImageContextMenu()

/** 下载文件名：分镜序号 + 图序号（扩展名由主进程按真实格式补）。 */
const downloadFilename = computed(() => `分镜${props.panel.order}_${currentIndex.value + 1}`)

/** 删除确认弹窗（本组件内确认后上抛 delete-image）。 */
const deleteConfirmVisible = ref(false)
</script>
