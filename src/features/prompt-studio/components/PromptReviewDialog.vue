<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" @click.self="emit('close')">
      <section role="dialog" aria-modal="true" aria-labelledby="prompt-review-title" class="flex max-h-[calc(100vh-3rem)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-2xl dark:bg-[#111827]" :class="round ? 'w-[min(1080px,100%)]' : 'w-[min(880px,100%)]'">
        <header class="flex shrink-0 items-start justify-between border-b border-border-subtle px-5 py-3">
          <div>
            <h2 id="prompt-review-title" class="text-sm font-semibold text-text-primary">{{ round ? 'AI 评分 · 优化复评' : 'AI 评分' }}</h2>
            <p class="mt-1 text-xs text-text-muted">{{ round ? `本轮使用 ${round.context.model.name}，模型与评分规则已冻结` : review?.modelName ? `由 ${review.modelName} 按评分规则评审` : '按评分规则检查结构、约束与可执行性' }}</p>
          </div>
          <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" aria-label="关闭评分弹窗" @click="emit('close')"><X class="h-4 w-4" /></button>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <label v-if="rounds.length" class="mb-3 flex flex-wrap items-center gap-2 text-xs text-text-muted">
            查看记录
            <select :value="round?.id ?? ''" class="min-w-0 flex-1 rounded-md border border-border-subtle bg-app-bg px-2 py-1.5 text-text-primary" @change="selectRound">
              <option value="">当前正文评分</option>
              <option v-for="(item, index) in rounds" :key="item.id" :value="item.id">第 {{ index + 1 }} 轮 · {{ roundLabel(item) }}</option>
            </select>
          </label>
          <p v-if="error" class="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs leading-5 text-rose-600 dark:text-rose-400">{{ error }}</p>

          <!-- 首次评分（还没有任何评分结果）时，中间给一个明确的过程反馈，不要留白 -->
          <div v-if="!round && reviewing && !review" class="flex min-h-[420px] flex-col items-center justify-center gap-3">
            <LoaderCircle class="h-7 w-7 animate-spin text-accent" />
            <p class="text-xs text-text-muted">正在按评分规则检查结构、约束与可执行性…</p>
            <p class="text-[11px] text-text-muted">评分完成后会在这里给出总分、逐项得分与待修改问题。</p>
          </div>
          <template v-else-if="round">
            <div class="mb-3 space-y-2">
              <div class="flex flex-wrap gap-2 rounded-lg border border-border-subtle bg-app-bg p-3 text-xs">
                <span class="flex items-center gap-1" :class="round.candidateContent ? 'text-text-primary' : 'text-accent'"><LoaderCircle v-if="round.status === 'generating'" class="h-3.5 w-3.5 animate-spin" />1. {{ round.candidateContent ? '候选稿已生成' : '生成候选稿' }}</span>
                <span class="text-text-muted">→</span>
                <span class="flex items-center gap-1" :class="round.candidateReview ? 'text-text-primary' : round.status === 'reviewing' ? 'text-accent' : 'text-text-muted'"><LoaderCircle v-if="round.status === 'reviewing'" class="h-3.5 w-3.5 animate-spin" />2. {{ round.candidateReview ? '复评已完成' : '同口径自动复评' }}</span>
                <span class="text-text-muted">→</span><span class="text-text-secondary">3. {{ round.decision === 'adopted' ? '已采用并保存' : round.decision === 'kept' ? '已放弃候选稿' : '对比后手动选择' }}</span>
              </div>
              <p v-if="round.status === 'generating' || round.status === 'reviewing'" class="text-xs leading-5 text-text-muted">{{ round.status === 'generating' ? '正在按建议优化当前最终正文，不重跑需求报告或初稿。' : '候选稿已保留，正在使用同一模型和冻结规则复评。' }}编辑区的正文和原评分保持不变；关闭弹窗不会取消本次任务。</p>
              <p v-if="round.error" class="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-600 dark:text-amber-400">{{ round.error }}</p>
              <p v-if="conflict" class="rounded-lg border border-amber-500/30 px-3 py-2 text-xs leading-5 text-amber-600 dark:text-amber-400">当前正文或项目已发生变化，不能用这份记录覆盖后续编辑。可以查看对比，或对当前正文重新评分。</p>
              <p v-if="round.decision === 'adopted'" class="text-xs text-emerald-600 dark:text-emerald-400">已采用并保存新版本，正文与评分已同步。原稿仍可从版本记录恢复。</p>
              <p v-else-if="round.decision === 'kept'" class="text-xs leading-5 text-text-muted">已放弃本轮候选稿：正文保持原样，不会新建版本；候选稿与评分记录仍可查看，改变主意时可再点「采用并保存新版本」。</p>
              <p v-if="round.candidateContent && round.candidateContent === round.sourceContent" class="text-xs text-amber-600 dark:text-amber-400">候选稿与优化前正文相同，不创建重复版本；可继续优化或保留原稿。</p>
            </div>
            <div v-if="candidateDelivery" class="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-app-bg px-3 py-2 text-xs">
              <span class="rounded border px-1.5 py-0.5 text-[10px]" :class="gradeClass(candidateDelivery.grade)">候选稿 · {{ candidateDelivery.label }}</span>
              <span class="text-text-muted">{{ candidateDelivery.reasons[0] || '已满足可交付条件' }}</span>
            </div>
            <div class="grid items-start gap-5 border-t border-border-subtle pt-4 md:grid-cols-[21rem_minmax(0,1fr)]">
              <div class="min-w-0"><PromptReviewComparison :round="round" part="summary" /></div>
              <div class="min-w-0"><PromptReviewComparison :round="round" part="content" /></div>
            </div>
          </template>

          <div v-else class="grid items-start gap-5 md:grid-cols-[21rem_minmax(0,1fr)]">
            <div class="min-w-0 space-y-4">
              <section v-if="review" class="rounded-lg border border-border-subtle bg-app-bg px-3 py-2">
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <span class="rounded border px-1.5 py-0.5 text-[10px]" :class="gradeClass(delivery.grade)">{{ delivery.label }}</span>
                  <span class="text-text-muted">{{ delivery.reasons[0] || '已满足可交付条件' }}</span>
                </div>
                <ul v-if="delivery.reasons.length > 1" class="mt-1.5 space-y-1">
                  <li v-for="(reason, index) in delivery.reasons.slice(1, 4)" :key="index" class="text-[11px] leading-5 text-text-muted">· {{ reason }}</li>
                </ul>
              </section>
              <section v-if="review?.blockers?.length" class="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2">
                <h3 class="text-xs font-semibold text-rose-600 dark:text-rose-400">阻塞项（不修不能交付）</h3>
                <ul class="mt-1.5 space-y-1">
                  <li v-for="(blocker, index) in review.blockers" :key="index" class="text-xs leading-5 text-text-secondary">{{ index + 1 }}. {{ blocker }}</li>
                </ul>
              </section>
              <template v-if="review">
                <div class="flex items-center gap-4">
                  <div class="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-full border-2 border-border-subtle"><span class="text-xl font-semibold" :class="levelText">{{ review.total }}</span><span class="text-[10px] text-text-muted">满分 100</span></div>
                  <div class="min-w-0 flex-1"><p class="text-xs font-medium" :class="levelText">{{ review.level }}</p><p class="mt-1 text-xs leading-5 text-text-secondary">{{ review.advice }}</p></div>
                </div>
                <p v-if="stale || !hasContext" class="rounded-lg border border-amber-500/30 px-3 py-2 text-xs leading-5 text-amber-600 dark:text-amber-400">{{ stale ? '正文已修改，评分已过期。请先重新评分，再按建议优化。' : '这份历史评分没有保存模型与规则快照，请先重新评分以统一优化复评口径。' }}</p>
                <ul class="space-y-3">
                  <li v-for="item in review.items" :key="item.label"><div class="mb-1 flex gap-2 text-xs text-text-secondary"><span>{{ item.label }}</span><span class="ml-auto">{{ item.score }}/{{ item.max }}</span></div><div class="h-1 overflow-hidden rounded-full bg-elevated"><div class="h-full rounded-full bg-accent" :style="{ width: `${item.score / item.max * 100}%` }" /></div><p v-if="item.comment" class="mt-1 text-xs leading-5 text-text-muted">{{ item.comment }}</p></li>
                </ul>
              </template>
              <p v-else-if="!reviewing && !error" class="rounded-lg border border-border-subtle py-8 text-center text-xs text-text-muted">尚无评分，点击“开始评分”。</p>
            </div>
            <div class="min-w-0">
              <section v-if="review?.issues.length"><h3 class="mb-2 text-xs font-semibold text-text-primary">待修改</h3><ul class="space-y-2"><li v-for="(issue, index) in review.issues" :key="index" class="rounded-lg border border-border-subtle bg-app-bg px-3 py-2"><p class="text-xs text-text-primary">{{ issue.message }}</p><p v-if="issue.fix" class="mt-1 text-xs leading-5 text-text-muted">改法：{{ issue.fix }}</p></li></ul></section>
              <p v-else-if="review" class="text-xs text-text-muted">本次评分未列出待修改问题。</p>
            </div>
          </div>
        </div>

        <footer class="flex shrink-0 flex-wrap items-center gap-2 border-t border-border-subtle px-5 py-3">
          <p v-if="round?.status === 'ready' && round.candidateReview && !adoptReady" class="w-full text-[11px] leading-5 text-amber-600 dark:text-amber-400">候选稿当前为「{{ candidateDelivery?.label }}」，需达到可交付且没有阻塞项后才能采用；可继续优化，或放弃候选稿保持原正文。</p>
          <button class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-40" :disabled="busy" @click="emit('refresh')">{{ reviewing ? '评分中…' : round ? '重评当前正文' : review ? '重新评分' : '开始评分' }}</button>
          <button class="ml-auto rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary" @click="emit('close')">关闭</button>
          <template v-if="round">
            <button v-if="round.decision !== 'adopted'" class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-40" :disabled="busy || round.decision === 'kept'" @click="emit('keep')">{{ round.decision === 'kept' ? '已放弃候选稿' : '放弃候选稿' }}</button>
            <button v-if="canRetry" class="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40" :disabled="busy" @click="emit('retry')">{{ round.candidateContent ? '仅重试评分' : '重新生成候选稿' }}</button>
            <template v-if="round.status === 'ready' && round.candidateReview">
              <button class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-40" :disabled="busy || conflict" @click="emit('continue')">继续优化</button>
              <button class="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40" :disabled="!canAdopt" @click="emit('adopt')">{{ round.decision === 'adopted' ? '已采用并保存' : '采用并保存新版本' }}</button>
            </template>
          </template>
          <button v-else class="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40" :disabled="!review || busy || stale || !hasContext" @click="emit('optimize')">按建议优化</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/** 评分弹窗的展示层；所有生成、复评、持久化和采用均交给父级闭环控制器。 */
