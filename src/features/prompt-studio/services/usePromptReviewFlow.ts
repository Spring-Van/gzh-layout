/** 生成与优化模式共用的评分闭环；候选稿只有显式采用后才进入正文。 */
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { v4 as uuidv4 } from 'uuid'
import { usePromptStudioStore } from '@/stores/promptStudio'
import type { PromptReviewRound, PromptReviewState, PromptVersionSource } from '../types'
import { reviewPrompt } from './promptStudioService'
import { createReviewContext, generateReviewCandidate, resolveReviewModel, reviewSettings } from './promptReviewService'

interface ReviewFlowProps {
  state: PromptReviewState
  content: string
  sessionId: string | null
  projectId: string | null
  origin: PromptVersionSource
  disabled: boolean
}

/** 事件同步由宿主负责，关键转换立即落盘，采用操作由版本层执行。 */
export function usePromptReviewFlow(
  props: ReviewFlowProps,
  onChange: (state: PromptReviewState) => void,
  onAdopt: (id: string) => Promise<void>,
) {
  const store = usePromptStudioStore()
  const state = shallowRef(props.state)
  const open = ref(false)
  const reviewing = ref(false)
  const working = ref(false)
  const error = ref('')
  const selectedId = ref<string | null>(null)
  let requestId = 0
  let disposed = false

  watch(() => props.state, next => { state.value = next })
  watch(() => props.sessionId, () => {
    requestId += 1
    reviewing.value = false
    working.value = false
    open.value = false
    selectedId.value = null
    error.value = ''
  }, { flush: 'sync' })
  onScopeDispose(() => { disposed = true; requestId += 1 })

  const busy = computed(() => reviewing.value || working.value)
  const stale = computed(() => Boolean(state.value.review) && state.value.content !== props.content)
  const round = computed(() => state.value.rounds.find(item => item.id === selectedId.value) ?? null)
  const conflict = computed(() => {
    const item = round.value
    if (!item) return false
    const expected = item.decision === 'adopted' ? item.candidateContent : item.baseContent
    return props.content !== expected || (props.projectId ?? undefined) !== item.baseProjectId
  })

  /** 只做不可变替换，父级回传相同状态不会关闭弹窗。 */
  function commit(next: PromptReviewState): void {
    state.value = next
    onChange(next)
  }

  /** 轮次快照与正文评分分开更新，自动复评不会覆盖原评分。 */
  function patchRound(id: string, patch: Partial<PromptReviewRound>): void {
    commit({ ...state.value, rounds: state.value.rounds.map(item => item.id === id
      ? { ...item, ...patch, updatedAt: Date.now() } : item) })
  }

  /** 防止离开页面、切换会话后旧请求的结果写入新会话。 */
  function active(token: number, sessionId: string | null): boolean {
    return !disposed && token === requestId && props.sessionId === sessionId && store.activeSessionId === sessionId
  }

  /**
   * 释放 busy 只认「我是不是最新请求」，**不要再叠加会话匹配**。
   * 历史 bug：切/删/新建会话后旧请求返回，`active()` 因会话已变返回 false，busy 永远停在 true，
   * 宿主拿到的 `reviewBusy` 也就永远为真 → 左侧对话、右侧正文、会话栏按钮全部锁死。
   */
  function release(token: number): boolean {
    return !disposed && token === requestId
  }

  /** 打开时恢复最近一轮；新正文尚无评分时才自动调用模型。 */
  function openReview(): void {
    open.value = true
    const latest = state.value.rounds.at(-1)
    selectedId.value = latest && (!stale.value || busy.value) ? latest.id : null
    if (!state.value.review && !busy.value) void refresh()
  }

  /** 请求前锁定正文、模型与规则；编辑后的正文只会使结果过期，不会错绑评分。 */
  async function refresh(): Promise<void> {
    if (busy.value || props.disabled || !props.sessionId) return
    if (!props.content.trim()) { error.value = '正文还是空的，先写内容或生成最终稿'; return }
    const configured = store.selectedModel
    if (!configured) { error.value = '还没有可用模型，先选择全局文本模型'; return }
    const model = { ...configured }
    const context = createReviewContext(model, store.rules)
    const content = props.content
    const sessionId = props.sessionId
    const token = ++requestId
    selectedId.value = null
    reviewing.value = true
    error.value = ''
    try {
      const result = await reviewPrompt(model, content, reviewSettings(context))
      if (!active(token, sessionId)) return
      if (!result.success) { error.value = result.error; return }
      commit({ ...state.value, review: result.data, content, context })
    } catch (reason) {
      if (active(token, sessionId)) error.value = reason instanceof Error ? reason.message : '评分失败，请重试'
    } finally {
      if (release(token)) reviewing.value = false
    }
  }

  /** 一次用户操作只生成一稿并复评一次，不因分数变化自动采用或自动循环。 */
  async function runRound(id: string): Promise<void> {
    if (busy.value || props.disabled || !props.sessionId) return
    const item = state.value.rounds.find(entry => entry.id === id)
    if (!item) return
    const model = resolveReviewModel(item.context, store.models)
    if (!model) {
      patchRound(id, { status: item.candidateContent ? 'review-error' : 'generation-error', error: '本轮使用的模型已移除，请恢复该全局模型配置后重试，或对当前正文重新评分。' })
      return
    }
    const sessionId = props.sessionId
    const token = ++requestId
    working.value = true
    error.value = ''
    let candidate = item.candidateContent
    try {
      if (!candidate) {
        patchRound(id, { status: 'generating', error: '' })
        const generated = await generateReviewCandidate(model, item.sourceContent, item.sourceReview, item.context)
        if (!active(token, sessionId)) return
        if (!generated.success) { patchRound(id, { status: 'generation-error', error: generated.error }); return }
        candidate = generated.data
      }
      patchRound(id, { candidateContent: candidate, status: 'reviewing', error: '' })
      const result = await reviewPrompt(model, candidate, reviewSettings(item.context))
      if (!active(token, sessionId)) return
      patchRound(id, result.success
        ? { candidateReview: result.data, status: 'ready', error: '' }
        : { status: 'review-error', error: result.error })
    } catch (reason) {
      if (active(token, sessionId)) patchRound(id, {
        status: candidate ? 'review-error' : 'generation-error',
        error: reason instanceof Error ? reason.message : '模型调用失败，请重试',
      })
    } finally {
      if (release(token)) working.value = false
    }
  }

  /** 初次基于当前正文，继续时严格使用候选稿及其新评分。 */
  function optimize(continuing = false): void {
    if (busy.value || props.disabled || !props.sessionId) return
    const parent = continuing ? round.value : null
    if (continuing && (!parent?.candidateReview || parent.status !== 'ready' || conflict.value)) return
    const review = parent?.candidateReview ?? state.value.review
    const context = parent?.context ?? state.value.context
    if (!review || !context || (!parent && stale.value)) {
      error.value = '正文或评分口径已过期，请先对当前正文重新评分'
      return
    }
    const now = Date.now()
    const item: PromptReviewRound = {
      id: uuidv4(), parentRoundId: parent?.id,
      baseContent: props.content, baseProjectId: props.projectId ?? undefined,
      sourceContent: parent?.candidateContent ?? props.content, sourceReview: review,
      sourceOrigin: parent ? 'optimized' : props.origin,
      sourceVersionId: parent?.candidateVersionId ?? (parent ? undefined : store.activeVersionId ?? undefined),
      candidateContent: '', candidateReview: null, context,
      status: 'generating', decision: 'pending', error: '', createdAt: now, updatedAt: now,
    }
    selectedId.value = item.id
    commit({ ...state.value, rounds: [...state.value.rounds, item] })
    void runRound(item.id)
  }

  /** 复评失败或中断时复用已保存的候选稿，不重复生成。 */
  function retry(): void {
    const item = round.value
    if (item && ['generation-error', 'review-error', 'interrupted'].includes(item.status)) void runRound(item.id)
  }

  /** 保留仅记录“不采用”，不回写正文，也不删除候选稿。 */
  function keep(): void {
    if (round.value && !busy.value && round.value.decision !== 'adopted') patchRound(round.value.id, { decision: 'kept' })
  }

  /** 版本层确认保存后由父级同步正文、评分和采用状态，弹窗保持打开。 */
  async function adopt(): Promise<void> {
    const item = round.value
    if (!item || busy.value || props.disabled || conflict.value || item.status !== 'ready'
      || !item.candidateReview || item.decision === 'adopted' || item.candidateContent === item.sourceContent) return
    working.value = true
    error.value = ''
    try {
      await onAdopt(item.id)
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : '保存失败，候选稿仍保留在本轮记录中'
    } finally {
      if (!disposed) working.value = false
    }
  }

  return { state, open, reviewing, error, busy, stale, round, conflict, selectedId, openReview, refresh, optimize, retry, keep, adopt }
}
