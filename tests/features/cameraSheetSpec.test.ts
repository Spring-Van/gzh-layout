import { describe, expect, it } from 'vitest'
import {
  CAMERA_SHEET_DEFAULT_PROMPT,
  CAMERA_SHEET_VARIANT_ANCHOR,
  CAMERA_SHEET_VARIANT_NAME,
  buildCameraSheetVariantDraft,
  isCameraSheetVariant,
  nextCameraSheetVariantName,
} from '../../src/modules/comic/services/cameraSheetSpec'

/**
 * 场景机位图（2026-10-25）：由「程序按机械规则补建」改为「用户手动新建状态 + 自己写提示词」。
 * 这些断言守住三件事：
 * ① 默认提示词自带完整的 3×3 九宫格版式与 9 个机位语义（模板里已不再输出，只能在文本里）；
 * ② 状态名去重、允许同一场景多套；
 * ③ `origin: 'manual'` 不会漏（漏了下次确认提取就被静默删掉）。
 */
describe('cameraSheetSpec · 场景机位图（手动新建）', () => {
  it('默认提示词：3×3 九宫格 + 9 个固定机位 + 与默认状态一致 + 不出现人物', () => {
    const prompt = CAMERA_SHEET_DEFAULT_PROMPT
    expect(prompt).toContain('3×3 九宫格')
    for (const machine of ['1 高位俯视', '2 正面广角', '3 左前 45°', '4 右前 45°', '5 电影主机位', '6 反打机位', '7 内部向外', '8 侧面横向', '9 低机位']) {
      expect(prompt, `默认机位提示词缺少机位：${machine}`).toContain(machine)
    }
    // 每格要标数字，否则 9 格读不出顺序
    expect(prompt).toContain('阿拉伯数字');
    // 空间事实以默认状态为准，不在机位图里另编一套
    expect(prompt).toContain('与同一场景的默认状态完全一致');
    expect(prompt).toContain('只改机位');
    // 机位图是空间资料图，不能有人
    expect(prompt).toContain('不出现人物与动物');
  });

  it('名称判定：含「机位图」都算（兼容「夜间·机位图」这类前缀写法）', () => {
    expect(isCameraSheetVariant('机位图')).toBe(true)
    expect(isCameraSheetVariant('夜间·机位图')).toBe(true)
    expect(isCameraSheetVariant('全章默认')).toBe(false)
    expect(isCameraSheetVariant(undefined)).toBe(false)
    expect(CAMERA_SHEET_VARIANT_NAME).toBe('机位图')
  });

  it('名称去重：已有「机位图」就顺延到「机位图2」「机位图3」', () => {
    expect(nextCameraSheetVariantName([])).toBe('机位图')
    expect(nextCameraSheetVariantName(['全章默认'])).toBe('机位图')
    expect(nextCameraSheetVariantName(['全章默认', '机位图'])).toBe('机位图2')
    expect(nextCameraSheetVariantName(['机位图', '机位图2'])).toBe('机位图3')
    // 中间有空位时优先用最小的未占用序号
    expect(nextCameraSheetVariantName(['机位图', '机位图3'])).toBe('机位图2')
  });

  it('状态草稿：manual 来源 + 空白提示词 + 剧情锚点（不参与分镜）', () => {
    const draft = buildCameraSheetVariantDraft({ existingNames: ['机位图'], sourceChapterId: 'ch-1' })
    expect(draft.name).toBe('机位图2')
    // 🔴 没有 manual 就会被下一次「确认提取」整表重建时删掉
    expect(draft.origin).toBe('manual')
    // 空白起步：默认文本由卡片上的「填入机位提示词」写入，不自动塞
    expect(draft.imagePrompt ?? '').toBe('')
    expect(draft.genPrompts ?? []).toEqual([])
    expect(draft.anchor).toBe(CAMERA_SHEET_VARIANT_ANCHOR)
    expect(draft.anchor).toContain('不参与分镜')
    expect(draft.sourceChapterIds).toEqual(['ch-1'])
    expect(draft.referenceImageIds).toEqual([])
    expect(draft.id).toMatch(/[0-9a-f-]{36}/)
    // 两次调用 id 必须不同（否则会覆盖已有状态）
    expect(buildCameraSheetVariantDraft().id).not.toBe(buildCameraSheetVariantDraft().id)
  });
})
