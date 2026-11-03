<template>
  <div class="flex min-h-0 flex-1 flex-col p-3">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface">
      <!-- 对话记录：只保留聊天气泡，生成产物统一在右侧页签 -->
      <div ref="listRef" class="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        <div v-if="!messages.length" class="flex h-full flex-col items-center justify-center gap-1.5 text-center">
          <Sparkles class="h-5 w-5 text-accent" />
          <p class="text-xs font-medium text-text-primary">先说说你想生成什么提示词</p>
          <p class="max-w-[280px] text-[11px] leading-relaxed text-text-muted">
            我会先问清楚需求，再在右侧分步生成：需求报告 → 关键指令 → 初稿 → 优化建议 → 最终稿。
          </p>
        </div>

        <template v-for="message in messages" :key="message.id">
          <div v-if="message.role === 'user'" class="flex justify-end">
            <div class="max-w-[88%]">
              <div class="whitespace-pre-wrap rounded-lg bg-cyan-500/10 px-3 py-2 text-xs leading-5 text-text-primary">
                {{ message.text }}
              </div>
              <p v-if="message.files" class="mt-1 text-right text-[10px] text-text-muted">附 {{ message.files }} 个文件</p>
            </div>
          </div>

          <div v-else class="flex justify-start">
            <div class="max-w-[92%] space-y-1">
              <details
                v-if="message.reasoning"
                class="rounded-md border border-border-subtle bg-app-bg px-2 py-1"
              >
                <summary class="cursor-pointer select-none text-[10px] text-text-muted">思考过程</summary>
                <p
                  class="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-[10px] leading-4 text-text-muted"
                >
                  {{ message.reasoning }}
                </p>
              </details>

              <div
                v-if="visibleText(message.text) || message.streaming"
                class="whitespace-pre-wrap rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-xs leading-5 text-text-secondary"
              >
                <span v-if="message.streaming && !visibleText(message.text)" class="animate-pulse text-text-muted">
                  正在思考…
                </span>
                <template v-else>{{ visibleText(message.text) }}</template>
              </div>
            </div>
          </div>
        </template>

        <div v-if="stageHint" class="flex justify-start">
          <div class="rounded-lg border border-border-subtle bg-elevated px-3 py-2 text-[11px] text-text-muted">
            {{ stageHint }}<span class="animate-pulse">…</span>
          </div>
        </div>

        <p v-if="error" class="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-400">
          {{ error }}
        </p>
      </div>

      <!-- 底部输入区：上传 + 多行输入 + 直接生成 + 发送 -->
      <div class="shrink-0 border-t border-border-subtle bg-surface p-3">
        <div v-if="attachments.length" class="mb-1.5 flex flex-wrap gap-1">
          <span
            v-for="(file, index) in attachments"
            :key="file.name + index"
            class="flex items-center gap-1 rounded border border-border-subtle bg-elevated px-1.5 py-0.5 text-[10px] text-text-secondary"
          >
            {{ file.name }}
            <button class="text-text-muted hover:text-rose-400" title="移除" @click="attachments.splice(index, 1)">
              ×
            </button>
          </span>
        </div>

        <textarea
          v-model="draft"
          rows="3"
          class="w-full resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-sm leading-relaxed text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none disabled:opacity-60"
          :placeholder="placeholder"
          :disabled="busy"
          @keydown.enter.ctrl.prevent="handleSend"
        />

        <div class="mt-2 flex items-center gap-1.5">
          <button
            class="flex items-center gap-1 rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
            title="上传文本类参考资料"
            :disabled="busy"
            @click="pickFiles"
          >
            <Paperclip class="h-3.5 w-3.5" />
            上传
          </button>
          <input
            ref="fileInput"
            type="file"
            multiple
            class="hidden"
            accept=".txt,.md,.markdown,.json,.csv,.yaml,.yml,.xml,.html,.log,.prompt"
            @change="handleFiles"
          />

          <span v-if="!model" class="truncate text-[10px] text-amber-400">未配置文本模型</span>
          <span v-else class="truncate text-[10px] text-text-muted">{{ hint }}</span>

          <button
            v-if="canForceGenerate"
            class="ml-auto shrink-0 rounded-md border border-border-subtle px-2 py-1 text-[10px] text-text-secondary transition-colors hover:text-text-primary"
            title="不再追问，直接进入生成流程"
            @click="runPipeline"
          >
            直接生成
          </button>
          <button
            class="flex shrink-0 items-center gap-1 rounded-md bg-accent-gradient px-3 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            :class="canForceGenerate ? '' : 'ml-auto'"
            :disabled="!canSend"
            @click="handleSend"
          >
            {{ sendLabel }}
            <Send class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 从零生成面板（左侧对话）：
 * 1. 引导对话：AI 按提问计划追问，自己判断信息是否足够（[[READY]] 收尾，8 轮仅作安全上限）；
 * 2. 生成流程：需求报告 → 关键指令 → 初稿 → 优化建议 → 最终稿，产物全部输出到右侧页签；
 * 3. 右侧每个阶段都可以单独编辑、重新生成，再由用户决定是否继续下一步。
 */
