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
          <div v-if="message.role === 'user'" class="group flex justify-end">
            <div class="max-w-[88%]">
              <div class="whitespace-pre-wrap rounded-lg bg-cyan-500/10 px-3 py-2 text-xs leading-5 text-text-primary">
                {{ message.text }}
              </div>
              <p v-if="message.files" class="mt-1 text-right text-[10px] text-text-muted">附 {{ message.files }} 个文件</p>
              <div
                class="mt-1 flex justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
              >
                <button class="message-action" title="重新发送" :disabled="busy || externalBusy" @click="resendMessage(message)">
                  <Send class="h-3.5 w-3.5" />
                </button>
                <button class="message-action" title="编辑（填入输入框）" :disabled="busy || externalBusy" @click="editMessage(message)">
                  <Pencil class="h-3.5 w-3.5" />
                </button>
                <button class="message-action hover:text-rose-400" title="删除" :disabled="busy || externalBusy" @click="deleteMessage(message)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
                <button class="message-action" title="复制" @click="copyMessage(message)">
                  <Check v-if="copiedId === message.id" class="h-3.5 w-3.5 text-accent" />
                  <Copy v-else class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div v-else class="group flex justify-start">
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

              <div
                v-if="!message.streaming"
                class="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
              >
                <button class="message-action" title="重新生成" :disabled="busy || externalBusy" @click="regenerateMessage(message)">
                  <RefreshCw class="h-3.5 w-3.5" />
                </button>
                <button class="message-action" title="编辑（填入输入框）" :disabled="busy || externalBusy" @click="editMessage(message)">
                  <Pencil class="h-3.5 w-3.5" />
                </button>
                <button class="message-action hover:text-rose-400" title="删除" :disabled="busy || externalBusy" @click="deleteMessage(message)">
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
                <button class="message-action" title="复制" @click="copyMessage(message)">
                  <Check v-if="copiedId === message.id" class="h-3.5 w-3.5 text-accent" />
                  <Copy v-else class="h-3.5 w-3.5" />
                </button>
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

        <!--
          输入框永远不 disabled：能不能打字和能不能发送是两件事。
          生成中流式输出时照样可以起草下一条，发送由 canSend（含 !busy）与 handleSend 内部双重把守。
          历史上这里绑过 busy/externalBusy，busy 一旦残留就表现为「删除会话后所有输入框锁死」。
        -->
        <textarea
          ref="inputRef"
          v-model="draft"
          rows="3"
          class="w-full resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-sm leading-relaxed text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
          :placeholder="placeholder"
          @keydown="handleComposerKeydown"
        />

        <div class="mt-2 flex items-center gap-1.5">
          <button
            class="flex items-center gap-1 rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
            title="上传文本类参考资料"
            :disabled="busy || externalBusy"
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
import { Check, Copy, Paperclip, Pencil, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-vue-next'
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
import { buildReportText, unresolvedUnknowns } from '../services/requirementReport'
import type { LlmMessage } from '@/modules/comic/services/llmService'
import type {
  GenerateStageKey,
  GenerateStages,
  RequirementAnalysis,
  ResultStageKey,
  StudioChatMessage,
} from '../types'

interface Attachment {
  name: string
  content: string
}

/** 运行时消息在持久化结构上多一个流式标记 */
type ChatMessage = StudioChatMessage & { streaming?: boolean }

type Phase = 'idle' | 'guiding' | 'reporting' | 'thinking' | 'drafting' | 'advising' | 'generating'

const MAX_FILES = 3
const MAX_FILE_BYTES = 100 * 1024
/** 安全上限：正常情况下由 AI 自己判断信息是否够了 */
const MAX_ROUNDS = 8

const props = defineProps<{
  /** 生成流程的中间产物，右侧页签与这里共用同一份数据 */
  stages: GenerateStages
  /** 候选稿优化或评分中禁止发起新的生成 */
  externalBusy?: boolean
}>()

const emit = defineEmits<{
  /** 最终稿开始流式输出前触发；freshProject=true 表示全新流程，保存时应新建项目 */
  reset: [freshProject: boolean]
  append: [chunk: string]
  settled: [content: string]
  analysis: [analysis: RequirementAnalysis]
  /** 已完成的会话上发起的新一轮对话；宿主新开会话承接，旧会话原样保留 */
  newConversation: [payload: { text: string; files?: Attachment[] }]
}>()

const store = usePromptStudioStore()
const model = computed(() => store.selectedModel)

/** 本次修改意见，未填则不带 */
function stageOptions(feedback = '') {
  return { feedback: feedback.trim() || undefined }
}

const listRef = ref<HTMLDivElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const inputRef = ref<HTMLTextAreaElement | null>(null)
/** 刚复制成功的消息，短暂显示对勾 */
const copiedId = ref<string | null>(null)
let copiedTimer: number | undefined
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
/**
 * 「能打字 + 能发送」只看本面板自己有没有在跑（`busy`），
 * **不再叠加宿主的 `externalBusy`（评分/优化中）**：那条链路一旦残留，
 * 用户连输入框都点不进去、话也发不出去（实报过多次）。评分期间发新一轮是合法操作。
 */
const canSend = computed(() => Boolean(model.value) && Boolean(draft.value.trim()) && !busy.value)
const canForceGenerate = computed(
  () =>
    Boolean(model.value) &&
    !busy.value &&
    !completed.value &&
    !props.stages.awaitingAnswers &&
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
      ? '回答上面的问题，Enter 发送，Shift + Enter 换行'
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

/** 合并流式刷新，避免每个 token 都触发一次滚动 */
let scrollScheduled = false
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

/** 导出可持久化的会话消息（去掉流式状态，保留已有正文） */
function snapshotMessages(): StudioChatMessage[] {
  return messages.value
    .filter(item => item.text.trim())
    .map(({ id, role, text, files, reasoning }) => ({ id, role, text, files, reasoning }))
}

/** 从磁盘恢复对话：不做任何生成，只还原聊天记录与输入状态 */
function restoreMessages(items: StudioChatMessage[], wasCompleted: boolean): void {
  messages.value = items.map(item => ({ ...item }))
  seq = items.length
  completed.value = wasCompleted
  round.value = items.filter(item => item.role === 'user').length
  phase.value = 'idle'
  attachments.value = []
  draft.value = ''
  error.value = ''
  scheduleScroll()
}

/** 复制文本；Electron 下 clipboard API 不可用时退回 execCommand */
async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    if (!ok) throw new Error('copy failed')
  }
}

