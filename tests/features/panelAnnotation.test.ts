import { describe, expect, it } from 'vitest'
import {
  annotationCommentCount,
  annotationComments,
  buildCommentSection,
  commentMark,
  describeAnnotationPosition,
  describeCommentLine,
  hasAnnotation,
  nextAnnotationIndex,
  rectBetween,
  type AnnotationShape,
} from '../../src/modules/comic/utils/panelAnnotation'
import {
  annotationImageLabel,
  buildAdjustDescription,
  buildAdjustExtras,
} from '../../src/modules/comic/utils/panelImageAdjust'

/** 造一处标注：坐标按归一化给，其余字段给默认值。 */
function shape(partial: Partial<AnnotationShape> = {}): AnnotationShape {
  return {
    id: partial.id ?? 'a1',
    kind: partial.kind ?? 'rect',
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    w: partial.w ?? 0,
    h: partial.h ?? 0,
    index: partial.index ?? 1,
    comment: partial.comment ?? '',
    label: partial.label,
  }
}

/** 一处「评论标记」：pin 才有圈号与评论。 */
function pin(partial: Partial<AnnotationShape> = {}): AnnotationShape {
  return shape({ kind: 'pin', index: 1, ...partial, id: partial.id ?? `pin-${partial.index ?? 1}` })
}

describe('标注：坐标与位置描述', () => {
  it('矩形按外接框给范围，百分比取整', () => {
    const text = describeAnnotationPosition(shape({ x: 0.12, y: 0.3, w: 0.2, h: 0.15 }))
    expect(text).toBe('图宽 12%~32%、图高 30%~45%')
  })

  it('评论标记只给中心点：它本身没有面积', () => {
    expect(describeAnnotationPosition(pin({ x: 0.2, y: 0.7, w: 0, h: 0 }))).toBe('图宽 20%、图高 70%')
    // 圈号标记是 Group，包围盒可能不为 0：中心按包围盒算，不是左上角
    expect(describeAnnotationPosition(pin({ x: 0.2, y: 0.6, w: 0.06, h: 0.04 }))).toBe('图宽 23%、图高 62%')
  })

  it('退化成一个点的框退到「中心在」的说法，不输出 52%~52%', () => {
    expect(describeAnnotationPosition(shape({ x: 0.5, y: 0.5, w: 0.004, h: 0.004 })))
      .toBe('中心在图宽 50%、图高 50%')
  })

  it('坐标越界时夹到 0~100%', () => {
    expect(describeAnnotationPosition(shape({ x: -0.2, y: 1.2, w: 0.4, h: 0.4 })))
      .toBe('图宽 0%~20%、图高 100%~100%')
  })
})

describe('标注：只有评论标记进提示词', () => {
  it('框、涂抹、箭头、文字都不算评论 —— 它们靠合成图自己表达', () => {
    const shapes = [
      shape({ id: 'r', kind: 'rect', comment: '这段文字不该进提示词' }),
      shape({ id: 'b', kind: 'brush', comment: '同上' }),
      shape({ id: 'a', kind: 'arrow' }),
      shape({ id: 't', kind: 'text', label: '图上的字' }),
    ]
    expect(annotationComments(shapes)).toHaveLength(0)
    expect(annotationCommentCount(shapes)).toBe(0)
  })

  it('评论标记没写内容时也不算（空评论不该占一行）', () => {
    expect(annotationComments([pin({ comment: '   ' })])).toHaveLength(0)
    expect(annotationComments([pin({ comment: '改成红色' })])).toHaveLength(1)
  })

  it('按圈号排序：提示词里的 ①② 必须和图上数字一致', () => {
    const list = annotationComments([
      pin({ index: 3, comment: '第三个' }),
      pin({ index: 1, comment: '第一个' }),
      pin({ index: 2, comment: '第二个' }),
    ])
    expect(list.map((item) => item.index)).toEqual([1, 2, 3])
    expect(list.map((item) => item.comment)).toEqual(['第一个', '第二个', '第三个'])
  })

  it('圈号字符：1~20 是 ①~⑳，再多退回阿拉伯数字', () => {
    expect(commentMark(1)).toBe('①')
    expect(commentMark(9)).toBe('⑨')
    expect(commentMark(12)).toBe('⑫')
    expect(commentMark(20)).toBe('⑳')
    expect(commentMark(21)).toBe('21')
  })

  it('单条评论行 = 圈号 + 位置 + 内容', () => {
    expect(describeCommentLine(pin({ index: 2, x: 0.5, y: 0.3, w: 0, h: 0, comment: '换成红椅' })))
      .toBe('② 图宽 50%、图高 30%：换成红椅')
  })
})

