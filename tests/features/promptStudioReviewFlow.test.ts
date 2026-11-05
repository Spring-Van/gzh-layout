import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, type EffectScope } from 'vue'
import { usePromptStudioStore } from '../../src/stores/promptStudio'
import { usePromptReviewFlow } from '../../src/features/prompt-studio/services/usePromptReviewFlow'
import { createReviewContext, restoreReviewRounds } from '../../src/features/prompt-studio/services/promptReviewService'
import { applyAdvice, reviewPrompt, type PromptRuleResult } from '../../src/features/prompt-studio/services/promptStudioService'
import { DEFAULT_RULES } from '../../src/features/prompt-studio/rules'
import type { PromptReview, PromptReviewState } from '../../src/features/prompt-studio/types'
import type { ModelConfig } from '../../src/modules/comic/types'

vi.mock('../../src/stores/promptStudio', () => ({ usePromptStudioStore: vi.fn() }))
vi.mock('../../src/features/prompt-studio/services/promptStudioService', () => ({ reviewPrompt: vi.fn(), applyAdvice: vi.fn() }))

const scopes: EffectScope[] = []
const configured: ModelConfig = {
  id: 'model-a', name: '测试文本模型', category: 'llm',
  model: 'model-a-v1', baseUrl: 'https://model.example.test/v1', apiKey: 'test-only-key',
  apiFormat: 'openai', openaiExtraParams: '{"reasoning_effort":"low"}',
  sortOrder: 0, createdAt: 1, updatedAt: 1,
}
const original = '你是编辑。\n请根据 {{主题}} 输出三条建议。'
let store: {
  selectedModel: ModelConfig; models: ModelConfig[]; rules: typeof DEFAULT_RULES
  activeSessionId: string; activeVersionId: string | null
}

/** 每次使用真实五维结构，便于辨别后续优化使用了哪次评分。 */
function review(deduction = 6): PromptReview {
  return {
    total: 100 - deduction * 5, level: deduction > 5 ? '合格' : '良好', modelName: configured.name,
    items: ['结构', '约束', '输出格式', '变量', '可执行性'].map((label, index) => ({
      label, max: [25, 20, 20, 15, 20][index], score: [25, 20, 20, 15, 20][index] - deduction, comment: `扣分${deduction}`,
    })),
    advice: `评分${100 - deduction * 5}的建议`, issues: [{ message: `问题${deduction}`, fix: `改法${deduction}` }],
    blockers: [],
  }
}

/** 用作用域模拟组件宿主与双向回传，不依赖 DOM 环境。 */
function setup(rated = true) {
  const initial: PromptReviewState = {
    review: rated ? review() : null, content: rated ? original : '',
    context: rated ? createReviewContext(store.selectedModel, store.rules) : null, rounds: [],
  }
  const props = reactive({ state: initial, content: original, sessionId: 'session-a', projectId: null as string | null, origin: 'manual' as const, disabled: false })
  const changed = vi.fn((next: PromptReviewState) => { props.state = next })
  const adopted = vi.fn(async (_id: string) => {})
  const scope = effectScope()
  scopes.push(scope)
  const flow = scope.run(() => usePromptReviewFlow(props, changed, adopted))!
  return { props, changed, adopted, scope, flow }
}

/** 控制异步返回顺序，覆盖切会话和内容手改的竞态。 */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(accept => { resolve = accept })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  store = reactive({ selectedModel: { ...configured }, models: [{ ...configured }], rules: { ...DEFAULT_RULES }, activeSessionId: 'session-a', activeVersionId: null })
  vi.mocked(usePromptStudioStore).mockReturnValue(store as unknown as ReturnType<typeof usePromptStudioStore>)
  vi.mocked(applyAdvice).mockResolvedValue({ success: true, data: `${original}\n不确定时说明信息不足。` })
  vi.mocked(reviewPrompt).mockResolvedValue({ success: true, data: review(4) })
})
afterEach(() => { scopes.splice(0).forEach(scope => scope.stop()) })