/** 复制消息正文 */
async function copyMessage(message: ChatMessage): Promise<void> {
  const text = message.text.trim()
  if (!text) return
  try {
    await writeClipboard(text)
    copiedId.value = message.id
    window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => {
      copiedId.value = null
    }, 1200)
  } catch {
    error.value = '复制失败，请手动选择文本'
  }
}

/** 编辑：把消息正文填回底部输入框，原消息保留 */
function editMessage(message: ChatMessage): void {
  draft.value = message.text
  void nextTick(() => inputRef.value?.focus())
}

/** 删除单条消息，不影响其他对话与右侧阶段 */
function deleteMessage(message: ChatMessage): void {
  if (busy.value || props.externalBusy) return
  messages.value = messages.value.filter(item => item.id !== message.id)
  round.value = messages.value.filter(item => item.role === 'user').length
  scheduleScroll()
}

/** 重发用户消息：截断其后的回复，重新走一遍引导 */
async function resendMessage(message: ChatMessage): Promise<void> {
  if (busy.value || props.externalBusy || !model.value || message.role !== 'user') return
  const index = messages.value.findIndex(item => item.id === message.id)
  if (index < 0) return
  messages.value = messages.value.slice(0, index + 1)
  completed.value = false
  error.value = ''
  round.value = messages.value.filter(item => item.role === 'user').length
  draft.value = ''
  await requestGuide(round.value)
}

/** 重新生成 AI 回复：保留上文，重新发起这一轮引导 */
async function regenerateMessage(message: ChatMessage): Promise<void> {
  if (busy.value || props.externalBusy || !model.value || message.role !== 'assistant') return
  const index = messages.value.findIndex(item => item.id === message.id)
  if (index < 0) return
  messages.value = messages.value.slice(0, index)
  completed.value = false
  error.value = ''
  round.value = messages.value.filter(item => item.role === 'user').length
  await requestGuide(round.value)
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
/**
 * 输入框键位：Enter 发送、Shift + Enter 换行。
 * 输入法组词中的 Enter 是选词（isComposing 或 keyCode 229），绝不能当成发送。
 */
function handleComposerKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  void handleSend()
}