import { computed } from 'vue'
import { LoaderCircle, X } from 'lucide-vue-next'
import type { DeliveryAssessment, DeliveryGrade, FrameworkKey, PromptReview, PromptReviewRound } from '../types'
import { DELIVERY_GRADE_META } from '../types'
import { assessDelivery } from '../services/promptLint'
import PromptReviewComparison from './PromptReviewComparison.vue'
const props = defineProps<{
  review: PromptReview | null
  reviewing: boolean
  error: string
  stale: boolean
  hasContext: boolean
  round: PromptReviewRound | null
  rounds: PromptReviewRound[]
  busy: boolean
  conflict: boolean
  /** 当前正文的交付等级，由控制器按同一口径计算 */
  delivery: DeliveryAssessment
  /** 是否已有两次以上试跑记录 */
  verified: boolean
  /** 当前产物骨架，画面类按视觉口径判定 */
  frameworkKey?: FrameworkKey
}>()
const emit = defineEmits<{
  close: []; refresh: []; optimize: []; continue: []; retry: []; adopt: []; keep: []
  'select-round': [id: string | null]
}>()
const levelText = computed(() => (props.review?.total ?? 0) >= 75 ? 'text-emerald-600 dark:text-emerald-400' : (props.review?.total ?? 0) >= 60 ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400')
const canRetry = computed(() => Boolean(props.round && ['generation-error', 'review-error', 'interrupted'].includes(props.round.status)))
const candidateDelivery = computed<DeliveryAssessment | null>(() => props.round?.candidateReview
  ? assessDelivery(props.round.candidateReview, props.round.candidateContent, props.verified, props.frameworkKey)
  : null)
/** 只有达到「可交付」及以上才允许采用，未过门禁时只开放继续优化 */
const adoptReady = computed(() => candidateDelivery.value?.grade === 'deliverable' || candidateDelivery.value?.grade === 'regressable')
const canAdopt = computed(() => Boolean(props.round?.candidateReview && props.round.status === 'ready' && adoptReady.value
  && props.round.decision !== 'adopted' && props.round.candidateContent !== props.round.sourceContent && !props.busy && !props.conflict))
/** 交付等级配色统一走同一份映射 */
function gradeClass(grade: DeliveryGrade): string { return DELIVERY_GRADE_META[grade].className }
/** 历史只切换展示，不重发请求，也不改变编辑区。 */
function selectRound(event: Event): void { emit('select-round', (event.target as HTMLSelectElement).value || null) }
/** 列表明确区分任务状态与采用决策。 */
function roundLabel(item: PromptReviewRound): string {
  if (item.decision === 'adopted') return '已采用并保存'
  if (item.decision === 'kept') return '已放弃候选稿'
  const labels: Record<PromptReviewRound['status'], string> = {
    generating: '生成中', reviewing: '复评中', ready: `${item.sourceReview.total} → ${item.candidateReview?.total ?? '—'}`,
    'generation-error': '生成失败', 'review-error': '复评失败', interrupted: '已中断',
  }
  return labels[item.status]
}
</script>
