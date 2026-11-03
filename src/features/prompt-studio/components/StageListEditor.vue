<template>
  <div class="min-h-0 flex-1 overflow-y-auto bg-app-bg px-3 py-3">
    <div v-if="!items.length && !running" class="text-[11px] text-text-muted">还没有内容，生成后可在这里增删改。</div>

    <div v-else class="space-y-2">
      <div v-for="(item, index) in items" :key="index" class="flex items-start gap-2">
        <span class="mt-1.5 w-4 shrink-0 text-right text-[10px] text-text-muted">{{ index + 1 }}</span>
        <textarea
          :value="item"
          rows="2"
          class="min-h-0 flex-1 resize-none rounded-md border border-border-subtle bg-surface px-2 py-1.5 text-[11px] leading-5 text-text-primary focus:border-cyan-500/50 focus:outline-none disabled:opacity-60"
          spellcheck="false"
          :disabled="running"
          @input="updateOne(index, $event)"
        />
        <button
          class="mt-1 rounded p-0.5 text-text-muted transition-colors hover:text-rose-400 disabled:opacity-40"
          title="删除这一条"
          :disabled="running"
          @click="removeOne(index)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <button
      class="mt-2 flex items-center gap-1 rounded-md border border-dashed border-border-subtle px-2 py-1 text-[10px] text-text-muted transition-colors hover:text-text-primary disabled:opacity-40"
      :disabled="running"
      @click="addOne"
    >
      <Plus class="h-3 w-3" />
      添加一条
    </button>
  </div>
</template>

<script setup lang="ts">
/** 可增删改的指令 / 建议列表，编辑结果通过 update:items 交回父级 */
import { Plus, X } from 'lucide-vue-next'

const props = defineProps<{
  items: string[]
  running: boolean
}>()

const emit = defineEmits<{
  'update:items': [value: string[]]
}>()

/** 改写单条（保持数组引用不变，避免输入时丢焦点） */
function updateOne(index: number, event: Event): void {
  const value = (event.target as HTMLTextAreaElement).value
  const next = [...props.items]
  next[index] = value
  emit('update:items', next)
}

function removeOne(index: number): void {
  emit('update:items', props.items.filter((_, i) => i !== index))
}

function addOne(): void {
  emit('update:items', [...props.items, ''])
}
</script>