async function handleSend(): Promise<void> {
  if (!canSend.value || !model.value) return
  const text = draft.value.trim()
  if (completed.value) {
    /**
     * 已完成的会话不再原地清空重开——那会把当前会话的对话与各阶段产物直接抹掉
     * （800ms 后的快照落盘覆盖同一条会话，无法恢复）。交给宿主新开一条会话承接，
     * 旧会话连同对话记录、右侧正文原样保留，可随时切回查看。
     */
    emit('newConversation', {
      text,
      files: attachments.value.length ? attachments.value.map(item => ({ ...item })) : undefined,
    })
    return
  }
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
      /**
       * 流程正停在「等口径」时，用户在对话里补的内容就是答复：
       * 重新整理一次报告把答复吸收进去，而不是从头再跑一遍全流程。
       */
      if (props.stages.awaitingAnswers) {
        if (!(await runReport())) return
        pauseForAnswers()
        return
      }
      pushMessage({ role: 'assistant', text: '需求已明确，正在右侧按「需求报告 → 关键指令 → 初稿 → 优化建议 → 最终稿」生成。' })
      await runPipeline()
    }
  } finally {
    phase.value = 'idle'
  }
}

/** 需求报告：重新整理对话为 Markdown 报告；feedback 仅用于本次重生成 */
async function runReport(feedback = ''): Promise<boolean> {
  const current = model.value
  if (!current) return false
  phase.value = 'reporting'
  props.stages.status.report = 'running'
  error.value = ''
  try {
    const result = await buildRequirementReport(
      current,
      transcript.value,
      store.rules,
      attachmentContext.value,
      stageOptions(feedback),
    )
    if (!result.success) {
      error.value = result.error
      props.stages.status.report = 'error'
      return false
    }
    props.stages.analysis = result.data
    emit('analysis', result.data)
    props.stages.report = buildReportText(result.data)
    /** 重新出报告等于重新提问，之前的答复不再作数 */
    props.stages.awaitingAnswers = false
    props.stages.status.report = 'done'
    return true
  } finally {
    phase.value = 'idle'
  }
}