/** 一次点击只执行一次优化与复评，正文在显式采用前不变。 */
async function finishRound(flow: ReturnType<typeof usePromptReviewFlow>): Promise<void> {
  await vi.waitFor(() => expect(flow.busy.value).toBe(false))
  await nextTick()
}

describe('prompt studio review flow', () => {
  it('freezes the requested content and rules, and keeps the dialog open after scoring', async () => {
    const pending = deferred<PromptRuleResult<PromptReview>>()
    vi.mocked(reviewPrompt).mockReturnValueOnce(pending.promise)
    const { props, flow } = setup(false)
    flow.openReview()
    props.content = '请求后编辑的正文'
    store.rules.review = '后来修改的规则'
    pending.resolve({ success: true, data: review() })
    await finishRound(flow)
    expect(flow.open.value).toBe(true)
    expect(flow.state.value.content).toBe(original)
    expect(flow.stale.value).toBe(true)
    expect(flow.state.value.context?.rules.review).toBe(DEFAULT_RULES.review)
    expect(JSON.stringify(flow.state.value.context)).not.toContain(configured.apiKey)
    flow.optimize()
    expect(applyAdvice).not.toHaveBeenCalled()
  })

  it('generates directly from final content and automatically reviews without adopting', async () => {
    const { props, adopted, flow } = setup()
    flow.openReview()
    flow.optimize()
    await finishRound(flow)
    const item = flow.round.value!
    expect(applyAdvice).toHaveBeenCalledTimes(1)
    expect(vi.mocked(applyAdvice).mock.calls[0][1]).toBe(original)
    expect(reviewPrompt).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reviewPrompt).mock.calls[0][1]).toBe(item.candidateContent)
    expect(item.status).toBe('ready')
    expect(item.candidateReview?.total).toBe(80)
    expect(item.sourceReview.total).toBe(70)
    expect(props.content).toBe(original)
    expect(flow.state.value.review?.total).toBe(70)
    expect(adopted).not.toHaveBeenCalled()
    expect(flow.open.value).toBe(true)
  })

  it('resolves updated credentials but keeps the frozen model identity and scoring rules', async () => {
    const { flow } = setup()
    store.models[0] = { ...configured, name: '后来改名', model: 'model-a-v2', apiKey: 'updated-test-key', baseUrl: 'https://changed.example.test', apiFormat: 'claude', openaiExtraParams: 'changed' }
    store.selectedModel = { ...configured, id: 'model-b', model: 'model-b-v1' }
    store.rules.review = '后来修改的评分规则'
    flow.optimize()
    await finishRound(flow)
    const model = vi.mocked(reviewPrompt).mock.calls[0][0]
    expect(model).toMatchObject({ name: configured.name, model: configured.model, baseUrl: configured.baseUrl, apiKey: 'updated-test-key', apiFormat: 'openai', openaiExtraParams: configured.openaiExtraParams })
    expect(vi.mocked(reviewPrompt).mock.calls[0][2]?.review).toBe(DEFAULT_RULES.review)
  })

  it('retains a candidate after review failure and retries scoring only', async () => {
    vi.mocked(reviewPrompt).mockResolvedValueOnce({ success: false, error: '评分暂时失败' })
    const { props, flow } = setup()
    flow.optimize()
    await finishRound(flow)
    const candidate = flow.round.value!.candidateContent
    expect(flow.round.value?.status).toBe('review-error')
    expect(candidate).not.toBe('')
    flow.retry()
    await finishRound(flow)
    expect(applyAdvice).toHaveBeenCalledTimes(1)
    expect(reviewPrompt).toHaveBeenCalledTimes(2)
    expect(vi.mocked(reviewPrompt).mock.calls[1][1]).toBe(candidate)
    expect(flow.round.value?.status).toBe('ready')
    expect(props.content).toBe(original)
  })

  it('retains the source after generation failure and regenerates only on user retry', async () => {
    vi.mocked(applyAdvice).mockResolvedValueOnce({ success: false, error: '生成失败' })
    const { props, flow } = setup()
    flow.optimize()
    await finishRound(flow)
    expect(flow.round.value?.status).toBe('generation-error')
    expect(reviewPrompt).not.toHaveBeenCalled()
    expect(props.content).toBe(original)
    flow.retry()
    await finishRound(flow)
    expect(applyAdvice).toHaveBeenCalledTimes(2)
    expect(reviewPrompt).toHaveBeenCalledTimes(1)
  })

  it('continues from the candidate and its new review, even when the next score declines', async () => {
    const { props, adopted, flow } = setup()
    flow.optimize()
    await finishRound(flow)
    const parent = flow.round.value!
    vi.mocked(reviewPrompt).mockResolvedValueOnce({ success: true, data: review(7) })
    vi.mocked(applyAdvice).mockResolvedValueOnce({ success: true, data: `${parent.candidateContent}\n新增约束。` })
    flow.optimize(true)
    await finishRound(flow)
    expect(vi.mocked(applyAdvice).mock.calls[1][1]).toBe(parent.candidateContent)
    expect(vi.mocked(applyAdvice).mock.calls[1][2]).toContain('评分80的建议')
    expect(flow.round.value?.parentRoundId).toBe(parent.id)
    expect(flow.round.value?.sourceReview.total).toBe(80)
    expect(flow.round.value?.candidateReview?.total).toBe(65)
    expect(flow.state.value.rounds).toHaveLength(2)
    expect(props.content).toBe(original)
    expect(adopted).not.toHaveBeenCalled()
    expect(applyAdvice).toHaveBeenCalledTimes(2)
  })

  it('records keeping the source and restores the latest history when reopened', async () => {
    const { props, flow } = setup()
    flow.optimize()
    await finishRound(flow)
    flow.keep()
    const id = flow.round.value!.id
    flow.open.value = false
    flow.selectedId.value = null
    flow.openReview()
    expect(flow.round.value?.id).toBe(id)
    expect(flow.round.value?.decision).toBe('kept')
    expect(props.content).toBe(original)
  })

  it('blocks old scores without context, conflicting drafts and identical candidates', async () => {
    const { props, flow, adopted } = setup()
    props.state = { ...props.state, context: null }
    await nextTick()
    flow.optimize()
    expect(applyAdvice).not.toHaveBeenCalled()
    await flow.refresh()
    vi.mocked(applyAdvice).mockResolvedValueOnce({ success: true, data: original })
    flow.optimize()
    await finishRound(flow)
    await flow.adopt()
    expect(adopted).not.toHaveBeenCalled()
    props.content = '后来手改的正文'
    flow.optimize(true)
    expect(applyAdvice).toHaveBeenCalledTimes(1)
    expect(flow.conflict.value).toBe(true)
  })

  it('does not lose the candidate or close the dialog when saving adoption fails', async () => {
    const { adopted, props, flow } = setup()
    flow.openReview()
    flow.optimize()
    await finishRound(flow)
    adopted.mockRejectedValueOnce(new Error('磁盘写入失败'))
    await flow.adopt()
    expect(flow.error.value).toBe('磁盘写入失败')
    expect(flow.round.value?.decision).toBe('pending')
    expect(flow.round.value?.candidateReview).not.toBeNull()
    expect(props.content).toBe(original)
    expect(flow.busy.value).toBe(false)
    expect(flow.open.value).toBe(true)
  })

  it('keeps the dialog open and continues from the adopted version after the parent syncs it', async () => {
    const { adopted, props, flow } = setup()
    flow.openReview()
    flow.optimize()
    await finishRound(flow)
    const candidate = flow.round.value!
    adopted.mockImplementationOnce(async id => {
      expect(id).toBe(candidate.id)
      props.content = candidate.candidateContent
      props.projectId = 'project-a'
      store.activeVersionId = 'version-a'
      props.state = {
        review: candidate.candidateReview, content: candidate.candidateContent, context: candidate.context,
        rounds: props.state.rounds.map(item => item.id === id
          ? { ...item, baseProjectId: 'project-a', candidateVersionId: 'version-a', decision: 'adopted' }
          : item),
      }
    })
    await flow.adopt()
    await nextTick()
    expect(flow.open.value).toBe(true)
    expect(flow.conflict.value).toBe(false)
    expect(flow.state.value.review?.total).toBe(80)
    expect(flow.round.value?.decision).toBe('adopted')
    expect(flow.round.value?.sourceContent).toBe(original)
    expect(flow.round.value?.sourceReview.total).toBe(70)
    vi.mocked(applyAdvice).mockResolvedValueOnce({ success: true, data: `${candidate.candidateContent}\n再次优化。` })
    flow.optimize(true)
    await finishRound(flow)
    expect(vi.mocked(applyAdvice).mock.calls[1][1]).toBe(candidate.candidateContent)
    expect(flow.round.value?.sourceVersionId).toBe('version-a')
    expect(flow.round.value?.sourceReview.total).toBe(80)
    expect(props.content).toBe(candidate.candidateContent)
    expect(adopted).toHaveBeenCalledTimes(1)
  })

  it('ignores async responses after switching sessions or disposing the host', async () => {
    const pending = deferred<PromptRuleResult<PromptReview>>()
    vi.mocked(reviewPrompt).mockReturnValueOnce(pending.promise)
    const { props, changed, flow } = setup(false)
    const request = flow.refresh()
    props.sessionId = 'session-b'
    store.activeSessionId = 'session-b'
    props.state = { review: null, content: '', context: null, rounds: [] }
    await nextTick()
    pending.resolve({ success: true, data: review() })
    await request
    expect(changed).not.toHaveBeenCalled()
    expect(flow.state.value.review).toBeNull()
    const disposed = deferred<PromptRuleResult<PromptReview>>()
    vi.mocked(reviewPrompt).mockReturnValueOnce(disposed.promise)
    const next = setup(false)
    store.activeSessionId = 'session-a'
    const running = next.flow.refresh()
    next.scope.stop()
    disposed.resolve({ success: true, data: review() })
    await running
    expect(next.changed).not.toHaveBeenCalled()
  })

  it('releases the busy lock even when the active session changed before the response landed', async () => {
    /**
     * 回归：`reviewing` 曾经只在「token 与 session 都还对得上」时复位。
     * 切/删/新建会话后旧请求返回，session 已变 → 永远停在 busy=true，
     * 宿主拿到的 reviewBusy 也就永远为真，输入框与会话栏全部锁死。
     */
    const pending = deferred<PromptRuleResult<PromptReview>>()
    vi.mocked(reviewPrompt).mockReturnValueOnce(pending.promise)
    const { flow } = setup(false)
    const request = flow.refresh()
    expect(flow.busy.value).toBe(true)
    // 只改 store 里的活动会话（prop 尚未刷新），模拟切会话瞬间的竞态
    store.activeSessionId = 'session-b'
    pending.resolve({ success: true, data: review() })
    await request
    expect(flow.busy.value).toBe(false)
  })

  it('restores interrupted work without sending another request automatically', async () => {
    const { flow } = setup()
    flow.optimize()
    await finishRound(flow)
    const item = flow.round.value!
    const restored = restoreReviewRounds([{ ...item, status: 'reviewing', candidateReview: null }, { ...item, id: 'empty', status: 'generating', candidateContent: '', candidateReview: null }])
    expect(restored[0]).toMatchObject({ status: 'interrupted', candidateContent: item.candidateContent, candidateReview: null })
    expect(restored[0].error).toContain('仅重试评分')
    expect(restored[1].error).toContain('重新生成')
    expect(applyAdvice).toHaveBeenCalledTimes(1)
    expect(reviewPrompt).toHaveBeenCalledTimes(1)
  })
})