describe('标注：评论段文案', () => {
  it('没有评论时返回空串（零回归的守卫）', () => {
    expect(buildCommentSection([])).toBe('')
    expect(buildCommentSection(null)).toBe('')
    expect(buildCommentSection(undefined)).toBe('')
    // 只有框、没有评论标记，也是空串
    expect(buildCommentSection([shape({ kind: 'rect', comment: '不算' })])).toBe('')
  })

  it('有评论时给出圈号说明 + 一行一条，不再附带额外约束段', () => {
    const section = buildCommentSection([
      pin({ index: 1, x: 0.5, y: 0.3, w: 0, h: 0, comment: '换成红色真皮单椅' }),
      pin({ index: 2, x: 0.2, y: 0.7, w: 0, h: 0, comment: '这里加一盏路灯' }),
    ])
    expect(section).toBe([
      '【标注评论】',
      '图1 上共 2 条评论，圈号对应图上的评论标记：',
      '① 图宽 50%、图高 30%：换成红色真皮单椅',
      '② 图宽 20%、图高 70%：这里加一盏路灯',
    ].join('\n'))
    // 简化口径：不再有「框线绝不能画进成图」这类长约束（那条在参考图 label 里）
    expect(section).not.toContain('绝不能')
    expect(section).not.toContain('只修改标注范围内')
  })

  it('图号由调用方传：不写死在函数里', () => {
    const section = buildCommentSection([pin({ comment: '改一下' })], { imageLabel: '图2' })
    expect(section).toContain('图2 上共 1 条评论')
  })
})

describe('标注：编号', () => {
  it('下一处圈号取「最大 + 1」：删掉中间一条也不重排', () => {
    expect(nextAnnotationIndex([])).toBe(1)
    expect(nextAnnotationIndex([pin({ index: 1 }), pin({ index: 3 })])).toBe(4)
  })

  it('框/文字/画笔的 index 不参与：否则圈号会跳号', () => {
    // 画布给非评论标注记的 index 是 0，也混不进最大值
    expect(nextAnnotationIndex([
      shape({ kind: 'rect', index: 0 }),
      shape({ kind: 'text', index: 0 }),
      pin({ index: 2 }),
    ])).toBe(3)
    expect(nextAnnotationIndex([shape({ kind: 'rect', index: 9 })])).toBe(1)
  })
})

describe('标注：辅助函数', () => {
  it('空数组与 null 都算「没有标注」', () => {
    expect(hasAnnotation([])).toBe(false)
    expect(hasAnnotation(null)).toBe(false)
    expect(hasAnnotation(undefined)).toBe(false)
    expect(hasAnnotation([shape()])).toBe(true)
  })

  it('两点 → 外接矩形（左上角取最小值）', () => {
    expect(rectBetween({ x: 30, y: 40 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, w: 20, h: 20 })
  })
})

describe('标注：并进调整请求', () => {
  const section = buildCommentSection([pin({ x: 0.1, y: 0.1, w: 0, h: 0, comment: '改成红色' })])

  it('评论排在调整要求之后：末尾段落对约束类指令更有效', () => {
    const text = buildAdjustDescription('苏梨站在照片墙前。', '把椅子改成红色', section)
    expect(text.indexOf('照片墙')).toBeLessThan(text.indexOf('【本次调整要求】'))
    expect(text.indexOf('【本次调整要求】')).toBeLessThan(text.indexOf('【标注评论】'))
  })

  it('只有评论、没有文字要求时，请求仍然成立', () => {
    const text = buildAdjustDescription('', '', section)
    expect(text).toContain('【标注评论】')
    expect(text).not.toContain('【本次调整要求】')
  })

  it('没有评论时与旧的两段式输出完全一致（零回归）', () => {
    expect(buildAdjustDescription('基准描述', '改背景')).toBe(buildAdjustDescription('基准描述', '改背景', ''))
    expect(buildAdjustDescription('基准描述', '改背景', '   ')).toBe(buildAdjustDescription('基准描述', '改背景'))
  })

  it('合成过标注的那张图，参考图说明要提醒模型别把框线画进去', () => {
    const plain = buildAdjustExtras({ current: 'c' })
    const annotated = buildAdjustExtras({ current: 'c', annotated: true })
    expect(plain[0].label).not.toContain('绝不能画进成图')
    expect(annotated[0].label).toContain('已叠加上本次的编辑标注')
    expect(annotated[0].label).toContain('绝不能画进成图')
    // 图的数量与顺序不变：合成图是**替代**当前图，不是额外多发一张
    expect(annotated).toHaveLength(plain.length)
    expect(annotated[0].image).toBe(plain[0].image)
  })

  it('标注图的图号按实际发送列表算：当前结果图排第一，所以是图1', () => {
    expect(annotationImageLabel({ current: 'c' })).toBe('图1')
    expect(annotationImageLabel({ current: 'c', previous: 'p', uploads: ['u1'] })).toBe('图1')
    expect(annotationImageLabel({ current: null, previous: 'p' })).toBe('')
  })

  it('参考图角色标在条目上：图号靠它数出来', () => {
    const entries = buildAdjustExtras({ current: 'c', previous: 'p', uploads: ['u1', 'u2'] })
    expect(entries.map((entry) => entry.role)).toEqual(['current', 'previous', 'upload', 'upload'])
  })
})
