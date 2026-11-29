<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="modelValue" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm" @click.self="handleClose">
        <section class="flex h-[min(680px,calc(100vh-3rem))] w-[min(860px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
          <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
            <div>
              <h2 class="text-base font-semibold text-text-primary">{{ isBatch ? '批量判定出场资产' : `判定分镜 ${panelOrder} 出场资产` }}</h2>
              <p class="mt-1 text-xs text-text-muted">
                {{ isBatch
                  ? `拿本章资产名册判定这 ${totalCount ?? 0} 个分镜画面里出现的资产与视觉状态（每 ${batchSize} 镜一批，只写绑定，不改画面描述）`
                  : '一次只判定本分镜，自动携带前后文用于代词消解与状态延续。' }}
              </p>
            </div>
            <button class="icon-button" title="关闭" @click="handleClose"><X :size="18" /></button>
          </header>

          <div class="custom-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
            <div class="grid grid-cols-2 gap-4">
              <label class="flex flex-col gap-1.5 text-xs text-text-secondary">
                LLM 模型
                <select v-model="modelId" class="h-9 w-full rounded-md border border-border-subtle bg-app-bg px-2.5 text-xs text-text-primary outline-none focus:border-cyan-500/50">
                  <option value="" disabled>选择模型</option>
                  <option v-for="model in llmModels" :key="model.id" :value="model.id">{{ model.name }}</option>
                </select>
              </label>
              <label class="flex flex-col gap-1.5 text-xs text-text-secondary">
                判定模板（panel-cast）
                <select v-model="templateId" class="h-9 w-full rounded-md border border-border-subtle bg-app-bg px-2.5 text-xs text-text-primary outline-none focus:border-cyan-500/50">
                  <option value="" disabled>选择模板</option>
                  <option v-for="template in templates" :key="template.id" :value="template.id">{{ template.name }}</option>
                </select>
              </label>
            </div>

            <!-- 补漏开关：默认绑定靠出处，出处是模型写的，总会漏几镜；全章重判太贵，只补空镜 -->
            <label
              v-if="isBatch && (unboundCount ?? 0) > 0"
              class="mt-3 flex cursor-pointer items-center gap-2 text-xs text-text-secondary"
            >
              <input v-model="onlyUnboundModel" type="checkbox" class="h-3.5 w-3.5 accent-cyan-500" />
              只判定没有绑定任何资产的 {{ unboundCount }} 个分镜（补漏，已绑定的镜不动）
            </label>

            <!-- 本环节没有内置模板：模板必须由用户自己建（内容 = 推荐模板），否则「怎么问」写死在代码里 -->
            <div v-if="!templates.length" class="mt-3 rounded border border-border-subtle bg-app-bg px-3 py-2.5 text-xs text-text-muted">
              <p class="leading-relaxed">
                还没有「分镜资产绑定」模板。判定口径（只认名册编号、只判在场、必须给原文依据）完全写在模板里，
                请新建一个（会填入推荐底稿，可随时在系统设置里改）。
              </p>
              <div class="mt-2 flex items-center gap-3">
                <button
                  type="button"
                  class="text-cyan-400 hover:text-cyan-300 disabled:opacity-50"
                  :disabled="creating"
                  @click="handleCreateTemplate"
                >{{ creating ? '创建中…' : '新建模板（填入推荐内容）' }}</button>
                <span class="text-[11px]">也可在系统设置 → 提示词模板 中创建，类型选 panel-cast</span>
              </div>
            </div>

            <div class="mt-4 flex flex-1 flex-col gap-1.5">
              <div class="flex shrink-0 items-center justify-between">
                <span class="text-xs text-text-secondary">
                  {{ isBatch ? `首批提示词预览（${batchSize} 镜，其余批次按模板重新拼装）` : '最终发送的提示词（可在本次执行前修改）' }}
                </span>
                <button v-if="!isBatch && builtPrompt" class="text-xs text-cyan-400 hover:text-cyan-300" title="恢复系统拼装的提示词" @click="prompt = builtPrompt">重置</button>
              </div>
              <textarea
                v-if="prompt"
                v-model="prompt"
                class="custom-scrollbar min-h-[180px] w-full flex-1 resize-none rounded-md border border-border-subtle bg-app-bg p-3 font-mono text-xs leading-6 text-text-primary outline-none focus:border-cyan-500/50"
                :readonly="isBatch"
                aria-label="提示词预览"
              />
              <p v-else class="flex min-h-[180px] flex-1 items-center justify-center rounded-md border border-dashed border-border-subtle bg-app-bg text-xs text-text-muted">
                选择模板后这里会显示将发送给模型的完整提示词
              </p>
            </div>
          </div>

          <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-3">
            <p class="text-xs text-text-muted">{{ prompt.length.toLocaleString() }} 个字符</p>
            <div class="flex items-center gap-3">
              <button
                v-if="prompt"
                class="secondary-button h-9 px-3 text-xs"
                :disabled="busy"
                :title="copyTitle"
                @click="copyPrompt"
              ><Copy :size="14" />{{ copied ? '已复制 ✓' : copyTitle }}</button>
              <button class="secondary-button h-9 px-3 text-xs" :disabled="busy" @click="handleClose">取消</button>
              <button class="primary-button h-9 px-4 text-xs" :disabled="!canConfirm || busy" :title="confirmTitle" @click="handleConfirm">
                <LoaderCircle v-if="busy" :size="15" class="animate-spin" />
                {{ busy ? '判定中…' : '开始判定' }}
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
 * 分镜资产绑定判定弹窗（panel-cast）。
 *
 * 批量 = 整章分批判定（首批提示词只读预览）；单镜 = 当前镜，prompt 可改。
 * 判定结果**只写绑定**，不碰 `imagePrompt` —— 绑定不经过画面描述，也就不可能漏进生图正文。
 */
