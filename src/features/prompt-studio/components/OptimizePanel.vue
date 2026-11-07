<template>
  <div class="flex min-h-0 flex-1 flex-col p-3">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface">
      <div v-if="error" class="shrink-0 border-b border-border-subtle px-4 py-3">
        <p class="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-400">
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

        <p v-if="isSourceEcho" class="mb-1.5 shrink-0 text-[10px] text-text-muted">
          已载入这版原文：直接发送即按通用最佳实践整体优化，也可以改成具体诉求。
        </p>

        <textarea
          v-model="feedback"
          class="min-h-[80px] w-full flex-1 resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2.5 text-sm leading-relaxed text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
          :placeholder="inputPlaceholder"
          @keydown="handleComposerKeydown"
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

          <button
            class="ml-auto flex shrink-0 items-center gap-1 rounded-md bg-accent-gradient px-3 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            :disabled="!canSend"
            title="Enter 发送，Shift + Enter 换行"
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
import type { OptimizePayload } from '../types'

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
const busy = ref(false)
const error = ref('')

const hasSource = computed(() => Boolean(props.source.trim()))
/** 输入框内容正好等于右侧原文：广场「载入工作台」的预填，直接发送即整体优化 */
const isSourceEcho = computed(() => hasSource.value && feedback.value.trim() === props.source.trim())

const canSend = computed(
  () =>
    Boolean(model.value) &&
    (hasSource.value
      ? Boolean(feedback.value.trim() || attachments.value.length)
      : Boolean(feedback.value.trim())) &&
    /** 只看本面板；宿主的 externalBusy（评分中）不再阻断发送，避免按钮被残留状态冻结 */
    !busy.value,
)

/** 输入框提示：右侧没有正文时，把粘贴内容直接当成待优化提示词 */
const inputPlaceholder = computed(() =>
  hasSource.value
    ? '例如：输出总是超过 300 字；不应该编造数据；语气太正式。\n也可以上传失败样例或参考资料。Enter 发送，Shift + Enter 换行。'
    : '右侧没有正文时，可以直接把要优化的提示词粘贴在这里。\n也可以再写一段你的优化要求。Enter 发送，Shift + Enter 换行。',
)

/** 输入框里就是原文本身（广场载入的预填）时，用这句当诉求，别把原文重复发一遍 */
const RAW_OPTIMIZE_REQUEST =
  '按通用最佳实践整体优化这条提示词：先看执行者在哪一步还得自己拿主意，把缺的判据补上；结构本身不成立时就整体重排，结构可用只改病灶。保持原意，不要新增角色设定。'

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
/**
 * 输入框键位：Enter 发送、Shift + Enter 换行。
 * 输入法组词中的 Enter 是选词（isComposing 或 keyCode 229），绝不能当成发送。
 */
function handleComposerKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  void handleOptimize()
}

async function handleOptimize(): Promise<void> {
  if (!canSend.value || !model.value) return
  const pasted = feedback.value.trim()
  // 右侧没有正文时，把输入框内容当作待优化提示词，避免「粘贴了却发不出去」
  const source = hasSource.value ? props.source : pasted
  /** 广场「载入工作台」会把原文预填进输入框；直接发送时不能再把原文当成一遍诉求 */
  const rawSourceSent = hasSource.value && pasted === props.source.trim()
  const message = hasSource.value
    ? [rawSourceSent ? RAW_OPTIMIZE_REQUEST : pasted, attachmentContext.value].filter(Boolean).join('\n\n')
    : [
        '请把这段内容当作待优化提示词，直接给出改写后的完整提示词；补齐目标、完成定义、约束、执行步骤、输出与验收，不要保留无效的口语化表达，也不要新增角色设定。',
        attachmentContext.value,
      ]
        .filter(Boolean)
        .join('\n\n')
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    const response = await optimizePrompt(model.value, source, message, store.rules)
    if (!response.success) {
      error.value = response.error
      return
    }
    emit('result', {
      source,
      result: response.data,
      note: rawSourceSent ? '载入原文后整体优化' : `优化：${pasted.slice(0, 40) || '补充附件'}`,
    })
  } finally {
    busy.value = false
    emit('busy', false)
  }
}

/** 从会话恢复：回填输入框，不触发重新分析 */
function restore(feedbackText: string): void {
  feedback.value = feedbackText
  attachments.value = []
  error.value = ''
  busy.value = false
}

defineExpose({ feedback, busy, restore })
</script>
