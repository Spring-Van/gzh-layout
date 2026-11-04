<template>
  <div class="flex h-full flex-col overflow-hidden">
    <div class="flex items-center justify-between border-b border-border-subtle px-4 py-2">
      <h3 class="text-xs font-semibold text-text-primary">试跑</h3>
      <span class="text-[11px] text-text-muted">
        {{ selectedModelIds.length ? `${selectedModelIds.length} 个模型` : '未选模型' }}
      </span>
    </div>

    <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
      <div v-if="store.models.length" class="rounded-lg border border-border-subtle bg-app-bg px-2 py-1.5">
        <p class="mb-1 text-[10px] text-text-muted">参与模型（最多 3 个，多选即并排对比）</p>
        <div class="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
          <label
            v-for="model in store.models"
            :key="model.id"
            class="flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition-colors"
            :class="
              selectedModelIds.includes(model.id)
                ? 'border-cyan-500/50 text-accent'
                : 'border-border-subtle text-text-secondary hover:text-text-primary'
            "
          >
            <input
              v-model="selectedModelIds"
              type="checkbox"
              :value="model.id"
              class="h-3 w-3 accent-cyan-500"
              :disabled="!selectedModelIds.includes(model.id) && selectedModelIds.length >= 3"
            />
            <span class="max-w-[120px] truncate">{{ model.name }}</span>
          </label>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <span class="text-[10px] text-text-muted">温度</span>
        <input
          v-model.number="temperature"
          type="number"
          min="0"
          max="2"
          step="0.1"
          class="w-16 rounded-md border border-border-subtle bg-input-bg px-2 py-1 text-[11px] text-text-secondary focus:outline-none"
          title="温度"
        />
      </div>

      <textarea
        v-model="input"
        rows="3"
        class="w-full resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-xs leading-5 text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
        placeholder="测试输入：把提示词当成系统消息，这里填用户实际会发的内容。"
      />

      <div class="flex items-center gap-2">
        <button
          class="rounded-md bg-accent-gradient px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="busy || !content.trim() || !selectedModelIds.length"
          @click="handleRun"
        >
          {{ busy ? '生成中…' : selectedModelIds.length > 1 ? '对比试跑' : '开始试跑' }}
        </button>
        <span v-if="error" class="min-w-0 flex-1 truncate text-[10px] text-rose-400">{{ error }}</span>
      </div>

      <!-- 两条历史记录的并排对比：可跨版本，输入是否相同会明确标出 -->
      <section
        v-if="compareRuns.length === 2"
        class="flex min-w-0 flex-col gap-1 rounded-lg border border-border-subtle bg-app-bg p-2"
      >
        <header class="flex items-center gap-2">
          <h4 class="text-[10px] font-medium text-text-primary">试跑对比</h4>
          <span class="text-[10px]" :class="sameInput ? 'text-emerald-400' : 'text-amber-400'">
            {{ sameInput ? '同一输入' : '输入不同，差异不一定来自版本' }}
          </span>
          <button
            class="ml-auto rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted hover:text-text-primary"
            @click="compareIds = []"
          >
            退出对比
          </button>
        </header>
        <div class="grid grid-cols-2 gap-2">
          <article
            v-for="run in compareRuns"
            :key="run.id"
            class="flex min-w-0 flex-col overflow-hidden rounded-md border border-border-subtle"
          >
            <div class="flex items-center gap-1 border-b border-border-subtle px-2 py-1">
              <span class="shrink-0 text-[10px] font-medium text-accent">{{ store.versionLabel(run.versionId) }}</span>
              <span class="min-w-0 flex-1 truncate text-[10px] text-text-secondary">{{ modelName(run.modelId) }}</span>
              <span class="shrink-0 text-[10px] text-text-muted">{{ (run.durationMs / 1000).toFixed(1) }}s</span>
            </div>
            <p class="line-clamp-2 border-b border-border-subtle px-2 py-1 text-[10px] text-text-muted" :title="run.input">
              输入：{{ run.input || '（空）' }}
            </p>
            <pre class="max-h-56 overflow-y-auto whitespace-pre-wrap px-2 py-1.5 font-mono text-[11px] leading-5 text-text-primary">{{ run.output }}</pre>
            <button
              v-if="projectId"
              class="shrink-0 border-t border-border-subtle px-2 py-1 text-[10px] text-text-secondary hover:text-accent"
              @click="emit('adopt-version', run.versionId)"
            >
              采用 {{ store.versionLabel(run.versionId) }}
            </button>
          </article>
        </div>
      </section>

      <div
        v-if="results.length && !compareRuns.length"
        class="grid gap-2"
        :class="results.length > 1 ? 'grid-cols-2' : 'grid-cols-1'"
      >
        <section
          v-for="item in results"
          :key="item.modelId"
          class="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border-subtle bg-app-bg"
        >
          <header class="flex items-center gap-1 border-b border-border-subtle px-2 py-1">
            <span class="min-w-0 flex-1 truncate text-[10px] font-medium text-text-secondary">
              {{ item.modelName }}
            </span>
            <span class="shrink-0 text-[10px] text-text-muted">
              {{ item.durationMs ? `${(item.durationMs / 1000).toFixed(1)}s` : '生成中…' }}
            </span>
          </header>
          <p v-if="item.error" class="px-2 py-1.5 text-[10px] text-rose-400">{{ item.error }}</p>
          <pre
            v-else
            class="max-h-64 overflow-y-auto whitespace-pre-wrap px-2 py-1.5 font-mono text-[11px] leading-5 text-text-primary"
          >{{ item.output }}</pre>
        </section>
      </div>

      <pre
        v-else-if="historyPreview && !compareRuns.length"
        class="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border-subtle bg-app-bg px-3 py-2 font-mono text-[11px] leading-5 text-text-primary"
      >{{ historyPreview }}</pre>

      <div v-if="recentRuns.length" class="pt-1">
        <p class="mb-1 text-[10px] text-text-muted">最近试跑 · 勾选两条可并排对比</p>
        <div class="space-y-1">
          <div
            v-for="run in recentRuns"
            :key="run.id"
            class="flex items-center gap-1 rounded-md border border-border-subtle px-1.5 py-1 hover:border-border-strong"
          >
            <input
              type="checkbox"
              class="h-3 w-3 shrink-0 accent-cyan-500"
              :checked="compareIds.includes(run.id)"
              :title="`加入对比：${store.versionLabel(run.versionId)}`"
              @change="toggleCompare(run)"
            />
            <button class="min-w-0 flex-1 text-left" @click="showHistoryRun(run)">
              <span class="flex items-center gap-1.5">
                <span class="shrink-0 text-[10px] text-text-muted">{{ store.versionLabel(run.versionId) }}</span>
                <span class="min-w-0 flex-1 truncate text-[10px] text-text-secondary">
                  {{ modelName(run.modelId) }} · {{ run.input }}
                </span>
                <span class="shrink-0 text-[10px] text-text-muted">
                  {{ (run.durationMs / 1000).toFixed(1) }}s
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 试跑面板：把传入的正文当系统提示词，真实调用模型。
 * - 可同时选择多个模型，并排对比输出
 * - 传入 projectId/versionId 时逐条记录到项目历史
 * - 未落库的内容（例如刚生成还没保存）只展示输出
 */