import { computed, nextTick, ref } from 'vue'
import { Paperclip, Send, Sparkles } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import {
  applyAdvice,
  buildRequirementReport,
  extractDirectives,
  generateAdvice,
  generateDraftPrompt,
  guideTurn,
  READY_MARKER,
} from '../services/promptStudioService'
import type { LlmMessage } from '@/modules/comic/services/llmService'
import type {
  GenerateStageKey,
  GenerateStages,
  RequirementAnalysis,
  ResultStageKey,
} from '../types'

interface Attachment {
  name: string
  content: string
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** 仅用户消息：本轮携带的附件数量 */
  files?: number
  /** 仅助手消息：思维链 */
  reasoning?: string
  /** 助手消息正在流式输出 */
  streaming?: boolean
}

type Phase = 'idle' | 'guiding' | 'reporting' | 'thinking' | 'drafting' | 'advising' | 'generating'

const MAX_FILES = 3
const MAX_FILE_BYTES = 100 * 1024
/** 安全上限：正常情况下由 AI 自己判断信息是否够了 */
const MAX_ROUNDS = 8

const props = defineProps<{
  /** 生成流程的中间产物，右侧页签与这里共用同一份数据 */
  stages: GenerateStages
}>()

const emit = defineEmits<{
  reset: []
  append: [chunk: string]
  settled: [content: string]
  analysis: [analysis: RequirementAnalysis]
  'reset-stages': []
}>()

const store = usePromptStudioStore()
const model = computed(() => store.selectedModel)

const listRef = ref<HTMLDivElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const messages = ref<ChatMessage[]>([])
const attachments = ref<Attachment[]>([])
const draft = ref('')
const phase = ref<Phase>('idle')
const error = ref('')
const completed = ref(false)
/** 已发出的用户消息轮次（含首条需求） */
const round = ref(0)
let seq = 0

const busy = computed(() => phase.value !== 'idle')
const canSend = computed(() => Boolean(model.value) && Boolean(draft.value.trim()) && !busy.value)
const canForceGenerate = computed(
  () =>
    Boolean(model.value) &&
    !busy.value &&
    !completed.value &&
    messages.value.some(item => item.role === 'user'),
)
const sendLabel = computed(() => {
  if (phase.value === 'guiding') return '思考中…'
  if (phase.value === 'reporting') return '整理报告…'
  if (phase.value === 'thinking') return '提炼指令…'
  if (phase.value === 'drafting') return '生成初稿…'
  if (phase.value === 'advising') return '诊断中…'
  if (phase.value === 'generating') return '定稿中…'
  return '发送'
})
const stageHint = computed(() => {
  if (phase.value === 'reporting') return '右侧正在生成需求报告'
  if (phase.value === 'thinking') return '右侧正在提炼关键指令'
  if (phase.value === 'drafting') return '右侧正在生成提示词初稿'
  if (phase.value === 'advising') return '右侧正在诊断初稿'
  if (phase.value === 'generating') return '右侧正在应用建议，生成最终提示词'
  return ''
})
const placeholder = computed(() =>
  completed.value
    ? '已生成到右侧，继续输入就是新的一轮需求。'
    : messages.value.length
      ? '回答上面的问题，Ctrl + Enter 发送'
      : '例如：帮我把产品介绍改写成小红书风格，控制在 200 字以内。',
)
const hint = computed(() =>
  attachments.value.length
    ? '附件会作为补充上下文'
    : `由 AI 判断信息是否足够，最多 ${MAX_ROUNDS} 轮`,
)

