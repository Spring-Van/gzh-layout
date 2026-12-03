<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="modelValue" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-5" @click.self="handleClose">
        <section class="flex h-[min(700px,calc(100vh-3rem))] w-[min(880px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
          <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
            <div>
              <h2 class="text-base font-semibold text-text-primary">{{ isBatch ? '批量推导画面描述' : `推导分镜 ${panelOrder} 画面描述` }}</h2>
              <p class="mt-1 text-xs text-text-muted">
                {{ isBatch
                  ? (isChapter
                      ? `将本章 ${totalCount ?? 0} 个分镜一次性交给模型，整章输出同一个 JSON 代码块（覆盖已有描述）`
                      : `将依次推导 ${effectiveCount} 个分镜（一次只生成一条，前后分镜自动关联，覆盖已有描述）`)
                  : '一次只生成本分镜的画面描述，自动携带前文分镜上下文。' }}
              </p>
            </div>
            <button class="icon-button" title="关闭" @click="handleClose"><X :size="18" /></button>
          </header>

          <!-- 弹满剩余高度：输入框用 flex-1 撑到底部，不预留固定空白；
               上方多出元素（发送方式 / 未建模板提示）时输入框自动收缩，窗口过小则整体滚动 -->
          <div class="custom-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
            <!-- 发送方式：一次性发送（整章一次请求，默认）/ 逐条发送（每镜一次请求），两者的模板与变量不同 -->
            <div v-if="isBatch" class="mb-4 flex items-center gap-4">
              <span class="text-xs text-text-secondary">发送方式</span>
              <label class="flex cursor-pointer items-center gap-1.5 text-xs text-text-secondary">
                <input v-model="source" type="radio" value="chapter" class="h-3 w-3 accent-cyan-400" />
                一次性发送
              </label>
              <label class="flex cursor-pointer items-center gap-1.5 text-xs text-text-secondary">
                <input v-model="source" type="radio" value="per-panel" class="h-3 w-3 accent-cyan-400" />
                逐条发送
              </label>
            </div>

            <div class="grid grid-cols-2 gap-4">
              <label class="flex flex-col gap-1.5 text-xs text-text-secondary">
                LLM 模型
                <select v-model="modelId" class="h-9 w-full rounded-md border border-border-subtle bg-app-bg px-2.5 text-xs text-text-primary outline-none focus:border-cyan-500/50">
                  <option value="" disabled>选择模型</option>
                  <option v-for="model in llmModels" :key="model.id" :value="model.id">{{ model.name }}</option>
                </select>
              </label>
              <label class="flex flex-col gap-1.5 text-xs text-text-secondary">
                画面描述模板（{{ isChapter ? 'panel-prompt-chapter' : 'panel-prompt' }}）
                <select v-model="templateId" class="h-9 w-full rounded-md border border-border-subtle bg-app-bg px-2.5 text-xs text-text-primary outline-none focus:border-cyan-500/50">
                  <option value="" disabled>选择模板</option>
                  <option v-for="template in activeTemplates" :key="template.id" :value="template.id">{{ template.name }}</option>
                </select>
              </label>
            </div>

            <!-- 本环节没有内置模板：模板必须由用户自己建，这里给一键新建（内容 = 该类型的推荐模板） -->
            <div v-if="!activeTemplates.length" class="mt-3 rounded border border-border-subtle bg-app-bg px-3 py-2.5 text-xs text-text-muted">
              <p class="leading-relaxed">
                还没有{{ isChapter ? '「分镜画面描述（整章一次生成）」' : '「分镜画面描述」' }}模板。
                画面描述的拼法完全由模板决定，请新建一个（会填入推荐底稿，可随时在系统设置里改）。
              </p>
              <div class="mt-2 flex items-center gap-3">
                <button
                  type="button"
                  class="text-cyan-400 hover:text-cyan-300 disabled:opacity-50"
                  :disabled="creating"
                  @click="handleCreateTemplate"
                >{{ creating ? '创建中…' : '新建模板（填入推荐内容）' }}</button>
                <span class="text-[11px]">也可在系统设置 → 提示词模板 中创建，类型选 {{ isChapter ? 'panel-prompt-chapter' : 'panel-prompt' }}</span>
              </div>
            </div>

            <!-- 有模板但版本过旧：旧模板要求 Markdown，与 JSON 要求互相否定 -->
            <div v-if="templateOutdated" class="mt-3 rounded border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-300">
              <p class="leading-relaxed">
                当前模板是<b>旧版</b>：里面的输出格式还是「只输出中文 Markdown / 每镜用 ## 分镜 N」，与 JSON 要求冲突，
                模型会随机挑一套执行（表现为格式错乱、出场资产丢失）。
              </p>
              <p class="mt-1 leading-relaxed">
                请到「系统设置 → 提示词模板」找到它，点「填入推荐模板」覆盖为最新协议。
              </p>
            </div>

            <div class="mt-4 flex flex-1 flex-col gap-1.5">
              <div class="flex shrink-0 items-center justify-between">
                <span class="text-xs text-text-secondary">
                  {{ isBatch ? (isChapter ? '整章提示词（一次发送，整章输出同一个 JSON 代码块）' : '首个目标分镜的提示词示例（批量时逐镜按模板重新拼装，此处仅预览）') : '最终发送的提示词（可在本次执行前修改）' }}
                </span>
              <div class="flex items-center gap-3">
                <button
                  v-if="editRosterNotes"
                  class="text-xs text-text-muted transition-colors hover:text-cyan-400"
                  title="编辑提示词里本章资产末尾的说明段（默认文案可整段改写，逐镜与整章共用）"
                  @click="editRosterNotes"
                >资产说明</button>
                <button v-if="!isBatch && builtPrompt" class="text-xs text-cyan-400 hover:text-cyan-300" title="恢复系统拼装的提示词" @click="prompt = builtPrompt">重置</button>
              </div>
              </div>
              <textarea
                v-if="!isBatch || prompt"
                v-model="prompt"
                class="custom-scrollbar min-h-[140px] w-full flex-1 resize-none rounded-md border border-border-subtle bg-app-bg p-3 font-mono text-xs leading-6 text-text-primary outline-none focus:border-cyan-500/50"
                :readonly="isBatch"
                aria-label="提示词预览"
              />
              <p v-else class="flex min-h-[140px] flex-1 items-center justify-center rounded-md border border-dashed border-border-subtle bg-app-bg text-xs text-text-muted">
                选择模板后这里会显示将发送给模型的完整提示词
              </p>
            </div>
          </div>

          <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-3">
            <p class="text-xs text-text-muted">{{ prompt.length.toLocaleString() }} 个字符</p>
            <div class="flex items-center gap-3">
              <!-- 外部 AI 代跑入口（与批量生成绘画提示词弹窗的底部按钮一致）：
                   一次性 = 复制整章提示词 / 导入外部结果按分镜对位；逐条 = 复制全章提示词 -->
              <button
                v-if="prompt"
                class="secondary-button h-9 px-3 text-xs"
                :disabled="busy"
                :title="copyTitle"
                @click="copyPrompt"
              ><Copy :size="14" />{{ copied ? '已复制 ✓' : copyTitle }}</button>
              <button
                v-if="isChapter && prompt"
                class="secondary-button h-9 px-3 text-xs"
                :disabled="busy"
                title="粘贴外部 AI 生成的整章画面描述，按分镜标记对位写入各镜"
                @click="emit('import')"
              ><ClipboardPaste :size="14" />导入外部 AI 结果</button>
              <button class="secondary-button h-9 px-3 text-xs" :disabled="busy" @click="handleClose">取消</button>
              <button class="primary-button h-9 px-4 text-xs" :disabled="!canConfirm || busy" @click="handleConfirm">
                <LoaderCircle v-if="busy" :size="15" class="animate-spin" />
                开始推导
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 分镜画面描述推导确认弹窗：单镜模式可编辑最终 prompt；批量模式选发送方式、预览首镜示例（始终全部重新推导）。
 */