import { computed, ref, watch } from 'vue'
import { Copy, LoaderCircle, X } from 'lucide-vue-next'
import type { ModelConfig, PromptTemplate, TemplateType } from '@comic/types'
import { CAST_BATCH_SIZE } from '@comic/services/panelCastService'

const props = defineProps<{
  modelValue: boolean
  llmModels: ModelConfig[]
  /** panel-cast 类型模板。本环节没有内置模板，必须由用户自己建。 */
  templates: PromptTemplate[]
  defaultModelId?: string
  defaultTemplateId?: string
  /** batch：整章分批判定；single：只判定当前镜。 */
  mode: 'batch' | 'single'
  panelOrder?: number
  totalCount?: number
  busy: boolean
  /** 由父组件按模板拼装的提示词（批量 = 首批预览）；template 为 null 时返回空串。 */
  buildPrompt: (template: PromptTemplate | null) => string
  /** 本章一个资产都没绑上的分镜数（批量模式下才显示「只补空镜」开关）。 */
  unboundCount?: number
  /** 批量模式：是否只判定没有资产的镜。 */
  onlyUnbound?: boolean
  /** 一键新建模板（内容 = 该类型推荐模板），返回新建的模板；缺省则不显示新建入口。 */
  createTemplate?: (type: TemplateType) => Promise<PromptTemplate | null>
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'update:onlyUnbound', value: boolean): void
  (e: 'confirm', payload: { modelId: string; templateId: string; prompt?: string; onlyUnbound: boolean }): void
}>()

const batchSize = CAST_BATCH_SIZE
const modelId = ref('')
const templateId = ref('')
const prompt = ref('')
const creating = ref(false)
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

const isBatch = computed(() => props.mode === 'batch')
const onlyUnboundModel = computed({
  get: () => props.onlyUnbound ?? false,
  set: (value: boolean) => emit('update:onlyUnbound', value),
})
const selectedTemplate = computed(() => props.templates.find((template) => template.id === templateId.value) ?? null)
const builtPrompt = computed(() => (selectedTemplate.value ? props.buildPrompt(selectedTemplate.value) : ''))
const canConfirm = computed(() => Boolean(modelId.value) && Boolean(prompt.value.trim()) && Boolean(templateId.value))
const confirmTitle = computed(() => {
  if (!props.templates.length) return '先新建一个「分镜资产绑定」模板'
  if (!templateId.value) return '请选择判定模板'
  if (!modelId.value) return '请选择模型'
  return isBatch.value ? '按批判定全章出场资产，覆盖上一轮的模型判定（手工绑定保留）' : '判定本镜出场资产（手工绑定保留）'
})
const copyTitle = computed(() => (isBatch.value ? '复制首批提示词' : '复制本镜提示词'))

watch(() => props.modelValue, (visible) => {
  if (!visible) return
  if (!modelId.value) modelId.value = props.defaultModelId || props.llmModels[0]?.id || ''
  templateId.value = props.templates.some((template) => template.id === props.defaultTemplateId)
    ? (props.defaultTemplateId ?? '')
    : (props.templates[0]?.id ?? '')
  prompt.value = builtPrompt.value
})

// 模板变化 → 重新拼装预览（单镜模式下用户手改过的 prompt 会被覆盖，这是「重置」的语义）
watch(builtPrompt, (value) => { prompt.value = value })

async function handleCreateTemplate() {
  if (!props.createTemplate || creating.value) return
  creating.value = true
  try {
    const created = await props.createTemplate('panel-cast')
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
    onlyUnbound: isBatch.value ? onlyUnboundModel.value : false,
  })
}

async function copyPrompt() {
  const text = prompt.value.trim()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copied.value = false }, 1600)
  } catch {
    // 剪贴板不可用：不弹错，用户仍可手动选择文本复制
  }
}

function handleClose() {
  if (props.busy) return
  emit('update:modelValue', false)
}
</script>
