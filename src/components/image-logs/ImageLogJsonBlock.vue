<!--
  可折叠 JSON 展示块：请求体 / 响应体 / 整条日志都用它。
  内容在写入日志时已完成脱敏与限长，这里只负责展示与复制。
-->
<template>
  <div class="rounded-lg border border-border-subtle overflow-hidden">
    <div class="flex items-center justify-between gap-2 bg-elevated px-3 py-1.5">
      <button
        class="flex min-w-0 items-center gap-1.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary"
        @click="expanded = !expanded"
      >
        <ChevronRight
          class="h-3 w-3 shrink-0 transition-transform"
          :class="expanded ? 'rotate-90' : ''"
        />
        <span class="truncate">{{ label }}</span>
        <span class="shrink-0 text-text-muted">{{ text.length }} 字符</span>
      </button>
      <button
        v-if="text"
        class="shrink-0 text-[11px] text-accent transition-colors hover:underline"
        @click="copy"
      >
        {{ copied ? '已复制' : '复制' }}
      </button>
    </div>
    <pre
      v-if="expanded"
      class="custom-scrollbar max-h-72 overflow-auto bg-input-bg px-3 py-2 text-[11px] leading-5 text-text-secondary whitespace-pre-wrap break-all"
    >{{ text }}</pre>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronRight } from 'lucide-vue-next'

defineOptions({ name: 'ImageLogJsonBlock' })

const props = withDefaults(defineProps<{
  value: unknown
  label?: string
  /** 默认是否展开（单个往来里的小 JSON 可以直接展开） */
  defaultExpanded?: boolean
}>(), {
  label: 'JSON',
  defaultExpanded: false,
})

const expanded = ref(props.defaultExpanded)
const copied = ref(false)

const text = computed(() => {
  const value = props.value
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
})

const copy = async () => {
  if (!text.value) return
  try {
    await navigator.clipboard.writeText(text.value)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1500)
  } catch {
    copied.value = false
  }
}
</script>
