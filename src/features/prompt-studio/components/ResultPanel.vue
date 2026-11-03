<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- 页签行：需求报告 / 关键指令 / 初稿 / 优化建议 / 最终稿 -->
    <div class="flex h-9 shrink-0 items-center gap-1 border-b border-border-subtle bg-surface px-2">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        class="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] transition-colors"
        :class="
          activeStage === tab.key
            ? 'bg-cyan-500/10 text-accent'
            : 'text-text-secondary hover:bg-elevated hover:text-text-primary'
        "
        @click="emit('update:activeStage', tab.key)"
      >
        {{ tab.label }}
        <LoaderCircle v-if="stages.status[tab.key] === 'running'" class="h-3 w-3 shrink-0 animate-spin" />
      </button>

      <div v-if="activeStage !== 'final' || canRegenerate" class="ml-auto flex shrink-0 items-center gap-1">
        <button
          class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
          :disabled="running"
          @click="emit('regenerate', activeStage)"
        >
          重新生成
        </button>
        <button
          v-if="nextLabel"
          class="rounded-md bg-accent-gradient px-2 py-0.5 text-[10px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="running"
          @click="emit('next', activeStage as GenerateStageKey)"
        >
          {{ nextLabel }}
        </button>
      </div>
    </div>

    <!-- 需求报告 / 初稿：纯文本编辑 -->
    <textarea
      v-if="activeStage === 'report' || activeStage === 'draft'"
      :value="stageText"
      class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[12px] leading-5 text-text-primary placeholder-text-muted focus:outline-none disabled:opacity-60"
      :placeholder="placeholder"
      spellcheck="false"
      :disabled="running"
      @input="updateStageText"
    />

    <!-- 关键指令 / 优化建议：可增删改的列表 -->
    <StageListEditor
      v-else-if="activeStage === 'directives' || activeStage === 'advice'"
      :items="listItems"
      :running="running"
      @update:items="updateList"
    />

    <!-- 最终稿：可编辑正文 + 变量 / 本地检查 -->
    <template v-else>
      <textarea
        :value="content"
        class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[13px] leading-6 text-text-primary placeholder-text-muted focus:outline-none"
        placeholder="生成的提示词会出现在这里，也可以直接手写。保存后会生成一个可回滚的版本。"
        spellcheck="false"
        @input="emit('update:content', ($event.target as HTMLTextAreaElement).value)"
      />

      <div class="shrink-0 border-t border-border-subtle bg-surface px-3 py-1.5">
        <div class="flex items-center gap-2 text-[10px] text-text-muted">
          <span>变量 {{ variables.length ? variables.join('、') : '无' }}</span>
          <span class="ml-auto">{{ content.length }} 字</span>
        </div>
        <ul v-if="issues.length" class="mt-1 space-y-0.5">
          <li
            v-for="issue in issues.slice(0, 3)"
            :key="issue.id"
            class="truncate text-[10px]"
            :class="issue.level === 'warn' ? 'text-amber-400' : 'text-text-muted'"
            :title="`${issue.message} — ${issue.hint}`"
          >
            · {{ issue.message }}
          </li>
        </ul>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * 右侧结果区：用页签展示生成流程的每一步，每一步都可编辑、单独重新生成、再推进下一步。
 * 最终稿页签同时承担正文编辑与本地检查。
 */
import { computed, watch } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import StageListEditor from './StageListEditor.vue'
import { extractVariables, lintPrompt } from '../services/promptLint'
import type {
  GenerateStageKey,
  GenerateStages,
  ResultStageKey,
} from '../types'

const props = defineProps<{
  stages: GenerateStages
  activeStage: ResultStageKey
  /** 最终稿正文，由父级保存与版本管理 */
  content: string
}>()

const emit = defineEmits<{
  'update:activeStage': [key: ResultStageKey]
  'update:content': [value: string]
  regenerate: [key: ResultStageKey]
  next: [key: GenerateStageKey]
}>()

const TABS: Array<{ key: ResultStageKey; label: string }> = [
  { key: 'report', label: '需求报告' },
  { key: 'directives', label: '关键指令' },
  { key: 'draft', label: '初稿' },
  { key: 'advice', label: '优化建议' },
  { key: 'final', label: '最终稿' },
]

const STAGE_KEYS: ResultStageKey[] = ['report', 'directives', 'draft', 'advice', 'final']

/** 判断某个阶段是否已有内容 */
function hasContent(key: ResultStageKey): boolean {
  if (key === 'report') return Boolean(props.stages.report.trim())
  if (key === 'draft') return Boolean(props.stages.draft.trim())
  if (key === 'directives') return props.stages.directives.length > 0
  if (key === 'advice') return props.stages.advice.length > 0
  return Boolean(props.content.trim())
}

/** 任一阶段运行中都禁止再触发生成，避免并发覆盖 */
const running = computed(() => STAGE_KEYS.some(key => props.stages.status[key] === 'running'))

const canRegenerate = computed(() => props.activeStage !== 'final' || hasContent('final'))

const nextLabel = computed(() => {
  if (props.activeStage === 'report') return '生成关键指令'
  if (props.activeStage === 'directives') return '生成初稿'
  if (props.activeStage === 'draft') return '生成优化建议'
  if (props.activeStage === 'advice') return '应用建议出定稿'
  return ''
})

const stageText = computed(() => (props.activeStage === 'report' ? props.stages.report : props.stages.draft))

const listItems = computed(() =>
  props.activeStage === 'directives' ? props.stages.directives : props.stages.advice,
)

const placeholder = computed(() => (props.activeStage === 'report' ? '需求报告生成后会出现在这里，可直接修改。' : '提示词初稿会出现在这里，可直接修改。'))

const variables = computed(() => extractVariables(props.content))
const issues = computed(() => lintPrompt(props.content))

/** 报告 / 初稿的输入同步回共享阶段数据 */
function updateStageText(event: Event): void {
  const value = (event.target as HTMLTextAreaElement).value
  if (props.activeStage === 'report') props.stages.report = value
  else if (props.activeStage === 'draft') props.stages.draft = value
}

/** 列表编辑同步回共享阶段数据 */
function updateList(value: string[]): void {
  if (props.activeStage === 'directives') props.stages.directives = value
  else if (props.activeStage === 'advice') props.stages.advice = value
}

/** 新阶段开始生成时自动切到对应页签 */
watch(
  () => props.stages.status,
  status => {
    const runningKey = STAGE_KEYS.find(key => status[key] === 'running')
    if (runningKey && runningKey !== props.activeStage) emit('update:activeStage', runningKey)
  },
  { deep: true },
)

/** 当前阶段生成结束后自动进入下一个，最后一个完成后停在最终稿 */
watch(running, (now, before) => {
  if (!before || now) return
  const index = STAGE_KEYS.indexOf(props.activeStage)
  const next = STAGE_KEYS[index + 1]
  if (next) emit('update:activeStage', next)
})
</script>
