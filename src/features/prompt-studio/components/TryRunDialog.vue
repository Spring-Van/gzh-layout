<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section class="flex h-[min(720px,calc(100vh-3rem))] w-[min(640px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white dark:bg-[#111827] shadow-2xl">
      <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-3">
        <div>
          <h2 class="text-sm font-semibold text-text-primary">试跑</h2>
          <p class="mt-0.5 text-[11px] text-text-muted">用当前正文当系统提示词，调用真实模型看输出</p>
        </div>
        <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="emit('close')">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>
      <TryRunPanel
        class="min-h-0 flex-1"
        :content="content"
        :project-id="projectId"
        :version-id="versionId"
        @adopt-version="emit('adopt-version', $event)"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
/** 试跑弹窗：复用试跑面板，避免在右侧结果区堆叠控件 */
import TryRunPanel from './TryRunPanel.vue'

defineProps<{
  content: string
  projectId?: string
  versionId?: string
}>()

const emit = defineEmits<{
  close: []
  /** 采用某条试跑对应的版本 */
  'adopt-version': [versionId: string]
}>()
</script>