import { computed, ref, watch } from 'vue'
import { ClipboardPaste, Copy, LoaderCircle, X } from 'lucide-vue-next'
import type { ModelConfig, PromptTemplate } from '@comic/types'

const props = defineProps<{
  modelValue: boolean
  llmModels: ModelConfig[]
  /** panel-prompt 类型模板（逐镜）。本环节没有内置模板，必须由用户自己建。 */
  templates: PromptTemplate[]
  /** panel-prompt-chapter 类型模板（整章一次生成）。 */
  chapterTemplates?: PromptTemplate[]
  defaultModelId?: string
  defaultTemplateId?: string
  /** batch：批量（选生成方式与范围）；single：单镜（prompt 可编辑）。 */
  mode: 'batch' | 'single'
  panelOrder?: number
  totalCount?: number
  busy: boolean
  /** 由父组件按模板拼装的最终 prompt；template 为 null（未选模板）时返回空串。 */
  buildPrompt: (template: PromptTemplate | null) => string
  /** 整章一次生成模式的 prompt 拼装（template 为 null 时返回空串）。 */
  buildChapterPrompt?: (template: PromptTemplate | null) => string
  /** 复制到外部 AI 用的文本（批量逐镜模式会拼接全章 + 输出格式要求）；缺省则复制预览框内容。 */
  buildCopyText?: (template: PromptTemplate | null, source: PromptSource) => string
  /** 一键新建模板（内容 = 该类型推荐模板），返回新建的模板；缺省则不显示新建入口。 */
  createTemplate?: (type: 'panel-prompt' | 'panel-prompt-chapter') => Promise<PromptTemplate | null>
  /** 打开「资产说明段」编辑器；缺省则不显示入口。 */
  editRosterNotes?: () => void
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'confirm', payload: { modelId: string; templateId: string; prompt?: string; source?: PromptSource }): void
  /** 一次性发送时「导入外部 AI 结果」：由父组件打开整章画面描述导入弹窗（本弹窗保持打开）。 */
  (e: 'import'): void
}>()

