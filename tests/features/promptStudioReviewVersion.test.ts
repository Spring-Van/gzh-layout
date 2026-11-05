/** 评分候选稿采用回归：版本计划、串行落盘、失败回退与会话恢复。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createGenerateStages } from '../../src/features/prompt-studio/types';
import type {
  PromptProject, PromptReview, PromptReviewContext, PromptReviewRound,
  PromptStudioPayload, PromptVersion, StudioSession,
} from '../../src/features/prompt-studio/types';
import {
  planReviewAdoption, type PromptReviewAdoption,
} from '../../src/features/prompt-studio/services/promptReviewVersion';
import { usePromptStudioStore } from '../../src/stores/promptStudio';

/** 只隔离 IO 与模型调用，使用真实的计划、Pinia store 和中断恢复逻辑。 */
const io = vi.hoisted(() => ({
  load: vi.fn<() => Promise<PromptStudioPayload>>(),
  save: vi.fn<(payload: PromptStudioPayload) => Promise<void>>(),
  models: vi.fn(),
  applyAdvice: vi.fn(),
}));
vi.mock('../../src/api/comic', () => ({ comicDb: { getAllModelConfigs: io.models } }));
vi.mock('../../src/features/prompt-studio/services/promptStudioApi', () => ({
  loadPromptStudio: io.load, savePromptStudio: io.save,
}));
vi.mock('../../src/features/prompt-studio/services/promptStudioService', () => ({ applyAdvice: io.applyAdvice }));

const NOW = 1_700_000_000_000;
const metadata = { title: ' 新标题 ', domain: 'text' } as const;
const context: PromptReviewContext = {
  model: {
    id: 'model-1', name: '冻结模型', model: 'test-model', baseUrl: 'https://example.invalid',
    apiFormat: 'openai', bypassProxy: true, openaiExtraParams: '{"temperature":0.2}',
  },
  rules: { system: '冻结系统规则', review: '冻结评分规则', apply: '冻结改写规则' },
  createdAt: 1,
};

/** 最小项目，保留标签以检查采用不会覆盖原有元信息。 */
function project(): PromptProject {
  return { id: 'p1', title: '原标题', domain: 'text', tags: ['回归'], createdAt: 1, updatedAt: 2 };
}

/** 默认 V1；可模拟手改前的快照或错误的候选版本引用。 */
function version(patch: Partial<PromptVersion> = {}): PromptVersion {
  return { id: 'v1', projectId: 'p1', content: '原稿', source: 'generated', createdAt: 10, ...patch };
}

/** 评分正文成对保存，包含可验证的维度、问题和建议。 */
function review(total: number): PromptReview {
  return {
    total, level: '良好', items: [{ label: '结构', score: total, max: 100, comment: '明确格式' }],
    advice: '补充输出约束', issues: [{ message: '格式不明确', fix: '给出输出契约' }], blockers: [],
    modelName: context.model.name,
  };
}

/** 默认第一轮已经复评但尚未采用。 */
function round(patch: Partial<PromptReviewRound> = {}): PromptReviewRound {
  return {
    id: 'r1', baseContent: '原稿', sourceContent: '原稿', sourceReview: review(60), sourceOrigin: 'manual',
    candidateContent: '候选一', candidateReview: review(80), context, status: 'ready', decision: 'pending',
    error: '', createdAt: 20, updatedAt: 21, ...patch,
  };
}

/** 第二轮直接基于第一轮的未采用候选稿，而不是编辑区原稿。 */
function secondRound(patch: Partial<PromptReviewRound> = {}): PromptReviewRound {
  return round({
    id: 'r2', parentRoundId: 'r1', sourceContent: '候选一', sourceReview: review(80),
    candidateContent: '候选二', candidateReview: review(95), ...patch,
  });
}

