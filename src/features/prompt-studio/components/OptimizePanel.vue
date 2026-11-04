<template>
  <div class="flex min-h-0 flex-1 flex-col p-3">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface">
      <div
        v-if="lastResult || error"
        class="max-h-[45%] shrink-0 space-y-3 overflow-y-auto border-b border-border-subtle px-4 py-3"
      >
        <div v-if="lastResult" class="rounded-lg border border-border-subtle bg-elevated px-3 py-2">
          <p class="text-xs text-text-primary">诊断完成 · {{ lastResult.changes.length }} 处可应用改动</p>
          <p v-if="lastResult.diagnosis.length" class="mt-1 text-[10px] text-text-muted">
            主要问题：{{ lastResult.diagnosis[0].issue }}
          </p>
          <p class="mt-1 text-[11px] text-text-muted">在右侧查看逐条改动，确认后点「应用并保存」。</p>
        </div>

        <p v-if="error" class="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-400">
          {{ error }}
        </p>
      </div>

      <div class="flex min-h-0 flex-1 flex-col p-3">
        <div class="mb-1.5 flex shrink-0 items-center gap-1.5">
          <Sparkles class="h-3.5 w-3.5 text-accent" />
          <p class="text-xs font-medium text-text-primary">说说这条提示词哪里不好用</p>
          <span class="ml-auto truncate text-[10px]" :class="hasSource ? 'text-text-muted' : 'text-amber-400'">
            {{ hasSource ? `优化对象 ${source.length} 字` : '未选正文，粘贴内容将作为优化对象' }}
          </span>
        </div>

        <div v-if="attachments.length" class="mb-1.5 flex shrink-0 flex-wrap gap-1">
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
          v-model="feedback"
          class="min-h-[80px] w-full flex-1 resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2.5 text-sm leading-relaxed text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
          :placeholder="inputPlaceholder"
          @keydown.enter.ctrl.prevent="handleOptimize"
        />

        <div class="mt-2 flex shrink-0 items-center gap-1.5">
          <button
            class="flex items-center gap-1 rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary transition-colors hover:text-text-primary"
            title="上传失败样例或参考资料"
            @click="pickFiles"
          >
            <Paperclip class="h-3.5 w-3.5" />
            上传
          </button>
          <input ref="fileInput" type="file" multiple class="hidden" accept=".txt,.md,.markdown,.json,.csv,.yaml,.yml,.xml,.html,.log,.prompt" @change="handleFiles" />

          <div class="ml-1 flex items-center gap-0.5 rounded-md border border-border-subtle p-0.5">
            <button
              v-for="option in strengths"
              :key="option.value"
              class="rounded px-1.5 py-0.5 text-[10px] transition-colors"
              :class="
                strength === option.value
                  ? 'bg-cyan-500/10 text-accent'
                  : 'text-text-muted hover:text-text-primary'
              "
              @click="strength = option.value"
            >
              {{ option.label }}
            </button>
          </div>

          <button
            class="ml-auto flex shrink-0 items-center gap-1 rounded-md bg-accent-gradient px-3 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            :disabled="!canSend"
            title="Ctrl + Enter 发送"
            @click="handleOptimize"
          >
            {{ busy ? '分析中…' : '发送' }}
            <Send class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 优化面板（AI 输入式）：右侧正文是被优化对象，这里只填反馈与附件。
 * 发送后给出诊断与逐条改动，应用时在右侧保存为新版本。
 */
import { computed, ref } from 'vue'
import { Paperclip, Send, Sparkles } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { optimizePrompt } from '../services/promptStudioService'
import type { OptimizeStrength } from '../rules'
import type { OptimizePayload, PromptOptimizeResult } from '../types'

interface Attachment {
  name: string
  content: string
}

const MAX_FILES = 3
const MAX_FILE_BYTES = 100 * 1024

const props = defineProps<{ source: string }>()
const emit = defineEmits<{ result: [payload: OptimizePayload]; busy: [value: boolean] }>()

const store = usePromptStudioStore()
const model = computed(() => store.selectedModel)

const feedback = ref('')
const attachments = ref<Attachment[]>([])
const fileInput = ref<HTMLInputElement | null>(null)
const strength = ref<OptimizeStrength>('light')
const busy = ref(false)
const error = ref('')
const lastResult = ref<PromptOptimizeResult | null>(null)

const strengths: Array<{ value: OptimizeStrength; label: string }> = [
  { value: 'light', label: '轻修' },
  { value: 'rebuild', label: '重构' },
]

const hasSource = computed(() => Boolean(props.source.trim()))

const canSend = computed(
  () =>
    Boolean(model.value) &&
    (hasSource.value
      ? Boolean(feedback.value.trim() || attachments.value.length)
      : Boolean(feedback.value.trim())) &&
    !busy.value,
)

/** 输入框提示：右侧没有正文时，把粘贴内容直接当成待优化提示词 */
const inputPlaceholder = computed(() =>
  hasSource.value
    ? '例如：输出总是超过 300 字；不应该编造数据；语气太正式。\n也可以上传失败样例或参考资料。'
    : '右侧没有正文时，可以直接把要优化的提示词粘贴在这里。\n也可以再写一段你的优化要求。',
)

const attachmentContext = computed(() =>
  attachments.value.map(file => `【附件：${file.name}】\n${file.content}`).join('\n\n'),
)

function pickFiles(): void {
  fileInput.value?.click()
}

/** 读取文本类附件并做数量/大小限制 */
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

/** 调用优化规则，结果交给右侧渲染 */
async function handleOptimize(): Promise<void> {
  if (!canSend.value || !model.value) return
  const pasted = feedback.value.trim()
  // 右侧没有正文时，把输入框内容当作待优化提示词，避免「粘贴了却发不出去」
  const source = hasSource.value ? props.source : pasted
  const message = hasSource.value
    ? [pasted, attachmentContext.value].filter(Boolean).join('\n\n')
    : [
        '请把这段内容当作待优化提示词，直接给出改写后的完整提示词；补齐角色、约束、执行步骤和输出格式，不要保留无效的口语化表达。',
        attachmentContext.value,
      ]
        .filter(Boolean)
        .join('\n\n')
  busy.value = true
  emit('busy', true)
  error.value = ''
  lastResult.value = null
  try {
    const response = await optimizePrompt(model.value, source, message, strength.value, store.rules)
    if (!response.success) {
      error.value = response.error
      return
    }
    lastResult.value = response.data
    emit('result', {
      source,
      result: response.data,
      note: `优化：${pasted.slice(0, 40) || '补充附件'}`,
    })
  } finally {
    busy.value = false
    emit('busy', false)
  }
}

/** 从会话恢复：回填输入框与上次诊断结果，不触发重新分析 */
function restore(feedbackText: string, result: PromptOptimizeResult | null): void {
  feedback.value = feedbackText
  lastResult.value = result
  attachments.value = []
  error.value = ''
  busy.value = false
}

defineExpose({ feedback, busy, restore })
</script>
