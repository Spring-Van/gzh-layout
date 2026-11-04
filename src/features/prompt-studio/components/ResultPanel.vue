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
          v-if="activeStage === 'final'"
          class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
          :disabled="running || !hasContent('final')"
          @click="variableOpen = true"
        >
          变量{{ variables.length ? ` ${variables.length}` : '' }}
        </button>
        <button
          v-if="activeStage === 'final'"
          class="flex items-center gap-1 rounded-md border border-border-subtle px-2 py-0.5 text-[10px] transition-colors hover:text-text-primary disabled:opacity-40"
          :class="review ? reviewColor : 'text-text-secondary'"
          :disabled="running || reviewing || !hasContent('final')"
          :title="review ? '查看评分详情' : '调用模型给最终稿打分'"
          @click="openReview"
        >
          <LoaderCircle v-if="reviewing" class="h-3 w-3 shrink-0 animate-spin" />
          <Sparkles v-else class="h-3 w-3 shrink-0" />
          {{ reviewing ? '评分中…' : review ? `评分 ${review.total} · ${review.level}` : 'AI 评分' }}
        </button>
        <button
          class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
          :disabled="running || !hasContent(activeStage)"
          @click="feedbackKey = activeStage"
        >
          反馈
        </button>
        <button
          class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
          :disabled="running || !hasConversation"
          :title="hasConversation ? '按左侧对话重新生成当前阶段' : '先完成左侧对话才能重新生成'"
          @click="emit('regenerate', activeStage)"
        >
          重新生成
        </button>
        <button
          v-if="nextLabel"
          class="rounded-md bg-accent-gradient px-2 py-0.5 text-[10px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="running || !hasContent(activeStage)"
          :title="hasContent(activeStage) ? nextLabel : '当前页签有内容后才能继续生成'"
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

    <!-- 最终稿：可编辑正文，AI 评分入口放在上方工具栏 -->
    <textarea
      v-else
      :value="content"
      class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[13px] leading-6 text-text-primary placeholder-text-muted focus:outline-none"
      placeholder="生成的提示词会出现在这里，也可以直接手写。保存后会生成一个可回滚的版本。"
      spellcheck="false"
      @input="emit('update:content', ($event.target as HTMLTextAreaElement).value)"
    />

    <StageFeedbackDialog
      v-if="feedbackKey"
      :label="feedbackLabel"
      @close="feedbackKey = null"
      @submit="handleFeedbackSubmit"
    />

    <VariableDialog
      v-if="variableOpen"
      :content="content"
      @close="variableOpen = false"
      @apply="handleApplyVariables"
    />

    <PromptReviewDialog
      v-if="reviewOpen"
      :review="review"
      :reviewing="reviewing"
      :error="reviewError"
      :stale="reviewStale"
      @close="reviewOpen = false"
      @refresh="runReview"
      @optimize="handleReviewOptimize"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 右侧结果区：用页签展示生成流程的每一步，每一步都可编辑、单独重新生成、再推进下一步。
 * 最终稿页签同时承担正文编辑、变量填写与 AI 评分入口。
 */
import { computed, ref, watch } from 'vue'
import { LoaderCircle, Sparkles } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import StageListEditor from './StageListEditor.vue'
import StageFeedbackDialog from './StageFeedbackDialog.vue'
import VariableDialog from './VariableDialog.vue'
import PromptReviewDialog from './PromptReviewDialog.vue'
import { extractVariables } from '../services/promptLint'
import { reviewPrompt } from '../services/promptStudioService'
import type {
  GenerateStageKey,
  GenerateStages,
  PromptReview,
  ResultStageKey,
} from '../types'

const props = defineProps<{
  stages: GenerateStages
  activeStage: ResultStageKey
  /** 最终稿正文，由父级保存与版本管理 */
  content: string
  /** 左侧是否已有对话；没有对话时不能重新生成 */
  hasConversation: boolean
}>()

const emit = defineEmits<{
  'update:activeStage': [key: ResultStageKey]
  'update:content': [value: string]
  regenerate: [key: ResultStageKey]
  next: [key: GenerateStageKey]
  'feedback-regenerate': [key: ResultStageKey, feedback: string]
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

const store = usePromptStudioStore()
/** 最近一次 AI 评分及其针对的正文，用于提示「已过期」 */
const review = ref<PromptReview | null>(null)
const reviewedContent = ref('')
const reviewing = ref(false)
const reviewError = ref('')
const reviewOpen = ref(false)

/** 评分结果是否基于修改前的正文 */
const reviewStale = computed(() => Boolean(review.value) && reviewedContent.value !== props.content)

const reviewColor = computed(() => {
  const total = review.value?.total ?? 0
  return total >= 75 ? 'text-emerald-400' : total >= 60 ? 'text-amber-400' : 'text-rose-400'
})

/** 点击评分入口：没有结果就先跑一次，已有结果直接看详情 */
function openReview(): void {
  reviewOpen.value = true
  if (!review.value) void runReview()
}

/** 调用模型按「AI 评分」规则打分 */
async function runReview(): Promise<void> {
  if (reviewing.value) return
  if (!props.content.trim()) {
    reviewError.value = '正文还是空的，先写内容或生成最终稿'
    return
  }
  const model = store.selectedModel
  if (!model) {
    reviewError.value = '还没有可用模型，先在左侧选择模型'
    return
  }
  reviewing.value = true
  reviewError.value = ''
  try {
    const result = await reviewPrompt(model, props.content, store.rules)
    if (!result.success) {
      reviewError.value = result.error
      return
    }
    review.value = result.data
    reviewedContent.value = props.content
  } finally {
    reviewing.value = false
  }
}

/** 按评分建议继续优化：复用最终稿的反馈重生成链路 */
function handleReviewOptimize(note: string): void {
  reviewOpen.value = false
  emit('feedback-regenerate', 'final', note)
}

/** 反馈弹窗当前针对的阶段 */
const feedbackKey = ref<ResultStageKey | null>(null)
const feedbackLabel = computed(
  () => TABS.find(tab => tab.key === feedbackKey.value)?.label ?? '',
)

/** 反馈重生成：交给生成面板触发「当前阶段 + 下游」重跑 */
function handleFeedbackSubmit(text: string): void {
  if (!feedbackKey.value) return
  emit('feedback-regenerate', feedbackKey.value, text)
  feedbackKey.value = null
}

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

/** 变量弹窗是否打开 */
const variableOpen = ref(false)

/** 变量填好后替换正文；不产生新版本，仍需手动保存 */
function handleApplyVariables(text: string): void {
  emit('update:content', text)
}

/** 当前阶段生成结束后自动进入下一个，最后一个完成后停在最终稿 */
watch(running, (now, before) => {
  if (!before || now) return
  const index = STAGE_KEYS.indexOf(props.activeStage)
  const next = STAGE_KEYS[index + 1]
  if (next) emit('update:activeStage', next)
})
</script>
