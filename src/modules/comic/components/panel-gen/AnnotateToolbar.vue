<template>
  <!-- 竖排：舞台左上角一列。横排会吃掉画面顶部一整条，竖排只占 32px 宽 -->
  <div class="flex w-8 flex-col items-center gap-0.5 rounded-lg border border-white/10 bg-black/60 p-0.5 backdrop-blur">
    <!-- 工具：选择 / 画笔 / 矩形 / 椭圆 / 箭头 / 文字 / 评论标记 -->
    <button
      v-for="item in tools"
      :key="item.id"
      type="button"
      class="flex h-7 w-7 items-center justify-center rounded-md transition-colors"
      :class="modelValue === item.id ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'"
      :title="item.title"
      :disabled="disabled"
      @click="emit('update:modelValue', item.id)"
    >
      <component :is="item.icon" :size="14" />
    </button>

    <span class="my-0.5 h-px w-4 bg-white/15" />

    <!-- 颜色 -->
    <div class="relative">
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-white/10 disabled:opacity-30"
        :disabled="disabled"
        title="标注颜色"
        @click="toggle('color')"
      >
        <span class="h-3.5 w-3.5 rounded-full ring-1 ring-white/40" :style="{ background: color }" />
      </button>
      <div v-if="open === 'color'" class="fixed inset-0 z-10" @click="open = null" />
      <div
        v-if="open === 'color'"
        class="absolute left-8 top-0 z-20 w-[186px] rounded-lg border border-white/10 bg-[#0f172a] p-2 shadow-xl"
      >
        <div class="grid grid-cols-8 gap-1">
          <button
            v-for="item in palette"
            :key="item.value"
            type="button"
            class="h-5 w-5 rounded-full ring-1 ring-inset ring-white/25 transition-transform hover:scale-110"
            :class="color.toLowerCase() === item.value ? 'ring-2 ring-cyan-400' : ''"
            :style="{ background: item.value }"
            :title="item.label"
            @click="pick(item.value)"
          />
        </div>
        <label class="mt-2 flex cursor-pointer items-center gap-1.5 rounded-md border border-white/10 px-1.5 py-1 text-[10px] text-white/60 hover:text-white">
          <span class="h-4 w-4 rounded-full ring-1 ring-white/30" :style="{ background: color }" />
          自定义颜色
          <input
            type="color"
            class="h-0 w-0 opacity-0"
            :value="color"
            @input="pick(($event.target as HTMLInputElement).value)"
          />
        </label>
      </div>
    </div>

    <!-- 粗细 -->
    <div class="relative">
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-white/10 disabled:opacity-30"
        :disabled="disabled"
        :title="`笔宽 ${size} 档`"
        @click="toggle('size')"
      >
        <span
          class="rounded-full bg-white/80"
          :style="{ width: `${4 + size}px`, height: `${4 + size}px` }"
        />
      </button>
      <div v-if="open === 'size'" class="fixed inset-0 z-10" @click="open = null" />
      <div
        v-if="open === 'size'"
        class="absolute left-8 top-0 z-20 w-[168px] rounded-lg border border-white/10 bg-[#0f172a] p-2 shadow-xl"
      >
        <div class="flex items-center justify-between text-[10px] text-white/55">
          <span>笔宽</span>
          <span>{{ size }} / 8</span>
        </div>
        <input
          class="mt-1.5 h-1 w-full accent-cyan-400"
          type="range"
          min="1"
          max="8"
          step="1"
          :value="size"
          @input="emit('update:size', Number(($event.target as HTMLInputElement).value))"
        />
        <div class="mt-1 flex items-center justify-between px-0.5">
          <span v-for="step in 8" :key="step" class="text-[9px]" :class="step === size ? 'text-cyan-300' : 'text-white/30'">·</span>
        </div>
      </div>
    </div>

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
      <X :size="14" />
    </button>
    <button
      type="button"
      class="flex h-7 w-7 items-center justify-center rounded-md text-white/60 transition-colors hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-30"
      title="清空全部标注"
      :disabled="disabled || !count"
      @click="emit('clear')"
    >
      <Trash2 :size="14" />
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 标注工具条：竖排一列 —— 工具 / 颜色 / 粗细 / 撤销重做 / 删除选中 / 清空。
 *
 * 只发事件、不持有绘制状态 —— 工具、颜色、粗细都由父级管：
 * 切图、换底图时父级要能一键收回工具态，工具条自己记一份就会出现「父级说切了、按钮还亮着」。
 * 唯一自持的是两个 popover 的开关（纯 UI 状态，不需要父级知道）。
 */
import { ref } from 'vue'
import {
  Brush, Circle, MessageSquare, MousePointer2, MoveUpRight, Redo2, Square, Trash2, Type, Undo2, X,
} from 'lucide-vue-next'
import type { AnnotateTool } from '@comic/utils/panelAnnotation'

const props = defineProps<{
  modelValue: AnnotateTool
  color: string
  size: number
  canUndo: boolean
  canRedo: boolean
  /** 已标注处数：0 时清空按钮不可点。 */
  count: number
  /** 当前是否有选中的对象（选择工具下才能删）。 */
  hasSelection?: boolean
  /** 当前显示的不是可标注的那张图（例如在看上一结果图）时整条禁用。 */
  disabled?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: AnnotateTool): void
  (e: 'update:color', value: string): void
  (e: 'update:size', value: number): void
  (e: 'undo'): void
  (e: 'redo'): void
  (e: 'clear'): void
  (e: 'delete-selected'): void
}>()

const tools = [
  { id: 'select' as const, icon: MousePointer2, title: '选择：拖动、缩放已标的对象（Delete 删除）' },
  { id: 'brush' as const, icon: Brush, title: '画笔：涂抹需要修改的位置' },
  { id: 'rect' as const, icon: Square, title: '矩形框选（画完自动切回选择，可直接拖动）' },
  { id: 'ellipse' as const, icon: Circle, title: '椭圆框选（画完自动切回选择，可直接拖动）' },
  { id: 'arrow' as const, icon: MoveUpRight, title: '箭头指向（画完自动切回选择，可直接拖动）' },
  { id: 'text' as const, icon: Type, title: '文字标注：点一下图上就能输入' },
  { id: 'pin' as const, icon: MessageSquare, title: '评论：点一下位置标评论①，就地写「这处改成什么」（唯一会进提示词的标注）' },
]

/** 高对比色板：浅色天空、深色衣服、红色招牌上都至少有一种能看清。 */
const palette = [
  { value: '#ff3b30', label: '红色' },
  { value: '#ff9500', label: '橙色' },
  { value: '#ffcc00', label: '黄色' },
  { value: '#34c759', label: '绿色' },
  { value: '#0ea5e9', label: '蓝色' },
  { value: '#a855f7', label: '紫色' },
  { value: '#ffffff', label: '白色' },
  { value: '#111111', label: '黑色' },
]

const open = ref<'color' | 'size' | null>(null)

function toggle(which: 'color' | 'size') {
  if (props.disabled) return
  open.value = open.value === which ? null : which
}

function pick(value: string) {
  emit('update:color', value)
}
</script>