/** 完整优化会话，用于验证评分闭环字段的保存与读取。 */
function session(patch: Partial<StudioSession> = {}): StudioSession {
  return {
    id: 's1', title: '评分优化', mode: 'optimize', messages: [], stages: createGenerateStages(),
    draftContent: '原稿', draftTitle: '原标题', draftOrigin: 'manual', resultStage: 'final', completed: true,
    projectId: 'p1', versionId: 'v1', optimize: { payload: null, feedback: '只修格式' }, optimizeStage: 'final',
    review: review(60), reviewedContent: '原稿', reviewContext: context,
    reviewRounds: [round({ baseProjectId: 'p1', sourceVersionId: 'v1' })], createdAt: 10, updatedAt: 20, ...patch,
  };
}

/** 模拟调用方提交的已采用会话，不在测试中重写 store 业务逻辑。 */
function adoptedSession(original: StudioSession, plan: PromptReviewAdoption): StudioSession {
  return {
    ...original, draftContent: plan.version.content, draftOrigin: 'optimized',
    projectId: plan.project.id, versionId: plan.version.id, reviewRounds: plan.rounds,
    reviewedContent: plan.version.content,
    review: plan.rounds.find(item => item.candidateVersionId === plan.version.id)?.candidateReview,
  };
}

/** 直接注入已加载状态，不让测试准备过程额外触发保存。 */
function seededStore() {
  const store = usePromptStudioStore();
  const original = session();
  store.projects = [project()];
  store.versions = [version()];
  store.sessions = [original, session({ id: 'other-session', title: '另一会话' })];
  store.activeProjectId = 'p1';
  store.activeVersionId = 'v1';
  store.activeSessionId = 'other-session';
  return { store, original };
}

