<template>
  <Teleport to="body">
    <div v-if="visible" class="fixed inset-0 flex items-center justify-center bg-black/60 p-5" :class="zIndexClass" @click.self="close">
      <section class="flex h-[min(720px,calc(100vh-3rem))] w-[min(860px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
        <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h2 class="text-base font-semibold text-text-primary">{{ title }}</h2>
            <p class="mt-1 text-xs text-text-muted">把外部 AI 生成的结果粘贴进来，与内置大模型走相同的解析与存储流程。</p>
          </div>
          <button class="icon-button" title="关闭" @click="close"><X :size="18" /></button>
        </header>

        <div class="min-h-0 flex-1 p-5">
          <textarea
            class="custom-scrollbar h-full w-full resize-none rounded-md border border-border-subtle bg-app-bg p-4 font-mono text-xs leading-6 text-text-primary outline-none focus:border-cyan-500/50"
            v-model="content"
            :placeholder="placeholder"
            aria-label="粘贴导入内容"
            @paste="handlePaste"
            @input="handleInput"
          />
        </div>

        <!-- 解析预览结果（仅带 parse 的环节） -->
        <div v-if="removedThinking" class="shrink-0 border-t border-amber-400/30 bg-amber-500/10 px-5 py-2.5 text-xs text-amber-300">
          检测到外部 AI 思考内容，已自动移除；下面将按清理后的正文解析和导入。
        </div>
        <div v-if="parseError" class="shrink-0 border-t border-red-400/30 bg-red-500/10 px-5 py-2.5 text-xs text-red-500">
          {{ parseError }}
        </div>
        <div v-else-if="preview && preview.length" class="shrink-0 border-t border-border-subtle bg-app-bg px-5 py-2.5">
          <p class="mb-1.5 text-xs font-medium text-text-primary">{{ previewTitle }}：</p>
          <ul class="custom-scrollbar max-h-32 space-y-0.5 overflow-y-auto">
            <li v-for="(item, index) in preview" :key="index" class="flex items-center gap-2 text-xs text-text-secondary">
              <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-cyan-500/15 text-[10px] text-cyan-400">{{ index + 1 }}</span>
              <span class="truncate">{{ item }}</span>
            </li>
          </ul>
        </div>

        <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-3">
          <p class="text-xs text-text-muted">{{ content.length.toLocaleString() }} 个字符</p>
          <div class="flex items-center gap-3">
            <button v-if="parse" class="secondary-button h-9 px-3 text-xs" :disabled="!content.trim() || parsing" @click="runParse"><LoaderCircle v-if="parsing" :size="14" class="animate-spin" />{{ parsing ? '解析中…' : '解析预览' }}</button>
            <button class="secondary-button h-9 px-3 text-xs" @click="close">取消</button>
            <button
              class="primary-button h-9 px-4 text-xs"
              :disabled="!canConfirm || busy"
              @click="confirm"
            ><LoaderCircle v-if="busy" :size="15" class="animate-spin" />{{ busy ? '导入中…' : parse ? '确认导入' : '保存' }}<ArrowRight v-if="!busy" :size="15" /></button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 手动导入结果弹窗：外部 AI 代跑工作流的结果写回入口。
 * 两类形态：
 * - 无 parse（原文分析/漫画剧本）：粘贴后直接「保存」。
 * - 有 parse（分镜/资产提取）：先「解析预览」展示结构化摘要，解析失败红字提示且不可确认导入。
 * 确认后 emit('confirm', content) 由调用方走落库逻辑（与 LLM 路径共用）。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowRight, X } from 'lucide-vue-next'
import { sanitizeExternalAiResult } from '@comic/services/manualImportService'
import { insertTextAtSelection, stripScriptLineContinuation } from '@comic/utils/scriptParagraphs'

const props = withDefaults(defineProps<{
  visible: boolean
  title: string
  placeholder?: string
  /** 可选解析函数：返回标题与摘要列表；失败抛错（消息展示为红字）。 */
  parse?: (content: string) => { title: string; items: string[] }
  /** 弹层层级：默认 z-50；在更高层容器（如资产全屏抽屉 z-[101]）内打开时需传入更高层级。 */
  zIndexClass?: string
  /** 落库进行中：确认按钮转圈禁用，避免「点了没反应」的观感。 */
  busy?: boolean
  /**
   * 粘贴时清掉行尾续行符（**仅剧本**开启）。
   *
   * 有些模型把「一行一个语义单元」写成 Markdown 硬换行，每行末尾补一个反斜杠；
   * 它在聊天窗口里不可见，粘进来才现形。在粘贴这一步就清掉，用户立刻看到干净的正文，
   * 不必等保存后才发现。原文分析是 Markdown（保留自身语法）、资产与画面描述是 JSON
   * （反斜杠是转义符，绝不能动），所以不能默认开。
   */
  stripLineContinuation?: boolean
}>(), {
  zIndexClass: 'z-50',
  busy: false,
  stripLineContinuation: false,
})

