<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section
      class="flex h-[min(680px,calc(100vh-3rem))] w-[min(760px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-2xl dark:bg-[#111827]"
    >
      <header class="flex shrink-0 items-start justify-between border-b border-border-subtle px-5 py-3">
        <div class="min-w-0">
          <h2 class="text-sm font-semibold text-text-primary">{{ title }}</h2>
          <p class="mt-0.5 text-[11px] leading-4 text-text-muted">{{ note }}</p>
        </div>
        <button class="shrink-0 rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="emit('close')">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-subtle px-5 py-1.5">
        <span
          v-for="name in models"
          :key="name"
          class="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary"
        >
          {{ name }}
        </span>
        <span v-if="!models.length" class="text-[10px] text-text-muted">未勾选模型</span>
        <span class="ml-auto text-[10px] text-text-muted">
          系统 {{ system.length }} 字 · 用户消息 {{ user.length }} 字
        </span>
      </div>

      <div class="flex min-h-0 flex-1 flex-col gap-1.5 px-5 py-3">
        <p class="shrink-0 text-[10px] text-text-muted">系统提示词</p>
        <pre
          class="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border-subtle bg-black/[0.03] px-3 py-2 font-mono text-[11px] leading-5 text-text-primary dark:bg-white/5"
        >{{ system }}</pre>

        <p class="shrink-0 pt-1 text-[10px] text-text-muted">{{ userLabel }}</p>
        <pre
          class="shrink-0 whitespace-pre-wrap break-words rounded-md border border-border-subtle bg-black/[0.03] px-3 py-2 font-mono text-[11px] leading-5 text-text-primary dark:bg-white/5"
        >{{ user }}</pre>
      </div>

      <footer class="flex shrink-0 items-center gap-2 border-t border-border-subtle px-5 py-3">
        <button
          class="rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary"
          @click="copyAll"
        >
          {{ copyState || '复制全文' }}
        </button>
        <button
          class="ml-auto rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary"
          @click="emit('close')"
        >
          关闭
        </button>
        <button
          class="rounded-md bg-accent-gradient px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="!canRun || busy"
          :title="runTitle"
          @click="emit('run')"
        >
          {{ busy ? '生成中…' : runLabel }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * 试跑发送内容预览：把「真正发给模型的东西」摊开——系统提示词 + 固定的用户消息。
 * 变量填过值时，系统提示词是渲染后的文本（值只存在于本次发送，正文占位符没动）。
 */
import { computed, ref } from 'vue'

const props = withDefaults(defineProps<{
  /** 系统提示词：正文，或填完变量后的渲染结果 */
  system: string
  /** 固定的用户消息 */
  user: string
  /** 本次会调用的模型名 */
  models: string[]
  /** 顶部说明：变量填了 / 没填 / 本来就没有 */
  note: string
  /** 主按钮文案：单模型「开始试跑」/ 多模型「对比试跑」 */
  runLabel: string
  /** 能不能直接从这里发起试跑（有正文、勾了模型、没有在跑） */
  canRun: boolean
  busy?: boolean
  /** 标题：试跑面板用默认，版本对比用「V3 发送的提示词」 */
  title?: string
  /** 用户消息那行的标题：试跑固定，对比里可能是手填的测试输入 */
  userLabel?: string
}>(), {
  busy: false,
  title: '本次试跑发送的提示词',
  userLabel: '用户消息（固定，只有这一句）',
})

const emit = defineEmits<{
  close: []
  /** 底部主按钮：关掉弹窗并发起试跑 */
  run: []
}>()

/** 禁用时说明原因，避免用户以为按钮坏了 */
const runTitle = computed(() => {
  if (props.busy) return '正在生成，等这一轮结束'
  if (!props.canRun) return '当前没有可试跑的正文或模型'
  return '关掉弹窗并按这份提示词开始试跑'
})

const copyState = ref('')

/** 复制成「模型 + 系统 + 用户」的整段文本，方便贴给别人复现 */
async function copyAll(): Promise<void> {
  const text = [
    `【模型】${props.models.join('、') || '（未勾选）'}`,
    '',
    '【系统提示词】',
    props.system,
    '',
    '【用户消息】',
    props.user,
  ].join('\n')
  try {
    await navigator.clipboard.writeText(text)
    copyState.value = '已复制'
  } catch {
    copyState.value = '复制失败'
  }
  window.setTimeout(() => {
    copyState.value = ''
  }, 1500)
}
</script>
