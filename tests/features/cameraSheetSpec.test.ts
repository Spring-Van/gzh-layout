import { describe, expect, it } from 'vitest'
import {
  CAMERA_SHEET_SLOT_LABEL,
  CAMERA_SHEET_SLOT_PROMPT,
  CAMERA_SHEET_VARIANT_NAME,
  buildCameraSheetSlot,
  findCameraSheetSlot,
  isCameraSheetSlot,
  isCameraSheetVariant,
  withCameraBaseImage,
} from '../../src/modules/comic/services/cameraSheetSpec'
import type { GenPromptSlot } from '../../src/modules/comic/types'

/**
 * 场景机位图（2026-10-25 二次改版）：**不是新的视觉状态，而是视觉状态里的一条提示词**。
 *
 * 这些断言守住四件事：
 * ① 模板正文自带 3×3 九宫格规则与 9 个机位语义（模板里已不再输出，只能在这条正文里）；
 * ② 模板正文**不写图号**（写死会在增删参考图后静默指向错图），图号由拼接时现算；
 * ③ 新建机位图条 = 灌好正文 + 记下母图地址（母图本身在状态参考图里）+ 默认拼接共用属性；
 * ④ 判定只认条名，同一状态只认一条（用户要求「只生成一个机位图」）。
 */
describe('cameraSheetSpec · 机位图条（视觉状态里的一条提示词）', () => {
  it('模板正文：3×3 九宫格 + 9 个固定机位 + 以母图为空间基准 + 不出现人物', () => {
    const prompt = CAMERA_SHEET_SLOT_PROMPT
    expect(prompt).toContain('3×3 九宫格')
    for (const machine of ['1 高位俯视', '2 正面广角', '3 左前 45°', '4 右前 45°', '5 电影主机位', '6 反打机位', '7 内部向外', '8 侧面横向', '9 低机位']) {
      expect(prompt, `机位提示词缺少机位：${machine}`).toContain(machine)
    }
    // 每格要标数字，否则 9 格读不出顺序
    expect(prompt).toContain('阿拉伯数字')
    // 空间事实以母图为准，不在提示词里另编一套
    expect(prompt).toContain('以母图所示的这个空间为唯一空间基准')
    expect(prompt).toContain('与母图完全一致')
    expect(prompt).toContain('只改机位')
    // 机位图是空间资料图，不能有人
    expect(prompt).toContain('不出现人物与动物')
  })

  it('模板正文不写图号：不出现「图1」「参考图1」这类写死编号', () => {
    // 🔴 母图是数组里的第几张会随共用属性开关 / 参考图增删位移，正文写死 = 静默照着错图画
    expect(CAMERA_SHEET_SLOT_PROMPT).not.toMatch(/图\s*\d/)
    expect(CAMERA_SHEET_SLOT_PROMPT).not.toMatch(/参考图\s*\d/)
  })

  it('判定：只认条名（含「机位图」就能兼容「夜间·机位图」）', () => {
    const slot = (label?: string): GenPromptSlot => ({ id: 'a', text: '', attachShared: true, label })
    expect(isCameraSheetSlot(slot('机位图'))).toBe(true)
    expect(isCameraSheetSlot(slot('夜间·机位图'))).toBe(true)
    expect(isCameraSheetSlot(slot('提示词 2'))).toBe(false)
    // 正文里出现「机位图」字样不算：正文用户随时会改，靠内容猜会误伤
    expect(isCameraSheetSlot({ id: 'b', text: '机位图相关', attachShared: true })).toBe(false)
    expect(isCameraSheetSlot(undefined)).toBe(false)
    expect(CAMERA_SHEET_SLOT_LABEL).toBe('机位图')
    expect(CAMERA_SHEET_VARIANT_NAME).toBe('机位图')
  })

  it('历史状态名判定保留：老数据的「机位图」状态仍要豁免场景版式', () => {
    expect(isCameraSheetVariant('机位图')).toBe(true)
    expect(isCameraSheetVariant('夜间·机位图')).toBe(true)
    expect(isCameraSheetVariant('全章默认')).toBe(false)
    expect(isCameraSheetVariant(undefined)).toBe(false)
  })

  it('新建机位图条：正文已灌模板 + baseImageId 指向参考图里那张 + 默认拼接共用属性', () => {
    const base = 'app-image://comic/1/reference/a.jpg'
    const slot = buildCameraSheetSlot(base)
    expect(slot.text).toBe(CAMERA_SHEET_SLOT_PROMPT)
    expect(slot.label).toBe(CAMERA_SHEET_SLOT_LABEL)
    // 母图只记地址（引用），图本身在视觉状态的「参考图」里 —— 不再有条款级参考图数组
    expect(slot.baseImageId).toBe(base)
    expect((slot as unknown as { refImageIds?: string[] }).refImageIds).toBeUndefined()
    // 用户要求默认拼接（九宫格与场景默认图要同一套画风约束）
    expect(slot.attachShared).toBe(true)
    expect(slot.id).toMatch(/[0-9a-f-]{36}/)
    // 两次调用 id 必须不同
    expect(buildCameraSheetSlot(base).id).not.toBe(buildCameraSheetSlot(base).id)
  })

  it('母图并进参考图：已有则不动顺序、没有则追加到末尾', () => {
    const base = 'a.jpg'
    // 用户已经把它当参考图用过 → 顺序不能因为选母图而整体位移（图号会跟着变）
    expect(withCameraBaseImage(['x.jpg', 'a.jpg', 'y.jpg'], base)).toEqual(['x.jpg', 'a.jpg', 'y.jpg'])
    expect(withCameraBaseImage([], base)).toEqual([base])
    expect(withCameraBaseImage(['x.jpg'], base)).toEqual(['x.jpg', base])
    // 入参不被改动（纯函数）
    const refs = ['x.jpg']
    withCameraBaseImage(refs, base)
    expect(refs).toEqual(['x.jpg'])
  })

  it('换母图：旧母图从参考图里摘掉，新母图接到末尾（否则会同时收到两张空间基准）', () => {
    expect(withCameraBaseImage(['x.jpg', 'old.jpg'], 'new.jpg', 'old.jpg')).toEqual(['x.jpg', 'new.jpg'])
    // 旧母图不是用户自己加的、也不在数组里 → 只追加
    expect(withCameraBaseImage(['x.jpg'], 'new.jpg', 'old.jpg')).toEqual(['x.jpg', 'new.jpg'])
    // 重选同一张：不重复追加
    expect(withCameraBaseImage(['x.jpg', 'a.jpg'], 'a.jpg', 'a.jpg')).toEqual(['x.jpg', 'a.jpg'])
    // 没有旧母图时不能误删
    expect(withCameraBaseImage(['old.jpg'], 'new.jpg')).toEqual(['old.jpg', 'new.jpg'])
  })

  it('同一状态只取一条机位图条（用户要求「只生成一个机位图」）', () => {
    const slots: GenPromptSlot[] = [
      { id: '1', text: '普通描述', attachShared: true },
      buildCameraSheetSlot('img-a'),
      { id: '2', text: '另一条', attachShared: true },
    ]
    expect(findCameraSheetSlot(slots)?.id).toBe(slots[1].id)
    expect(findCameraSheetSlot([])).toBeUndefined()
    expect(findCameraSheetSlot(undefined)).toBeUndefined()
  })
})
