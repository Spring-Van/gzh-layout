import { describe, expect, it } from 'vitest'
import {
  CAMERA_SHEET_REF_TOKEN,
  CAMERA_SHEET_SLOT_LABEL,
  CAMERA_SHEET_SLOT_PROMPT,
  CAMERA_SHEET_VARIANT_NAME,
  buildCameraSheetSlot,
  encodeCameraSheetRef,
  findCameraSheetSlot,
  isCameraSheetSlot,
  isCameraSheetVariant,
  renderCameraSheetPrompt,
  withCameraBaseImage,
} from '../../src/modules/comic/services/cameraSheetSpec'
import type { GenPromptSlot } from '../../src/modules/comic/types'

/**
 * 场景机位图：**不是新的视觉状态，而是视觉状态里的一条提示词**。
 *
 * 这些断言守住五件事：
 * ① 正文自带 3×3 九宫格规则与 9 个机位语义（模板里已不再输出，只能在这条正文里）；
 * ② 正文里**只有占位符 `{基准图}`、没有写死的图号** —— 图号在显示与拼接时按实际发送顺序现算；
 * ③ 显示（渲染成「图3」）与存库（还原成占位符）互为逆运算，保存一次不会把图号写死；
 * ④ 新建机位图条 = 灌好正文 + 记下基准参考图地址（图本身在状态参考图里）+ 默认拼接共用属性；
 * ⑤ 判定只认条名，同一状态只认一条（用户要求「只生成一个机位图」）。
 */
describe('cameraSheetSpec · 机位图条（视觉状态里的一条提示词）', () => {
  it('模板正文：3×3 九宫格 + 9 个固定机位 + 以基准参考图为空间基准 + 不出现人物', () => {
    const prompt = CAMERA_SHEET_SLOT_PROMPT
    expect(prompt).toContain('3×3 九宫格')
    for (const machine of ['1 高位俯视', '2 正面广角', '3 左前 45°', '4 右前 45°', '5 电影主机位', '6 反打机位', '7 内部向外', '8 侧面横向', '9 低机位']) {
      expect(prompt, `机位提示词缺少机位：${machine}`).toContain(machine)
    }
    // 每格要标数字，否则 9 格读不出顺序
    expect(prompt).toContain('阿拉伯数字')
    // 空间事实以基准参考图为准，不在提示词里另编一套
    expect(prompt).toContain(`以${CAMERA_SHEET_REF_TOKEN}所示的这个空间为唯一空间基准`)
    expect(prompt).toContain(`与${CAMERA_SHEET_REF_TOKEN}完全一致`)
    expect(prompt).toContain('只改机位')
    // 机位图是空间资料图，不能有人
    expect(prompt).toContain('不出现人物与动物')
    // 也不再提「母图」这种多一套概念的说法
    expect(prompt).not.toContain('母图')
  })

  it('模板正文不写死图号：只有占位符，没有「图1」「参考图1」这类编号', () => {
    // 🔴 基准图是数组里的第几张会随共用属性开关 / 参考图增删位移，正文写死 = 静默照着错图画
    expect(CAMERA_SHEET_SLOT_PROMPT).not.toMatch(/图\s*\d/)
    expect(CAMERA_SHEET_SLOT_PROMPT).not.toMatch(/参考图\s*\d/)
    // 两处都用了占位符（第一句的「以图N 为基准」+ 第三句的「与图N 一致」）
    expect(CAMERA_SHEET_SLOT_PROMPT.split(CAMERA_SHEET_REF_TOKEN).length - 1).toBe(2)
  })

  it('渲染：占位符换成实际图号；算不出时降级成「指定的参考图」而不是谎报编号', () => {
    const text = `以${CAMERA_SHEET_REF_TOKEN}为准`
    expect(renderCameraSheetPrompt(text, 3)).toBe('以图3为准')
    // 还没选图 / 图被删了（图号 0）→ 不给假编号
    expect(renderCameraSheetPrompt(text, 0)).toBe('以指定的参考图为准')
    expect(renderCameraSheetPrompt(text, undefined)).toBe('以指定的参考图为准')
    // 正文里没有占位符就原样返回（用户手改过的正文不受影响）
    expect(renderCameraSheetPrompt('普通场景描述', 5)).toBe('普通场景描述')
    expect(renderCameraSheetPrompt(undefined, 5)).toBe('')
  })

  it('存库还原：显示值里的「图3」变回占位符，且不误伤「图30」', () => {
    const display = '以图3为准，图30 是别的意思'
    const encoded = encodeCameraSheetRef(display, 3)
    expect(encoded).toBe(`以${CAMERA_SHEET_REF_TOKEN}为准，图30 是别的意思`)
    // 往返：再渲染回来是同一句（保存一次不会把图号写死）
    expect(renderCameraSheetPrompt(encoded, 3)).toBe(display)
    // 图号无效时反解降级措辞：否则「指定的参考图」被存成死文字，之后重新选图也不会再更新
    expect(encodeCameraSheetRef('以指定的参考图为准', 0)).toBe(`以${CAMERA_SHEET_REF_TOKEN}为准`)
    expect(encodeCameraSheetRef('以指定的参考图为准', undefined)).toBe(`以${CAMERA_SHEET_REF_TOKEN}为准`)

    // 完整往返：库里占位符 → 显示「图3」→ 存回占位符，内容不变
    const stored = CAMERA_SHEET_SLOT_PROMPT
    const roundTrip = encodeCameraSheetRef(renderCameraSheetPrompt(stored, 3), 3)
    expect(roundTrip).toBe(stored)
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
    // 基准图只记地址（引用），图本身在视觉状态的「参考图」里 —— 没有条级参考图数组这一层
    expect(slot.baseImageId).toBe(base)
    expect((slot as unknown as { refImageIds?: string[] }).refImageIds).toBeUndefined()
    // 用户要求默认拼接（九宫格与场景默认图要同一套画风约束）
    expect(slot.attachShared).toBe(true)
    expect(slot.id).toMatch(/[0-9a-f-]{36}/)
    // 两次调用 id 必须不同
    expect(buildCameraSheetSlot(base).id).not.toBe(buildCameraSheetSlot(base).id)
  })

  it('参考图并进数组：已有则不动顺序、没有则追加到末尾', () => {
    const base = 'a.jpg'
    // 用户已经把它当参考图用过 → 顺序不能因为选基准图而整体位移（图号会跟着变）
    expect(withCameraBaseImage(['x.jpg', 'a.jpg', 'y.jpg'], base)).toEqual(['x.jpg', 'a.jpg', 'y.jpg'])
    expect(withCameraBaseImage([], base)).toEqual([base])
    expect(withCameraBaseImage(['x.jpg'], base)).toEqual(['x.jpg', base])
    // 入参不被改动（纯函数）
    const refs = ['x.jpg']
    withCameraBaseImage(refs, base)
    expect(refs).toEqual(['x.jpg'])
  })

  it('换基准图：旧的那张从参考图里摘掉，新的接到末尾（否则会同时收到两张空间基准）', () => {
    expect(withCameraBaseImage(['x.jpg', 'old.jpg'], 'new.jpg', 'old.jpg')).toEqual(['x.jpg', 'new.jpg'])
    // 旧的不在数组里 → 只追加
    expect(withCameraBaseImage(['x.jpg'], 'new.jpg', 'old.jpg')).toEqual(['x.jpg', 'new.jpg'])
    // 重选同一张：不重复追加
    expect(withCameraBaseImage(['x.jpg', 'a.jpg'], 'a.jpg', 'a.jpg')).toEqual(['x.jpg', 'a.jpg'])
    // 没有旧值时不能误删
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