beforeEach(() => {
  setActivePinia(createPinia());
  io.load.mockReset().mockResolvedValue({ projects: [], versions: [], runs: [] });
  io.save.mockReset().mockResolvedValue(undefined);
  io.models.mockReset().mockResolvedValue([]);
  io.applyAdvice.mockReset();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => vi.restoreAllMocks());

describe('planReviewAdoption', () => {
  it('直接采用第二轮时补齐原稿和未采用的中间候选，且不修改输入', () => {
    const projects: PromptProject[] = [];
    const versions: PromptVersion[] = [];
    const history = [round(), secondRound()];
    const before = structuredClone({ projects, versions, history });
    const plan = planReviewAdoption(projects, versions, null, null, history, 'r2', metadata);
    const [source, middle, adopted] = plan.versions;

    expect(plan.projects).toEqual([plan.project]);
    expect(plan.project).toMatchObject({ title: '新标题', domain: 'text', createdAt: NOW, updatedAt: NOW });
    expect(plan.versions.map(item => [item.content, item.source, item.modelId])).toEqual([
      ['原稿', 'manual', 'model-1'], ['候选一', 'optimized', 'model-1'], ['候选二', 'optimized', 'model-1'],
    ]);
    expect(plan.versions.map(item => item.parentId)).toEqual([undefined, source.id, middle.id]);
    expect(plan.versions.every(item => item.projectId === plan.project.id)).toBe(true);
    expect(plan.versions.map(item => item.createdAt)).toEqual([NOW, NOW + 1, NOW + 2]);
    expect(plan.version).toBe(adopted);
    expect(plan.rounds).toMatchObject([
      { sourceVersionId: source.id, candidateVersionId: middle.id, decision: 'pending', baseProjectId: plan.project.id },
      { sourceVersionId: middle.id, candidateVersionId: adopted.id, decision: 'adopted', baseProjectId: plan.project.id },
    ]);
    expect({ projects, versions, history }).toEqual(before);
  });

  it('已有 V1 手改后仍先保存原稿快照，时间戳必须超过现有版本并保持链序', () => {
    const current = version({ createdAt: NOW + 100 });
    const history = [
      round({ baseContent: '手改原稿', sourceContent: '手改原稿', sourceVersionId: current.id }),
      secondRound({ baseContent: '手改原稿' }),
    ];
    const projects = [project()];
    const versions = [current];
    const before = structuredClone({ projects, versions, history });
    const plan = planReviewAdoption(projects, versions, 'p1', current.id, history, 'r2', metadata);
    const [existing, snapshot, middle, adopted] = plan.versions;
    expect(existing).toEqual(current);
    expect(plan.versions.map(item => item.content)).toEqual(['原稿', '手改原稿', '候选一', '候选二']);
    expect(plan.versions.map(item => item.parentId)).toEqual([undefined, current.id, snapshot.id, middle.id]);
    expect(snapshot.source).toBe('manual');
    expect(plan.rounds[0].sourceVersionId).toBe(snapshot.id);
    expect(plan.rounds[1].sourceVersionId).toBe(middle.id);
    expect(plan.version).toBe(adopted);
    expect(plan.versions.map(item => item.createdAt)).toEqual([NOW + 100, NOW + 101, NOW + 102, NOW + 103]);
    expect(plan.project).toEqual({ ...projects[0], title: '新标题', updatedAt: NOW });
    expect({ projects, versions, history }).toEqual(before);
  });

  it.each(['sourceVersionId', 'activeVersionId'] as const)('通过 %s 复用正文一致的原稿', (reference) => {
    const current = version();
    const history = [round(reference === 'sourceVersionId' ? { sourceVersionId: current.id } : {})];
    const activeId = reference === 'activeVersionId' ? current.id : null;
    const plan = planReviewAdoption([project()], [current], 'p1', activeId, history, 'r1', metadata);
    expect(plan.versions).toHaveLength(2);
    expect(plan.versions[0]).toBe(current);
    expect(plan.version.parentId).toBe(current.id);
    expect(plan.rounds[0].sourceVersionId).toBe(current.id);
  });

  it('原稿引用属于其他项目时，只复用当前项目中正文一致的版本', () => {
    const current = version();
    const foreign = version({ id: 'foreign-v1', projectId: 'other-project' });
    const history = [round({ sourceVersionId: foreign.id })];
    const plan = planReviewAdoption([project()], [foreign, current], 'p1', current.id, history, 'r1', metadata);
    expect(plan.versions).toHaveLength(3);
    expect(plan.versions.slice(0, 2)).toEqual([foreign, current]);
    expect(plan.rounds[0].sourceVersionId).toBe(current.id);
    expect(plan.version.parentId).toBe(current.id);
  });

  it.each([true, false])('首轮正文未变时，采用下一轮不重复保存相同正文（已有项目：%s）', (existing) => {
    const projects = existing ? [project()] : [];
    const versions = existing ? [version()] : [];
    const history = [
      round({ candidateContent: '原稿', sourceVersionId: existing ? 'v1' : undefined }),
      secondRound({ sourceContent: '原稿' }),
    ];
    const plan = planReviewAdoption(projects, versions, existing ? 'p1' : null,
      existing ? 'v1' : null, history, 'r2', metadata);
    const [source, adopted] = plan.versions;
    expect(plan.versions.map(item => item.content)).toEqual(['原稿', '候选二']);
    expect(adopted.parentId).toBe(source.id);
    expect(plan.rounds[0]).toMatchObject({ sourceVersionId: source.id, candidateVersionId: source.id });
    expect(plan.rounds[1]).toMatchObject({ sourceVersionId: source.id, candidateVersionId: adopted.id, decision: 'adopted' });
  });

  it('复用已保存且正文一致的中间候选，不重复创建原稿或中间版本', () => {
    const current = version();
    const middle = version({ id: 'v2', content: '候选一', source: 'optimized', parentId: current.id, createdAt: 11 });
    const history = [round({ sourceVersionId: current.id, candidateVersionId: middle.id }), secondRound()];
    const plan = planReviewAdoption([project()], [current, middle], 'p1', current.id, history, 'r2', metadata);
    expect(plan.versions).toHaveLength(3);
    expect(plan.versions.slice(0, 2)).toEqual([current, middle]);
    expect(plan.version.parentId).toBe(middle.id);
    expect(plan.rounds[1].sourceVersionId).toBe(middle.id);
  });

  it.each<[string, Partial<PromptVersion>]>([
    ['正文不一致', { content: '过期候选稿' }], ['属于其他项目', { projectId: 'other-project' }],
  ])('中间候选引用%s时不可复用', (_label, patch) => {
    const current = version();
    const stale = version({ id: 'v2', content: '候选一', source: 'optimized', ...patch });
    const history = [round({ sourceVersionId: current.id, candidateVersionId: stale.id }), secondRound()];
    const plan = planReviewAdoption([project()], [current, stale], 'p1', current.id, history, 'r2', metadata);
    expect(plan.versions).toHaveLength(4);
    const middle = plan.versions[2];
    expect(middle).toMatchObject({ content: '候选一', projectId: 'p1', parentId: current.id, source: 'optimized' });
    expect(middle.id).not.toBe(stale.id);
    expect(plan.version.parentId).toBe(middle.id);
    expect(plan.rounds[0].candidateVersionId).toBe(middle.id);
  });

  it.each<[string, Partial<PromptReviewRound>]>([
    ['未复评', { candidateReview: null }], ['生成中', { status: 'generating' }],
    ['复评中', { status: 'reviewing' }], ['生成失败', { status: 'generation-error' }],
    ['复评失败', { status: 'review-error' }], ['中断', { status: 'interrupted' }],
    ['空候选', { candidateContent: ' \n ' }], ['重复正文', { candidateContent: '原稿' }],
    ['已采用', { decision: 'adopted' }], ['轮次不存在', { id: 'missing' }],
  ])('拒绝%s的采用计划', (_label, patch) => {
    expect(() => planReviewAdoption([], [], null, null, [round(patch)], 'r1', metadata))
      .toThrow('这轮候选稿还不能采用，请先完成复评。');
  });
});

describe('promptStudio store · 评分采用持久化', () => {
  it('采用在已有保存之后串行执行，版本与会话状态只追加一次完整落盘', async () => {
    const { store, original } = seededStore();
    const plan = planReviewAdoption(store.projects, store.versions, 'p1', 'v1', original.reviewRounds!, 'r1', metadata);
    const adopted = adoptedSession(original, plan);
    let release!: () => void;
    io.save.mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
    store.saveSession(original);
    const committing = store.saveReviewAdoption(plan, adopted);
    await Promise.resolve();

    expect(io.save).toHaveBeenCalledTimes(1);
    expect(io.save.mock.calls[0][0].versions).toEqual([version()]);
    expect(io.save.mock.calls[0][0].sessions?.[0].reviewRounds?.[0].decision).toBe('pending');
    release();
    await committing;
    expect(io.save).toHaveBeenCalledTimes(2);
    const payload = io.save.mock.calls[1][0];
    expect(payload.projects).toEqual(plan.projects);
    expect(payload.versions).toEqual(plan.versions);
    expect(payload.sessions?.[0]).toEqual(adopted);
    expect(payload.sessions?.[1].id).toBe('other-session');
    expect(payload.activeSessionId).toBe(original.id);
    expect([store.activeProjectId, store.activeVersionId, store.activeSessionId])
      .toEqual([plan.project.id, plan.version.id, original.id]);
  });

  it.each([true, false])('写库 rejection 回退全部状态，重试不重复版本（已有项目：%s）', async (existing) => {
    const { store, original } = seededStore();
    if (!existing) { store.activeProjectId = null; store.activeVersionId = null; }
    const previous = { projects: store.projects, versions: store.versions, sessions: store.sessions };
    const selection = [store.activeProjectId, store.activeVersionId, store.activeSessionId];
    const makePlan = () => planReviewAdoption(
      store.projects, store.versions, store.activeProjectId, store.activeVersionId,
      store.sessions[0].reviewRounds!, 'r1', metadata,
    );
    const failedPlan = makePlan();
    io.save.mockRejectedValueOnce(new Error('write failed'));
    await expect(store.saveReviewAdoption(failedPlan, adoptedSession(original, failedPlan)))
      .rejects.toThrow('write failed');

    expect(io.save).toHaveBeenCalledTimes(1);
    expect(store.projects).toBe(previous.projects);
    expect(store.versions).toBe(previous.versions);
    expect(store.sessions).toBe(previous.sessions);
    expect([store.activeProjectId, store.activeVersionId, store.activeSessionId]).toEqual(selection);
    expect(store.sessions[0].draftContent).toBe('原稿');
    expect(store.sessions[0].reviewRounds?.[0].decision).toBe('pending');
    expect(store.error).toBe('write failed');
    const retry = makePlan();
    await store.saveReviewAdoption(retry, adoptedSession(store.sessions[0], retry));
    expect(io.save).toHaveBeenCalledTimes(2);
    expect(store.projects).toHaveLength(previous.projects.length + (existing ? 0 : 1));
    expect(store.versions).toHaveLength(previous.versions.length + (existing ? 1 : 2));
    expect(store.versions.filter(item => item.projectId === store.activeProjectId).map(item => item.content))
      .toEqual(['原稿', '候选一']);
    expect(new Set(store.versions.map(item => item.id)).size).toBe(store.versions.length);
    expect(store.sessions).toHaveLength(2);
    expect(store.sessions[0].reviewRounds?.[0].decision).toBe('adopted');
    expect(store.activeVersionId).toBe(retry.version.id);
    expect(store.error).toBeNull();
  });

  it.each(['sessions', 'session'] as const)('从 %s 加载保留评分字段，中断候选仅需复评，保存后仍可恢复', async (field) => {
    const generating = round({ id: 'generating', status: 'generating', candidateContent: '', candidateReview: null });
    const reviewing = round({ id: 'reviewing', status: 'reviewing', candidateContent: '保留候选', candidateReview: null });
    const ready = round({ id: 'ready' });
    const stored = session({ optimizeStage: 'advice', reviewRounds: [generating, reviewing, ready] });
    const before = structuredClone(stored);
    io.load.mockResolvedValueOnce({
      projects: [project()], versions: [version()], runs: [], activeSessionId: stored.id,
      ...(field === 'sessions' ? { sessions: [stored] } : { session: stored }),
    });
    const store = usePromptStudioStore();
    await store.load();
    const restored = store.sessions[0];
    expect(restored).toMatchObject({
      ...stored,
      reviewRounds: [
        { ...generating, status: 'interrupted', updatedAt: NOW,
          error: '上次生成已中断，原稿与原评分已保留，可重新生成候选稿。' },
        { ...reviewing, status: 'interrupted', updatedAt: NOW,
          error: '上次复评已中断，候选稿已保留，可仅重试评分。' },
        ready,
      ],
    });
    expect(store.activeSessionId).toBe(stored.id);
    expect(stored).toEqual(before);
    expect(io.save).not.toHaveBeenCalled();
    expect(io.applyAdvice).not.toHaveBeenCalled();
    store.saveSession(restored);
    await vi.waitFor(() => expect(io.save).toHaveBeenCalledTimes(1));
    const saved = io.save.mock.calls[0][0];
    expect(saved.sessions?.[0]).toMatchObject({
      review: stored.review, reviewedContent: stored.reviewedContent, reviewContext: context,
      reviewRounds: restored.reviewRounds, optimizeStage: 'advice', optimize: stored.optimize,
    });
    setActivePinia(createPinia());
    io.load.mockResolvedValueOnce(saved);
    const reloaded = usePromptStudioStore();
    await reloaded.load();
    expect(reloaded.activeSession).toEqual(saved.sessions?.[0]);
    expect(io.save).toHaveBeenCalledTimes(1);
    expect(io.applyAdvice).not.toHaveBeenCalled();
  });
});
