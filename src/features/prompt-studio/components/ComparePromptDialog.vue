<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section
      class="flex h-[min(820px,calc(100vh-3rem))] w-[min(1240px,calc(100vw-3rem))] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-2xl dark:bg-[#111827]"
    >
      <header class="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-5 py-3">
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
        <span v-if="!models.length" class="text-[10px] text-text-muted">未选择模型</span>
        <span class="ml-auto text-[10px] text-text-muted">
          两份共 {{ totalChars }} 字 · 用户消息 {{ user.length }} 字
        </span>
      </div>

      <!-- 两份分开摆：同一个变量值分别渲染进各自正文，发送时是两次调用 -->
      <div class="grid min-h-0 flex-1 grid-cols-2 gap-2 px-4 py-2">
        <article
          v-for="pane in panes"
          :key="pane.side"
          class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border-subtle"
        >
          <header class="flex shrink-0 items-center gap-1.5 border-b border-border-subtle px-2 py-1">
            <span class="shrink-0 rounded border border-cyan-500/40 bg-cyan-500/10 px-1 text-[10px] font-medium text-accent">
              {{ pane.label }}
            </span>
            <span class="min-w-0 flex-1 truncate text-[10px] text-text-secondary" :title="pane.note">{{ pane.note }}</span>
            <span class="shrink-0 text-[10px] tabular-nums text-text-muted">{{ pane.system.length }} 字</span>
            <button
              class="shrink-0 rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-accent disabled:opacity-40"
              :disabled="!canRun || busy"
              :title="paneRunTitle(pane.label)"
              @click="emit('run', pane.side)"
            >
              只跑这份
            </button>
          </header>
          <pre
            class="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-5 text-text-primary"
          >{{ pane.system }}</pre>
        </article>
      </div>

      <div class="shrink-0 border-t border-border-subtle px-4 py-2">
        <p class="pb-1 text-[10px] text-text-muted">用户消息（两栏共用同一句，每次调用都发它）</p>
        <pre
          class="max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border-subtle bg-black/[0.03] px-3 py-2 font-mono text-[11px] leading-5 text-text-primary dark:bg-white/5"
        >{{ user }}</pre>
      </div>

      <footer class="flex shrink-0 flex-wrap items-center gap-2 border-t border-border-subtle px-5 py-3">
        <button
          class="rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary"
          @click="copyAll"
        >
          {{ copyState || '复制两份' }}
        </button>
        <span class="min-w-0 flex-1 truncate text-[10px] text-text-muted">{{ runHint }}</span>
        <button
          class="rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary"
          @click="emit('close')"
        >
          关闭
        </button>
        <button
          class="rounded-md bg-accent-gradient px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="!canRun || busy"
          :title="runAllTitle"
          @click="emit('runAll')"
        >
          {{ busy ? '生成中…' : '开始试跑' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * 版本对比的发送内容预览：两份正文摊开摆。
 * 版本对比里同一份变量值要分别渲染进两版，发送时是两次调用，
 * 所以这里不做成单栏 tab，而是并排显示，避免误以为只发一份。
 */
import { computed, ref } from 'vue'

type SideKey = 'left' | 'right'

const props = withDefaults(defineProps<{
  /** 两栏要发送的内容：标签、这版的状态说明、渲染后的系统提示词 */
  panes: Array<{ side: SideKey; label: string; note: string; system: string }>
  /** 两栏共用的用户消息 */
  user: string
  /** 本次使用的模型名 */
  models: string[]
  /** 顶部说明：变量填了 / 没填 / 两份各自有没有变量 */
  note: string
  /** 能不能发起调用（项目已保存 + 模型可用） */
  canRun: boolean
  /** 任意一栏正在生成 */
  busy?: boolean
  title?: string
}>(), {
  busy: false,
  title: '两个版本要发送的提示词',
})

const emit = defineEmits<{
  close: []
  /** 只跑某一栏 */
  run: [side: SideKey]
  /** 两栏同时各跑一次 */
  runAll: []
}>()

const totalChars = computed(() => props.panes.reduce((sum, pane) => sum + pane.system.length, 0))

const runHint = computed(() =>
  props.busy
    ? '正在生成，等这一轮结束'
    : `两份同时发出，共 2 次并发请求（同一模型、同一测试输入）`,
)

const runAllTitle = computed(() => {
  if (props.busy) return '正在生成，等这一轮结束'
  if (!props.canRun) return '该项目未保存或没有可用模型'
  return '关掉预览，两份同时各跑一次'
})

function paneRunTitle(label: string): string {
  if (props.busy) return '正在生成，等这一轮结束'
  if (!props.canRun) return '该项目未保存或没有可用模型'
  return `只用 ${label} 跑一次`
}

const copyState = ref('')

/** 复制成「模型 + 两份系统提示词 + 共用用户消息」，方便贴给别人复现 */
async function copyAll(): Promise<void> {
  const blocks = [`【模型】${props.models.join('、') || '（未选择）'}`]
  for (const pane of props.panes) {
    blocks.push('', `【${pane.label} · 系统提示词】`, pane.system)
  }
  blocks.push('', '【用户消息】', props.user)
  try {
    await navigator.clipboard.writeText(blocks.join('\n'))
    copyState.value = '已复制'
  } catch {
    copyState.value = '复制失败'
  }
  window.setTimeout(() => {
    copyState.value = ''
  }, 1500)
}
</script>
