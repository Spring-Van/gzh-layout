<template>
  <div class="flex h-full flex-col overflow-hidden">
    <div class="flex items-center justify-between border-b border-border-subtle px-4 py-2">
      <h3 class="text-xs font-semibold text-text-primary">试跑</h3>
      <span class="text-[11px] text-text-muted">{{ store.selectedModel?.name || '未选模型' }}</span>
    </div>

    <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
      <div class="flex gap-2">
        <select
          v-model="store.selectedModelId"
          class="min-w-0 flex-1 rounded-md border border-border-subtle bg-input-bg px-2 py-1 text-[11px] text-text-secondary focus:outline-none"
        >
          <option v-for="model in store.models" :key="model.id" :value="model.id">{{ model.name }}</option>
        </select>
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
          :disabled="busy || !content.trim() || !store.selectedModel"
          @click="handleRun"
        >
          {{ busy ? '生成中…' : '开始试跑' }}
        </button>
        <span v-if="durationMs" class="text-[10px] text-text-muted">{{ (durationMs / 1000).toFixed(1) }}s</span>
        <span v-if="error" class="min-w-0 flex-1 truncate text-[10px] text-rose-400">{{ error }}</span>
      </div>

      <pre
        v-if="output"
        class="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border-subtle bg-app-bg px-3 py-2 font-mono text-[11px] leading-5 text-text-primary"
      >{{ output }}</pre>

      <div v-if="recentRuns.length" class="pt-1">
        <p class="mb-1 text-[10px] text-text-muted">最近试跑</p>
        <div class="space-y-1">
          <button
            v-for="run in recentRuns"
            :key="run.id"
            class="w-full rounded-md border border-border-subtle px-2 py-1.5 text-left hover:border-border-strong"
            @click="output = run.output"
          >
            <div class="flex items-center gap-1.5">
              <span class="text-[10px] text-text-muted">{{ store.versionLabel(run.versionId) }}</span>
              <span class="min-w-0 flex-1 truncate text-[10px] text-text-secondary">{{ run.input }}</span>
              <span class="shrink-0 text-[10px] text-text-muted">{{ (run.durationMs / 1000).toFixed(1) }}s</span>
            </div>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 试跑面板：把传入的正文当系统提示词，真实调用模型。
 * - 传入 projectId/versionId 时记录到项目历史
 * - 未落库的内容（例如刚生成还没保存）只展示输出
 */
import { computed, ref } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { llmService } from '@/modules/comic/services/llmService'

const props = defineProps<{
  content: string
  projectId?: string
  versionId?: string
}>()

const store = usePromptStudioStore()

const input = ref('')
const temperature = ref(0.7)
const output = ref('')
const error = ref('')
const busy = ref(false)
const durationMs = ref(0)

/** 仅在已知项目时展示该项目的历史试跑 */
const recentRuns = computed(() =>
  props.projectId ? store.activeProjectRuns.slice(0, 5) : [],
)

/** 调用模型；流式回传，失败保留输入 */
async function handleRun(): Promise<void> {
  const model = store.selectedModel
  if (!model || !props.content.trim()) return
  busy.value = true
  error.value = ''
  output.value = ''
  durationMs.value = 0
  const start = Date.now()
  try {
    const response = await llmService.call({
      modelConfig: model,
      systemPrompt: props.content,
      userMessage: input.value.trim() || '请按提示词要求开始。',
      temperature: temperature.value,
      onChunk: text => {
        output.value += text
      },
    })
    durationMs.value = Date.now() - start
    if (!response.success) {
      error.value = response.error || '调用失败'
      return
    }
    output.value = response.content || output.value
    if (props.projectId && props.versionId) {
      store.addRun({
        projectId: props.projectId,
        versionId: props.versionId,
        modelId: model.id,
        params: { temperature: temperature.value },
        input: input.value.trim(),
        output: output.value,
        durationMs: durationMs.value,
      })
    }
  } finally {
    busy.value = false
  }
}
</script>