import { computed, ref, watch } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { llmService } from '@/modules/comic/services/llmService'
import type { PromptRun } from '../types'

const props = defineProps<{
  content: string
  projectId?: string
  versionId?: string
}>()

const emit = defineEmits<{
  /** 采用某条试跑对应的版本，让工作台切回该版本继续编辑 */
  'adopt-version': [versionId: string]
}>()

const store = usePromptStudioStore()

/** 单次对比的结果卡片 */
interface RunResult {
  modelId: string
  modelName: string
  output: string
  error: string
  durationMs: number
}

const input = ref('')
const temperature = ref(0.7)
const selectedModelIds = ref<string[]>([])
const results = ref<RunResult[]>([])
const historyPreview = ref('')
const error = ref('')
const busy = ref(false)

/** 模型加载完成后默认选中全局模型，避免空白状态 */
watch(
  () => store.models,
  models => {
    if (selectedModelIds.value.length) return
    const fallback = store.selectedModelId ?? models[0]?.id
    if (fallback) selectedModelIds.value = [fallback]
  },
  { immediate: true },
)

/** 仅在已知项目时展示该项目的历史试跑 */
const recentRuns = computed(() => (props.projectId ? store.activeProjectRuns.slice(0, 5) : []))

/** 勾选用于并排对比的历史记录，最多两条 */
const compareIds = ref<string[]>([])
const compareRuns = computed(() =>
  compareIds.value
    .map(id => recentRuns.value.find(run => run.id === id))
    .filter((run): run is PromptRun => Boolean(run)),
)

/** 两条记录的输入完全一致时，差异才更可能来自版本或模型 */
const sameInput = computed(() => {
  const first = compareRuns.value[0]
  const second = compareRuns.value[1]
  if (!first || !second) return false
  return (first.input.trim() || '') === (second.input.trim() || '')
})

/** 勾选 / 取消对比；已选两条再勾第三条时替换最早的一条 */
function toggleCompare(run: PromptRun): void {
  const index = compareIds.value.indexOf(run.id)
  if (index >= 0) {
    compareIds.value.splice(index, 1)
    return
  }
  if (compareIds.value.length >= 2) compareIds.value.shift()
  compareIds.value.push(run.id)
  results.value = []
  historyPreview.value = ''
}

/** 历史记录里的模型名；配置被删除时给出占位 */
function modelName(modelId: string): string {
  return store.models.find(model => model.id === modelId)?.name ?? '已删除模型'
}

/** 单条历史记录预览；预览会退出对比模式 */
function showHistoryRun(run: PromptRun): void {
  results.value = []
  compareIds.value = []
  historyPreview.value = run.output
}

/** 逐个模型调用；结果独立流式写入各自的卡片 */
async function handleRun(): Promise<void> {
  const models = store.models.filter(model => selectedModelIds.value.includes(model.id))
  if (!models.length || !props.content.trim()) return
  busy.value = true
  error.value = ''
  historyPreview.value = ''
  results.value = models.map(model => ({
    modelId: model.id,
    modelName: model.name,
    output: '',
    error: '',
    durationMs: 0,
  }))

  try {
    await Promise.all(
      models.map(async (model, index) => {
        const item = results.value[index]
        const start = Date.now()
        try {
          const response = await llmService.call({
            modelConfig: model,
            systemPrompt: props.content,
            userMessage: input.value.trim() || '请按提示词要求开始。',
            temperature: temperature.value,
            onChunk: text => {
              item.output += text
            },
          })
          item.durationMs = Date.now() - start
          if (!response.success) {
            item.error = response.error || '调用失败'
            return
          }
          if (response.content) item.output = response.content
          if (props.projectId && props.versionId) {
            store.addRun({
              projectId: props.projectId,
              versionId: props.versionId,
              modelId: model.id,
              params: { temperature: temperature.value },
              input: input.value.trim(),
              output: item.output,
              durationMs: item.durationMs,
            })
          }
        } catch (reason: unknown) {
          item.durationMs = Date.now() - start
          item.error = reason instanceof Error ? reason.message : '调用失败'
        }
      }),
    )
  } finally {
    busy.value = false
  }
}
</script>