/** 发送方式：逐条发送（逐镜依次）/ 一次性发送（整章一次生成），两者的模板类型与变量不同。 */
export type PromptSource = 'per-panel' | 'chapter'

const modelId = ref('')
const templateId = ref('')
const prompt = ref('')
const source = ref<PromptSource>('chapter')
const creating = ref(false)

const isBatch = computed(() => props.mode === 'batch')
const isChapter = computed(() => isBatch.value && source.value === 'chapter')
const effectiveCount = computed(() => {
  if (!isBatch.value) return 1
  return props.totalCount ?? 0
})
/** 当前生成方式对应的模板列表。 */
const activeTemplates = computed(() => (isChapter.value ? (props.chapterTemplates ?? []) : props.templates))
const selectedTemplate = computed(() => activeTemplates.value.find((t) => t.id === templateId.value) ?? null)

/**
 * 当前模板是否是旧版（还没有新版 JSON 输出协议）。
 *
 * 推荐模板更新后，用户库里存的旧模板**不会自动变**。旧模板里写的是「只输出中文 Markdown」
 * 「每镜使用以下形式：## 分镜 N」，与 JSON 要求互相否定 —— 不加提示的话，用户只会觉得
 * 「改了模板却没生效」。判据用新版十四节独有的标题，旧版无论如何都不会有。
 */
const templateOutdated = computed(() => {
  const content = selectedTemplate.value?.content ?? ''
  if (!content.trim()) return false
  return !content.includes('十四、最终输出格式（唯一有效输出协议）')
})
const builtPrompt = computed(() => {
  if (!selectedTemplate.value) return ''
  if (isChapter.value) return props.buildChapterPrompt?.(selectedTemplate.value) ?? ''
  return props.buildPrompt(selectedTemplate.value)
})
/** 模板必选：本环节没有内置模板，没选模板就不该能开始（单镜模式允许直接手写/粘贴 prompt）。 */
const canConfirm = computed(() => {
  if (!modelId.value || !prompt.value.trim() || effectiveCount.value <= 0) return false
  return isBatch.value ? Boolean(templateId.value) : true
})

watch(() => props.modelValue, (visible) => {
  if (!visible) return
  // 先定发送方式（默认一次性发送），模板列表随发送方式变化，之后再回填模板
  if (isBatch.value) {
    source.value = 'chapter'
  }
  if (!modelId.value) modelId.value = props.defaultModelId || props.llmModels[0]?.id || ''
  // 模板记忆按类型隔离：记忆里的模板属于当前生成方式时回填，否则默认选中第一个模板
  templateId.value = activeTemplates.value.some((t) => t.id === props.defaultTemplateId) ? (props.defaultTemplateId ?? '') : (activeTemplates.value[0]?.id ?? '')
  prompt.value = builtPrompt.value
})

// 发送方式 / 模板变化 → 重新拼装预览
watch(builtPrompt, (value) => { prompt.value = value })

// 发送方式切换会更换模板列表（逐镜 panel-prompt / 整章 panel-prompt-chapter）：当前模板失效时回退选中第一个
watch(activeTemplates, (list) => {
  if (!list.some((t) => t.id === templateId.value)) templateId.value = list[0]?.id ?? ''
})

/** 一键新建模板：建好后直接选中（父组件会把新模板推回列表）。 */
async function handleCreateTemplate() {
  if (!props.createTemplate || creating.value) return
  creating.value = true
  try {
    const created = await props.createTemplate(isChapter.value ? 'panel-prompt-chapter' : 'panel-prompt')
    if (created) {
      templateId.value = created.id
      prompt.value = builtPrompt.value || prompt.value
    }
  } finally {
    creating.value = false
  }
}

function handleConfirm() {
  if (!canConfirm.value || props.busy) return
  emit('confirm', {
    modelId: modelId.value,
    templateId: templateId.value,
    prompt: isBatch.value ? undefined : prompt.value,
    source: isBatch.value ? source.value : 'per-panel',
  })
}

/** 复制按钮文案（按生成方式变化）。 */
const copyTitle = computed(() => {
  if (!isBatch.value) return '复制本镜提示词'
  return isChapter.value ? '复制整章提示词' : '复制全章提示词（逐镜拼接）'
})

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

/** 复制提示词到剪贴板：批量模式复制「可直接丢给外部 AI 的完整文本」，单镜模式复制预览框内容。 */
async function copyPrompt() {
  const template = selectedTemplate.value
  const text = (isBatch.value && props.buildCopyText && template
    ? props.buildCopyText(template, source.value)
    : prompt.value
  ).trim()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copied.value = false }, 1600)
  } catch {
    // 剪贴板不可用（无权限等）：不弹错，用户仍可手动选择文本复制
  }
}

function handleClose() {
  if (props.busy) return
  emit('update:modelValue', false)
}
</script>
