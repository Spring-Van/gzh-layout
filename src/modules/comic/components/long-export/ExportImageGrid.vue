<template>
  <div class="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface">
    <div class="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
      <span class="min-w-0 truncate text-xs font-medium text-text-secondary">
        成图预览
        <span v-if="chapterName" class="ml-1.5 text-[10px] font-normal text-text-muted">{{ chapterName }}</span>
      </span>
      <div class="flex min-w-0 items-center gap-1.5 overflow-hidden">
        <span
          v-for="badge in effectSummary"
          :key="badge"
          class="shrink-0 whitespace-nowrap rounded bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-400"
        >{{ badge }}</span>
        <span v-if="!effectSummary.length" class="truncate text-[10px] text-text-muted">未启用任何处理，导出即原图</span>
      </div>
    </div>

    <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
      <div v-if="!items.length && !cover" class="flex h-full flex-col items-center justify-center gap-2 text-text-muted">
        <ImageIcon :size="30" class="opacity-40" />
        <p class="text-xs">这一章还没有已采纳的成图</p>
        <p class="text-[11px]">回到分镜页生成并采纳图片后，这里会出现可导出的成图</p>
        <button
          class="mt-1 rounded-lg border border-cyan-500/40 px-2.5 py-1 text-[11px] text-cyan-400 transition-colors hover:bg-cyan-500/10"
          @click="emit('back-to-storyboard')"
        >去分镜页生成</button>
      </div>

      <div v-else class="grid gap-2" style="grid-template-columns: repeat(auto-fill, minmax(132px, 1fr))">
        <!-- 封面：始终第一张，不参与选中与页码 -->
        <button
          v-if="cover"
          class="group relative overflow-hidden rounded-lg border-2 border-cyan-500/50 bg-elevated text-left"
          title="编辑封面"
          @click="emit('edit-cover')"
        >
          <div class="aspect-[3/4] w-full overflow-hidden">
            <img :src="cover.imageUrl" alt="封面" class="h-full w-full object-cover" draggable="false" />
          </div>
          <span class="absolute left-1.5 top-1.5 rounded bg-cyan-500 px-1.5 py-0.5 text-[10px] font-medium text-white">封面</span>
          <div class="absolute inset-x-1.5 bottom-1.5 opacity-0 transition-opacity group-hover:opacity-100">
            <span class="xp-thumb-btn w-full">编辑封面</span>
          </div>
        </button>
        <button
          v-else
          class="flex aspect-[3/4] w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border-default text-text-muted transition-colors hover:border-cyan-500/50 hover:text-cyan-400"
          @click="emit('make-cover')"
        >
          <Plus :size="18" />
          <span class="text-[10px]">制作封面</span>
        </button>

        <div
          v-for="item in items"
          :key="item.panelId"
          class="group relative cursor-pointer overflow-hidden rounded-lg border-2 bg-elevated transition-[border-color,box-shadow]"
          :class="selectedIds.has(item.panelId)
            ? 'border-cyan-500/70 shadow-md shadow-cyan-500/10'
            : 'border-border-subtle hover:border-border-default'"
          @click="emit('toggle', item.panelId)"
        >
          <div class="aspect-[3/4] w-full overflow-hidden">
            <img
              :src="item.imageUrl"
              :alt="item.pageNumber ? `第${item.pageNumber}页` : '成图'"
              class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
              loading="lazy"
              decoding="async"
              draggable="false"
            />
          </div>

          <!-- 页码（跟随选中顺序，取消选中就不显示） -->
          <div
            v-if="item.pageNumber !== null"
            class="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white"
          >P{{ item.pageNumber }}</div>
          <div
            v-else
            class="absolute left-1.5 top-1.5 rounded bg-black/45 px-1.5 py-0.5 text-[10px] text-white/70"
          >未选</div>

          <!-- 选中标记 -->
          <div
            class="absolute right-1.5 top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 transition-[background-color,border-color,opacity]"
            :class="selectedIds.has(item.panelId)
              ? 'border-cyan-500 bg-cyan-500'
              : 'border-white/40 bg-black/40 opacity-0 group-hover:opacity-100'"
          >
            <Check v-if="selectedIds.has(item.panelId)" :size="10" :stroke-width="3.5" class="text-white" />
          </div>

          <!-- 悬浮操作：看大图 / 看处理效果 -->
          <div class="absolute inset-x-1.5 bottom-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
            <button class="xp-thumb-btn" title="放大查看" @click.stop="emit('zoom', item)">
              <Maximize2 :size="11" />
            </button>
            <button class="xp-thumb-btn flex-1 gap-1" title="按当前设置预览处理效果" @click.stop="emit('preview', item)">
              <Sparkles :size="11" />看效果
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Check, ImageIcon, Maximize2, Plus, Sparkles } from 'lucide-vue-next'

export interface ExportGridItem {
  panelId: string
  imageUrl: string
  /** 页码（未选中时 null） */
  pageNumber: number | null
}

defineProps<{
  items: ExportGridItem[]
  selectedIds: Set<string>
  /** 启用了哪些处理（顶部小标签） */
  effectSummary: string[]
  /** 当前章节名（标题右侧小字） */
  chapterName: string
  /** 当前章节的封面（有值显示缩略图，没有显示「制作封面」卡片） */
  cover?: { imageUrl: string; ratio: string } | null
}>()

const emit = defineEmits<{
  (e: 'toggle', panelId: string): void
  (e: 'zoom', item: ExportGridItem): void
  (e: 'preview', item: ExportGridItem): void
  (e: 'back-to-storyboard'): void
  (e: 'make-cover'): void
  (e: 'edit-cover'): void
}>()
</script>

<style scoped>
.xp-thumb-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 20px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10px;
  color: #fff;
  background: rgba(0, 0, 0, 0.62);
  transition: background 0.15s;
}
.xp-thumb-btn:hover {
  background: rgba(0, 0, 0, 0.82);
}
</style>
