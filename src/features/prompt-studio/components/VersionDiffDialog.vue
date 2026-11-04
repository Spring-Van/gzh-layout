<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section class="flex max-h-[min(760px,calc(100vh-3rem))] w-[min(860px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white dark:bg-[#111827] shadow-2xl">
      <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-3">
        <div>
          <h2 class="text-sm font-semibold text-text-primary">版本对比</h2>
          <p class="mt-0.5 text-[11px] text-text-muted">
            {{ beforeLabel }} → {{ afterLabel }} · 新增 {{ summary.added }} 行 / 删除 {{ summary.removed }} 行
          </p>
        </div>
        <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="emit('close')">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="min-h-0 flex-1 overflow-auto px-4 py-3">
        <div class="overflow-hidden rounded-lg border border-border-subtle">
          <div
            v-for="(line, index) in lines"
            :key="index"
            class="flex items-start gap-2 px-3 py-0.5 font-mono text-[12px] leading-5"
            :class="
              line.type === 'add'
                ? 'bg-emerald-500/10 text-emerald-300'
                : line.type === 'remove'
                  ? 'bg-rose-500/10 text-rose-300'
                  : 'text-text-secondary'
            "
          >
            <span class="w-4 shrink-0 select-none text-text-muted">
              {{ line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ' }}
            </span>
            <span class="whitespace-pre-wrap">{{ line.text || ' ' }}</span>
          </div>
        </div>
      </div>

      <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-3">
        <span class="text-[11px] text-text-muted">行级对比；折叠段落时可能展开显示</span>
        <button
          class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
          @click="emit('close')"
        >
          关闭
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/** 版本对比：行级 diff，绿色新增、红色删除 */
import { computed } from 'vue'
import { diffPromptLines, summarizeDiff } from '../services/promptDiff'

const props = defineProps<{
  beforeContent: string
  afterContent: string
  beforeLabel: string
  afterLabel: string
}>()

const emit = defineEmits<{ close: [] }>()

const lines = computed(() => diffPromptLines(props.beforeContent, props.afterContent))
const summary = computed(() => summarizeDiff(lines.value))
</script>