/** 关键指令：基于右侧当前报告（含用户手动修改）提炼 */
async function runDirectives(feedback = ''): Promise<boolean> {
  const current = model.value
  if (!current) return false
  if (!props.stages.report.trim()) {
    error.value = '需要先完成需求报告'
    return false
  }
  phase.value = 'thinking'
  props.stages.status.directives = 'running'
  error.value = ''
  try {
    const result = await extractDirectives(
      current,
      props.stages.report,
      store.rules,
      attachmentContext.value,
      stageOptions(feedback),
    )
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
async function runDraft(feedback = ''): Promise<boolean> {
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
      stageOptions(feedback),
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
async function runAdvice(feedback = ''): Promise<boolean> {
  const current = model.value
  if (!current) return false
  if (!props.stages.draft.trim()) {
    error.value = '需要先生成提示词初稿'
    return false
  }
  phase.value = 'advising'
  props.stages.status.advice = 'running'
  error.value = ''
  try {
    const result = await generateAdvice(
      current,
      props.stages.draft,
      store.rules,
      stageOptions(feedback),
    )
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

/**
 * 最终稿：把建议应用到初稿，流式写入右侧正文。
 * @param feedback 本次修改意见，未填则不带
 * @param freshProject 全新流程（runPipeline）传 true：解除项目关联、保存时新建项目；
 *   单阶段重跑（重新生成/下一步/带反馈）保持 false：留在原项目，保存时追加版本
 */
async function runFinal(feedback = '', freshProject = false): Promise<boolean> {
  const current = model.value
  if (!current) return false
  if (!props.stages.draft.trim() || !props.stages.advice.length) {
    error.value = '需要先生成初稿和优化建议'
    return false
  }
  phase.value = 'generating'
  props.stages.status.final = 'running'
  error.value = ''
  let streamingStarted = false
  try {
    const result = await applyAdvice(
      current,
      props.stages.draft,
      props.stages.advice,
      store.rules,
      chunk => {
        if (!streamingStarted) {
          // 有实际输出后才清空右侧，避免中途失败把已有内容清掉
          emit('reset', freshProject)
          streamingStarted = true
        }
        emit('append', chunk)
      },
      stageOptions(feedback),
    )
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

/**
 * 标记「流程停在等口径」：只置位，不打扰对话（重新生成报告这类单人操作走这里）。
 * @returns 是否真的有待定条目
 */
function markAwaiting(): boolean {
  const pending = unresolvedUnknowns(props.stages.analysis)
  props.stages.awaitingAnswers = pending.length > 0
  return pending.length > 0
}

/**
 * 报告里有未确认口径时暂停：这些疑问必须由用户补一句或明确「用默认值」，
 * 否则会以「先向用户确认」的形式写进提示词正文，让产物无法一次执行完。
 * @returns 是否已经暂停
 */
function pauseForAnswers(): boolean {
  if (!markAwaiting()) return false
  const pending = unresolvedUnknowns(props.stages.analysis)
  pushMessage({
    role: 'assistant',
    text:
      `需求报告里有 ${pending.length} 项口径还没定：${pending.map(item => item.field).join('、')}。` +
      '在右侧逐条补充后继续；也可以在这里直接回一句，我会重新整理报告。' +
      '不想定就点「用建议默认值继续」，会按默认取值写进报告并标注为假设。',
  })
  return true
}

/** 报告之后的四个阶段；任一失败就停在那一步，右侧可单独重试 */
async function runDownstream(freshProject: boolean): Promise<void> {
  if (!(await runDirectives())) return
  if (!(await runDraft())) return
  if (!(await runAdvice())) return
  await runFinal('', freshProject)
}

/** 全流程：报告后先过口径确认，再逐阶段生成 */
async function runPipeline(): Promise<void> {
  if (!(await runReport())) return
  if (pauseForAnswers()) return
  await runDownstream(true)
}

/** 口径已回答（或已采用默认值）：继续后半段流程 */
async function continueAfterAnswers(): Promise<void> {
  if (busy.value || props.externalBusy) return
  if (!props.stages.report.trim()) {
    error.value = '需要先完成需求报告'
    return
  }
  props.stages.awaitingAnswers = false
  await runDownstream(true)
}

const RUNNERS: Record<GenerateStageKey, () => Promise<boolean>> = {
  report: runReport,
  directives: runDirectives,
  draft: runDraft,
  advice: runAdvice,
}

/** 右侧页签点击「重新生成」：只重跑当前阶段（最终稿也能重跑），保留上游已编辑的内容 */
async function regenerateStage(key: ResultStageKey): Promise<void> {
  if (busy.value || props.externalBusy) return
  if (key === 'final') {
    await runFinal()
    return
  }
  await RUNNERS[key]()
  /** 重出的报告同样可能有未定口径，标上让「下一步」先停一下 */
  if (key === 'report') markAwaiting()
}

/** 右侧页签点击「下一步」：只推进一个阶段，由用户决定何时继续 */
async function continueStage(key: GenerateStageKey): Promise<void> {
  if (busy.value || props.externalBusy) return
  /** 报告口径没确认就直接往下走，等于把疑问原样带进下游 */
  if (key === 'report' && props.stages.awaitingAnswers) {
    error.value = '先确认右侧的口径，或点「用建议默认值继续」'
    return
  }
  if (key === 'report') await runDirectives()
  else if (key === 'directives') await runDraft()
  else if (key === 'draft') await runAdvice()
  else if (key === 'advice') await runFinal()
}

/**
 * 带反馈重生成：当前阶段按意见重跑，再依次重跑下游阶段。
 * 下游已有内容会被覆盖，提交前由右侧弹窗向用户说明。
 */
async function regenerateWithFeedback(key: ResultStageKey, feedback: string): Promise<void> {
  if (busy.value || props.externalBusy) return
  const note = feedback.trim()
  if (!note) {
    await regenerateStage(key)
    return
  }
  if (key === 'final') {
    await runFinal(note)
    return
  }
  const chain: Record<GenerateStageKey, Array<() => Promise<boolean>>> = {
    report: [
      () => runReport(note),
      /** 重出的报告可能带来新的未定口径，先停下来别往下一路冲 */
      async () => !pauseForAnswers() && runDirectives(),
      () => runDraft(),
      () => runAdvice(),
      () => runFinal(),
    ],
    directives: [() => runDirectives(note), () => runDraft(), () => runAdvice(), () => runFinal()],
    draft: [() => runDraft(note), () => runAdvice(), () => runFinal()],
    advice: [() => runAdvice(note), () => runFinal()],
  }
  for (const step of chain[key]) {
    if (!(await step())) return
  }
}

/** 失败回滚：把用户刚发的内容放回输入框，方便直接重试 */
function restore(text: string | null, files?: Attachment[]): void {
  if (!text) return
  draft.value = text
  if (files?.length) attachments.value = [...files]
}

/** 宿主在新会话里代发这条消息：prefill 之后调用 */
function sendDraft(): void {
  void handleSend()
}

defineExpose({
  regenerateStage,
  continueStage,
  continueAfterAnswers,
  regenerateWithFeedback,
  snapshotMessages,
  restoreMessages,
  /** 预填对话输入框：设置页模板「去生成」时用它把模板内容放进底稿输入框 */
  restore,
  /** 宿主代发当前输入框内容（配合 newConversation 流程） */
  sendDraft,
  messages,
  completed,
  busy,
})
</script>

<style scoped>
.message-action {
  @apply rounded-md p-1 text-text-muted transition-colors hover:bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40;
}
</style>
