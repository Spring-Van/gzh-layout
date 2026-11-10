<template>
  <!-- 和标注工具条同一套视觉（w-8 竖排）：两个模式切来切去时左边不该换一副长相 -->
  <div class="flex w-8 flex-col items-center gap-0.5 rounded-lg border border-white/10 bg-black/60 p-0.5 backdrop-blur">
    <!-- 素材类工具：点了就往图上放东西，右边跟着出现对应的设置面板 -->
    <button
      v-for="item in tools"
      :key="item.id"
      type="button"
      class="flex h-7 w-7 items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-30"
      :class="active === item.id ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'"
      :title="item.title"
      :disabled="disabled"
      @click="emit('pick', item.id)"
    >
      <component :is="item.icon" :size="14" />
    </button>

    <span class="my-0.5 h-px w-4 bg-white/15" />

    <button
      type="button"
      class="flex h-7 w-7 items-center justify-center rounded-md text-white/60 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
      title="撤销（Ctrl+Z）"
      :disabled="disabled || !canUndo"
      @click="emit('undo')"
    >
      <Undo2 :size="14" />
    </button>
    <button
      type="button"
      class="flex h-7 w-7 items-center justify-center rounded-md text-white/60 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
      title="重做（Ctrl+Shift+Z）"
      :disabled="disabled || !canRedo"
      @click="emit('redo')"
    >
      <Redo2 :size="14" />
    </button>
    <button
      type="button"
      class="flex h-7 w-7 items-center justify-center rounded-md text-white/60 transition-colors hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-30"
      title="删除选中（Delete）"
      :disabled="disabled || !hasSelection"
      @click="emit('delete-selected')"
    >
      <Trash2 :size="14" />
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 自由编辑工具条：竖排一列，贴在图片左侧。
 *
 * 只发事件、不持有状态（和 AnnotateToolbar 同一个理由：切图 / 切模式时父级要能一键收回，
 * 组件自己记一份就会出现「父级说清了、按钮还亮着」）。`active` 由父级的 `editPanel` 决定。
 */
import { Redo2, Smile, Trash2, Type, Undo2 } from 'lucide-vue-next'

export type EditToolId = 'text' | 'sticker'

defineProps<{
  /** 当前展开的素材面板：只有「贴纸」这种切换型才有激活态，文字是一次性动作。 */
  active: EditToolId | null
  canUndo: boolean
  canRedo: boolean
  hasSelection: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{
  (e: 'pick', id: EditToolId): void
  (e: 'undo'): void
  (e: 'redo'): void
  (e: 'delete-selected'): void
}>()

const tools = [
  { id: 'text' as const, icon: Type, title: '文字：点一下就在图上放一段可编辑文字，右侧改字号 / 颜色' },
  { id: 'sticker' as const, icon: Smile, title: '贴纸：内置符号与「我的贴纸」，右侧选一个贴上' },
]
</script>
