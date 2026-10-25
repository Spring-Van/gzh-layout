import { describe, expect, it } from 'vitest';
import { buildOverwriteActiveSlotPatch, createGenPromptSlot, normalizeGenPromptSlot, resolveActiveGenSlot, slotAttachShared, slotUseAssetRefs } from '../../src/modules/comic/utils/genPromptSlots';
import type { GenPromptSlot } from '../../src/modules/comic/types';

/**
 * 候选提示词条的读取口径：界面（编辑态）与生图（只读态）必须拿到**同一条**，
 * 否则会出现「界面显示第 1 条、发出去的却是另一条」这种最难查的错位。
 */

const slot = (id: string, text: string, patch: Partial<GenPromptSlot> = {}): GenPromptSlot =>
  ({ ...createGenPromptSlot(id, text), ...patch });

describe('resolveActiveGenSlot — 选中哪条就发哪条', () => {
  it('命中 activeGenPromptId 时返回那一条', () => {
    const slots = [slot('a', '第一条'), slot('b', '第二条')];
    expect(resolveActiveGenSlot({ genPrompts: slots, activeGenPromptId: 'b' }).text).toBe('第二条');
  });

  it('activeGenPromptId 悬空（条已删）时回落到第 1 条', () => {
    const slots = [slot('a', '第一条'), slot('b', '第二条')];
    expect(resolveActiveGenSlot({ genPrompts: slots, activeGenPromptId: 'deleted' }).id).toBe('a');
  });

  it('没有 genPrompts 时返回虚拟条：正文取 imagePrompt、开关全开', () => {
    const resolved = resolveActiveGenSlot({ imagePrompt: '老数据的描述' });
    expect(resolved.text).toBe('老数据的描述');
    expect(resolved.attachShared).toBe(true);
    expect(resolved.useAssetRefs).toBe(true);
    expect(resolved.id).toBe('');
  });

  it('genPrompts 为空数组时同样回落到 imagePrompt（新字段刚加上时的中间态）', () => {
    expect(resolveActiveGenSlot({ genPrompts: [], imagePrompt: '描述' }).text).toBe('描述');
  });

  it('完全没有工件时返回空正文，而不是抛错', () => {
    expect(resolveActiveGenSlot(undefined).text).toBe('');
    expect(resolveActiveGenSlot(null).text).toBe('');
  });
});

describe('buildOverwriteActiveSlotPatch — 写回必须对齐读口径', () => {
  it('没有候选条时只写 imagePrompt（单输入框时代口径）', () => {
    expect(buildOverwriteActiveSlotPatch({ imagePrompt: '旧' }, '新')).toEqual({ imagePrompt: '新' });
    expect(buildOverwriteActiveSlotPatch(undefined, '新')).toEqual({ imagePrompt: '新' });
    expect(buildOverwriteActiveSlotPatch({ genPrompts: [] }, '新')).toEqual({ imagePrompt: '新' });
  });

  it('有候选条时覆盖当前选中条的正文（而不是 imagePrompt）', () => {
    const slots = [slot('a', '第一条'), slot('b', '第二条')];
    const patch = buildOverwriteActiveSlotPatch({ genPrompts: slots, activeGenPromptId: 'b' }, '导入的提示词');
    expect(patch.genPrompts?.find((s) => s.id === 'b')?.text).toBe('导入的提示词');
    expect(patch.genPrompts?.find((s) => s.id === 'a')?.text).toBe('第一条');
    expect(patch.activeGenPromptId).toBe('b');
    // 只覆盖非第 1 条时不动 imagePrompt（与卡片镜像不变式一致：imagePrompt ≡ 第 1 条）
    expect(patch.imagePrompt).toBeUndefined();
    // 写回后读口径必须立刻看到新正文
    expect(resolveActiveGenSlot({ genPrompts: patch.genPrompts, activeGenPromptId: patch.activeGenPromptId }).text).toBe('导入的提示词');
  });

  it('覆盖第 1 条时同步镜像 imagePrompt', () => {
    const slots = [slot('a', '第一条'), slot('b', '第二条')];
    const patch = buildOverwriteActiveSlotPatch({ genPrompts: slots, activeGenPromptId: 'a' }, '新正文');
    expect(patch.imagePrompt).toBe('新正文');
  });

  it('activeGenPromptId 悬空时覆盖第 1 条并锚定选中', () => {
    const slots = [slot('a', '第一条'), slot('b', '第二条')];
    const patch = buildOverwriteActiveSlotPatch({ genPrompts: slots, activeGenPromptId: 'deleted' }, '新正文');
    expect(patch.genPrompts?.find((s) => s.id === 'a')?.text).toBe('新正文');
    expect(patch.activeGenPromptId).toBe('a');
    expect(patch.imagePrompt).toBe('新正文');
  });

  it('text 为 null 的脏条也能安全覆盖', () => {
    const slots = [{ id: 'a', text: null as unknown as string, attachShared: true }];
    const patch = buildOverwriteActiveSlotPatch({ genPrompts: slots }, '新正文');
    expect(patch.genPrompts?.[0].text).toBe('新正文');
  });
});