/** 附件拼成一段补充上下文 */
const attachmentContext = computed(() =>
  attachments.value.map(file => `【附件：${file.name}】\n${file.content}`).join('\n\n'),
)

/** 对话记录：转成「用户：…」「助手：…」的纯文本 */
const transcript = computed(() =>
  messages.value
    .filter(item => item.text.trim())
    .map(item => `${item.role === 'user' ? '用户' : '助手'}：${item.text}`)
    .join('\n'),
)

/** 去掉流式输出里的 [[READY]] 标记（含尚未输出完整的前缀） */
function visibleText(text: string): string {
  if (!text) return ''
  let out = text.split(READY_MARKER).join('')
  const index = out.lastIndexOf('[')
  if (index !== -1 && READY_MARKER.startsWith(out.slice(index))) out = out.slice(0, index)
  return out.trim()
}

/** 需求报告：渲染成可编辑的 Markdown 文本 */
function reportText(report: RequirementAnalysis): string {
  const card = report.card
  const lines = [
    '# 需求报告',
    '',
    '## 目标',
    card.goal || '（未确认）',
    '',
    '## 交付形态',
    card.deliverable || '（未确认）',
    '',
    '## 使用对象',
    card.audience || '（未确认）',
    '',
    '## 需要提供',
    ...(card.inputs.length ? card.inputs.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 硬性要求',
    ...(card.constraints.length ? card.constraints.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 输出格式',
    ...(card.outputContract.length ? card.outputContract.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 质量标准',
    ...(card.qualityBar.length ? card.qualityBar.map(item => `- ${item}`) : ['- 未确认']),
    '',
    '## 待确认',
    ...(card.unknowns.length ? card.unknowns.map(item => `- ${item.field}：${item.impact}`) : ['- 无']),
    '',
    '## 已做假设',
    ...(card.assumptions.length ? card.assumptions.map(item => `- ${item}`) : ['- 无']),
  ]
  return lines.join('\n')
}

let scrollScheduled = false

/** 合并流式刷新，避免每个 token 都触发一次滚动 */
function scheduleScroll(): void {
  if (scrollScheduled) return
  scrollScheduled = true
  nextTick(() => {
    scrollScheduled = false
    const list = listRef.value
    if (list) list.scrollTop = list.scrollHeight
  })
}

function pushMessage(message: Omit<ChatMessage, 'id'>): ChatMessage {
  messages.value.push({ id: `m${seq++}`, ...message })
  scheduleScroll()
  return messages.value[messages.value.length - 1]
}

function removeMessage(target: ChatMessage): void {
  messages.value = messages.value.filter(item => item.id !== target.id)
}

function rollbackLastUser(): string | null {
  const last = messages.value.at(-1)
  if (!last || last.role !== 'user') return null
  messages.value.pop()
  return last.text
}

/** 新对话：清空消息与右侧阶段数据，回到首条需求状态 */
function resetConversation(): void {
  messages.value = []
  completed.value = false
  round.value = 0
  error.value = ''
  emit('reset-stages')
}

function pickFiles(): void {
  fileInput.value?.click()
}

/** 读取文本类附件；超过数量或大小直接忽略并提示 */
async function handleFiles(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  if (!files.length) return
  error.value = ''
  for (const file of files) {
    if (attachments.value.length >= MAX_FILES) {
      error.value = `最多上传 ${MAX_FILES} 个文件`
      break
    }
    if (file.size > MAX_FILE_BYTES) {
      error.value = `「${file.name}」超过 100KB，已跳过`
      continue
    }
    try {
      attachments.value.push({ name: file.name, content: await file.text() })
    } catch {
      error.value = `「${file.name}」读取失败`
    }
  }
}

/** 发送：每轮都按真实对话消息调用引导规则 */
async function handleSend(): Promise<void> {
  if (!canSend.value || !model.value) return
  const text = draft.value.trim()
  if (completed.value) resetConversation()
  draft.value = ''
  error.value = ''
  pushMessage({ role: 'user', text, files: attachments.value.length || undefined })
  round.value += 1
  await requestGuide(round.value)
}

/** 一轮引导：流式写入气泡；AI 自己判断够了就进入生成流程 */
async function requestGuide(currentRound: number): Promise<void> {
  if (!model.value) return
  phase.value = 'guiding'
  const bubble = pushMessage({ role: 'assistant', text: '', streaming: true })
  const history: LlmMessage[] = messages.value
    .filter(item => item.text.trim())
    .map(item => ({ role: item.role, content: item.text }))
  try {
    const turn = await guideTurn(model.value, history, store.rules, attachmentContext.value, currentRound, {
      onChunk: chunk => {
        bubble.text += chunk
        scheduleScroll()
      },
      onReasoning: chunk => {
        bubble.reasoning = (bubble.reasoning ?? '') + chunk
        scheduleScroll()
      },
    })
    if (!turn.success) {
      removeMessage(bubble)
      error.value = turn.error
      restore(rollbackLastUser())
      return
    }
    bubble.streaming = false
    bubble.text = turn.data.message
    if (turn.data.reasoning) bubble.reasoning = turn.data.reasoning
    if (turn.data.done) {
      pushMessage({ role: 'assistant', text: '需求已明确，正在右侧按「需求报告 → 关键指令 → 初稿 → 优化建议 → 最终稿」生成。' })
      await runPipeline()
    }
  } finally {
    phase.value = 'idle'
  }
}

/** 需求报告：重新整理对话为 Markdown 报告 */
async function runReport(): Promise<boolean> {
  const current = model.value
  if (!current) return false
  phase.value = 'reporting'
  props.stages.status.report = 'running'
  error.value = ''
  try {
    const result = await buildRequirementReport(current, transcript.value, store.rules, attachmentContext.value)
    if (!result.success) {
      error.value = result.error
      props.stages.status.report = 'error'
      return false
    }
    props.stages.analysis = result.data
    emit('analysis', result.data)
    props.stages.report = reportText(result.data)
    props.stages.status.report = 'done'
    return true
  } finally {
    phase.value = 'idle'
  }
}

/** 关键指令：基于右侧当前报告（含用户手动修改）提炼 */
async function runDirectives(): Promise<boolean> {
  const current = model.value
  if (!current) return false
  if (!props.stages.report.trim()) {
    error.value = '请先生成需求报告'
    return false
  }
  phase.value = 'thinking'
  props.stages.status.directives = 'running'
  error.value = ''
  try {
    const result = await extractDirectives(current, props.stages.report, store.rules, attachmentContext.value)
    if (!result.success) {
      error.value = result.error
      props.stages.status.directives = 'error'
      return false
    }
    props.stages.directives = result.data
    props.stages.status.directives = 'done'
    return true
  } finally {
    phase.value = 'idle'
  }
}

/** 初稿：按需求类型套用专业模板，流式写入右侧 */
async function runDraft(): Promise<boolean> {
  const current = model.value
  if (!current) return false
  if (!props.stages.directives.length) {
    error.value = '需要先完成关键指令'
    return false
  }
  phase.value = 'drafting'
  props.stages.status.draft = 'running'
  props.stages.draft = ''
  error.value = ''
  try {
    const result = await generateDraftPrompt(
      current,
      props.stages.analysis?.frameworkKey ?? 'generic',
      props.stages.report,
      props.stages.directives,
      store.rules,
      chunk => {
        props.stages.draft += chunk
      },
      attachmentContext.value,
    )
    if (!result.success) {
      error.value = result.error
      props.stages.status.draft = 'error'
      return false
    }
    props.stages.draft = result.data
    props.stages.status.draft = 'done'
    return true
  } finally {
    phase.value = 'idle'
  }
}

/** 优化建议：诊断右侧当前初稿（含用户手动修改） */
async function runAdvice(): Promise<boolean> {
  const current = model.value
  if (!current) return false
  if (!props.stages.draft.trim()) {
    error.value = '请先生成提示词初稿'
    return false
  }
  phase.value = 'advising'
  props.stages.status.advice = 'running'
  error.value = ''
  try {
    const result = await generateAdvice(current, props.stages.draft, store.rules)
    if (!result.success) {
      error.value = result.error
      props.stages.status.advice = 'error'
      return false
    }
    props.stages.advice = result.data
    props.stages.status.advice = 'done'
    return true
  } finally {
    phase.value = 'idle'
  }
}

/** 最终稿：把建议应用到初稿，流式写入右侧正文 */
async function runFinal(): Promise<boolean> {
  const current = model.value
  if (!current) return false
  if (!props.stages.draft.trim() || !props.stages.advice.length) {
    error.value = '请先生成初稿和优化建议'
    return false
  }
  phase.value = 'generating'
  props.stages.status.final = 'running'
  error.value = ''
  let streamingStarted = false
  try {
    const result = await applyAdvice(current, props.stages.draft, props.stages.advice, store.rules, chunk => {
      if (!streamingStarted) {
        // 有实际输出后才清空右侧，避免中途失败把已有内容清掉
        emit('reset')
        streamingStarted = true
      }
      emit('append', chunk)
    })
    if (!result.success) {
      error.value = result.error
      props.stages.status.final = 'error'
      return false
    }
    emit('settled', result.data)
    props.stages.status.final = 'done'
    completed.value = true
    attachments.value = []
    pushMessage({ role: 'assistant', text: '已生成最终提示词，右侧可以直接编辑、试跑或保存为新版本。' })
    return true
  } finally {
    phase.value = 'idle'
  }
}

/** 全流程：任一步失败就停在那一步，右侧可以单独重试 */
async function runPipeline(): Promise<void> {
  if (!(await runReport())) return
  if (!(await runDirectives())) return
  if (!(await runDraft())) return
  if (!(await runAdvice())) return
  await runFinal()
}

const RUNNERS: Record<GenerateStageKey, () => Promise<boolean>> = {
  report: runReport,
  directives: runDirectives,
  draft: runDraft,
  advice: runAdvice,
}

/** 右侧页签点击「重新生成」：只重跑当前阶段（最终稿也能重跑），保留上游已编辑的内容 */
async function regenerateStage(key: ResultStageKey): Promise<void> {
  if (busy.value) return
  if (key === 'final') {
    await runFinal()
    return
  }
  await RUNNERS[key]()
}

/** 右侧页签点击「下一步」：只推进一个阶段，由用户决定何时继续 */
async function continueStage(key: GenerateStageKey): Promise<void> {
  if (busy.value) return
  if (key === 'report') await runDirectives()
  else if (key === 'directives') await runDraft()
  else if (key === 'draft') await runAdvice()
  else if (key === 'advice') await runFinal()
}

/** 失败回滚：把用户刚发的内容放回输入框，方便直接重试 */
function restore(text: string | null): void {
  if (!text) return
  draft.value = text
}

defineExpose({ regenerateStage, continueStage })
</script>