const emit = defineEmits<{
  (e: 'confirm', content: string): void
  (e: 'close'): void
}>()

const content = ref('')
const parseError = ref('')
const preview = ref<string[]>([])
const previewTitle = ref('')
const removedThinking = ref(false)

/** 解析预览标题（解析函数通过抛错前暂存，或由调用方通过 parse 返回值约定——这里用通用「解析结果」）。 */
const canConfirm = computed(() => {
  if (!content.value.trim()) return false
  // 带解析的环节：必须成功解析出至少 1 项才可导入
  if (props.parse) return !parseError.value && preview.value.length > 0
  return true
})

watch(() => props.visible, (visible) => {
  if (visible) {
    content.value = ''
    parseError.value = ''
    preview.value = []
    removedThinking.value = false
  }
})

/**
 * 粘贴时先清洗，再让浏览器插入。
 *
 * 为什么在 `paste` 这一层而不是只靠 `@input`：`@input` 触发时内容已经进了 textarea，
 * 只能整体回写 value —— 在文本中间插入时光标会被甩到末尾。这里直接改要插入的片段，
 * 光标位置自然保持住；而且用户粘完立刻看到清洗结果，不用等点「保存」。
 */
function handlePaste(event: ClipboardEvent) {
  if (!props.stripLineContinuation) return
  const pasted = event.clipboardData?.getData('text')
  if (!pasted || !pasted.includes('\\')) return
  const cleaned = stripScriptLineContinuation(pasted)
  if (cleaned === pasted) return
  event.preventDefault()
  const target = event.target as HTMLTextAreaElement
  const start = target.selectionStart ?? content.value.length
  const end = target.selectionEnd ?? start
  const inserted = insertTextAtSelection(content.value, cleaned, start, end)
  content.value = inserted.text
  parseError.value = ''
  preview.value = []
  void nextTick(() => {
    target.setSelectionRange(inserted.caret, inserted.caret)
  })
}

function handleInput(event: Event) {
  const raw = (event.target as HTMLTextAreaElement).value
  const sanitized = sanitizeExternalAiResult(raw)
  // 行尾续行符兜底：拖拽插入、输入法上屏等不走 paste 的路径也要清（仅剧本开启）
  const next = props.stripLineContinuation ? stripScriptLineContinuation(sanitized.content) : sanitized.content
  if (sanitized.removedThinking) removedThinking.value = true
  if (next === raw) return
  content.value = next
  parseError.value = ''
  preview.value = []
}

/** 解析预览：调用 parse 解析内容，成功则展示标题与摘要列表。
 *  先点亮「解析中…」再让出一帧，随后才跑解析（分镜很多时解析是秒级同步重活，直接跑会让按钮看起来没反应）。 */
const parsing = ref(false)

async function runParse() {
  const sanitized = sanitizeExternalAiResult(content.value)
  if (sanitized.removedThinking) {
    content.value = sanitized.content
    removedThinking.value = true
  }
  parseError.value = ''
  preview.value = []
  previewTitle.value = ''
  if (!props.parse || !content.value.trim()) return
  parsing.value = true
  await nextTick()
  try {
    const result = props.parse(content.value)
    previewTitle.value = result.title
    preview.value = result.items
  } catch (error) {
    parseError.value = error instanceof Error ? error.message : '解析失败，请检查内容格式。'
  } finally {
    parsing.value = false
  }
}

function confirm() {
  if (!canConfirm.value) return
  const sanitized = sanitizeExternalAiResult(content.value).content
  // 兜底：输入框里可能还留有未经 paste 路径进来的续行符
  emit('confirm', props.stripLineContinuation ? stripScriptLineContinuation(sanitized) : sanitized)
}

function close() {
  emit('close')
}
</script>

<style scoped>
.icon-button{display:flex;width:2rem;height:2rem;flex-shrink:0;align-items:center;justify-content:center;border-radius:.5rem;color:var(--text-secondary);transition:color .15s ease,background-color .15s ease}
.icon-button:hover{color:var(--text-primary);background:var(--bg-elevated)}
.primary-button{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;border-radius:.5rem;background:#06b6d4;font-weight:500;color:#020617;transition:background-color .15s ease}
.primary-button:hover{background:#22d3ee}
.primary-button:disabled{cursor:not-allowed;opacity:.4}
.secondary-button{display:inline-flex;align-items:center;gap:.4rem;border-radius:.5rem;border:1px solid var(--border-subtle);padding:.5rem .9rem;font-size:.75rem;color:var(--text-secondary);transition:color .15s ease,border-color .15s ease}
.secondary-button:hover{color:var(--text-primary);border-color:var(--border-strong)}
.secondary-button:disabled{cursor:not-allowed;opacity:.4}
</style>