describe('开关口径 — 缺省一律按「开」', () => {
  it('缺字段 / undefined 都算开（旧数据不会变成什么都不发）', () => {
    expect(slotAttachShared(undefined)).toBe(true);
    expect(slotAttachShared(null)).toBe(true);
    expect(slotAttachShared({ id: 'a', text: '' })).toBe(true);
    expect(slotUseAssetRefs({ id: 'a', text: '' })).toBe(true);
  });

  it('显式 false 才算关', () => {
    expect(slotAttachShared({ id: 'a', text: '', attachShared: false })).toBe(false);
    expect(slotUseAssetRefs({ id: 'a', text: '', useAssetRefs: false })).toBe(false);
  });
});

describe('createGenPromptSlot — 新建条默认值', () => {
  it('开关默认全开、上传图为空', () => {
    const created = createGenPromptSlot('id-1', '正文');
    expect(created).toEqual({ id: 'id-1', text: '正文', attachShared: true, useAssetRefs: true, uploadedRefs: [] });
  });
});

describe('normalizeGenPromptSlot — 旧/中间态数据的空值保护', () => {
  it('text 为 null 时归一成空串（否则模板里的 .trim() 会抛错、整个右栏空白）', () => {
    const broken = { id: 'a', text: null as unknown as string, attachShared: true };
    expect(normalizeGenPromptSlot(broken).text).toBe('');
  });

  it('text 缺失 / 非字符串也归一成空串', () => {
    expect(normalizeGenPromptSlot({ id: 'a' } as unknown as GenPromptSlot).text).toBe('');
    expect(normalizeGenPromptSlot({ id: 'a', text: 123 as unknown as string }).text).toBe('');
  });

  it('开关缺省补成 true，上传图补成空数组', () => {
    const normalized = normalizeGenPromptSlot({ id: 'a', text: 'x' } as GenPromptSlot);
    expect(normalized.attachShared).toBe(true);
    expect(normalized.useAssetRefs).toBe(true);
    expect(normalized.uploadedRefs).toEqual([]);
  });

  it('条名与母图必须透传（机位图全靠这两个字段）', () => {
    // 🔴 归一化是读写都要过的口径：漏字段 = 机位图条退回「提示词 N」、母图丢失
    const normalized = normalizeGenPromptSlot({
      id: 'cam',
      text: '九宫格机位',
      label: '机位图',
      baseImageId: 'app-image://comic/1/a.jpg',
      attachShared: true,
    });
    expect(normalized.label).toBe('机位图');
    expect(normalized.baseImageId).toBe('app-image://comic/1/a.jpg');
    // 普通条没有母图 → 不能变成空串/假地址
    expect(normalizeGenPromptSlot({ id: 'b', text: 'x', attachShared: true }).baseImageId).toBeUndefined();
  });

  it('旧字段迁移：条级 refImageIds[0] 读成 baseImageId（上一版数据不丢母图）', () => {
    const legacy = { id: 'cam', text: '九宫格', label: '机位图', refImageIds: ['old.jpg'], attachShared: true } as unknown as GenPromptSlot;
    const normalized = normalizeGenPromptSlot(legacy);
    expect(normalized.baseImageId).toBe('old.jpg');
    // 写回时不再带旧字段，否则两套字段会长期并存
    expect((normalized as unknown as { refImageIds?: string[] }).refImageIds).toBeUndefined();
  });

  it('自动写入跳过机位图条：当前选中的是机位图条时落到第 1 条（九宫格规则不能被冲掉）', () => {
    const source = {
      imagePrompt: '普通描述',
      genPrompts: [
        { id: 'p1', text: '普通描述', attachShared: true },
        { id: 'cam', text: '九宫格机位规则', label: '机位图', baseImageId: 'img-a', attachShared: true },
      ],
      activeGenPromptId: 'cam',
    };
    const patch = buildOverwriteActiveSlotPatch(source, 'AI 新写的普通描述');
    // 机位图条正文保持原样
    expect(patch.genPrompts?.find((s) => s.id === 'cam')?.text).toBe('九宫格机位规则');
    // 写进普通条第 1 条，并同步镜像 imagePrompt（不变式）
    expect(patch.genPrompts?.find((s) => s.id === 'p1')?.text).toBe('AI 新写的普通描述');
    expect(patch.imagePrompt).toBe('AI 新写的普通描述');
    expect(patch.activeGenPromptId).toBe('p1');
  });

  it('resolveActiveGenSlot 读到的 text 一定可安全 .trim()', () => {
    const resolved = resolveActiveGenSlot({
      genPrompts: [{ id: 'a', text: null as unknown as string, attachShared: true }],
      activeGenPromptId: 'a',
    });
    expect(() => resolved.text.trim()).not.toThrow();
    expect(resolved.text).toBe('');
  });
});
