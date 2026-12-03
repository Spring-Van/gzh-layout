import { describe, expect, it } from 'vitest'
import {
  buildAdjustDescription,
  buildAdjustExtras,
  fitDisplaySize,
  previousCandidates,
  previousImageOf,
} from '../../src/modules/comic/utils/panelImageAdjust'
import { buildCommentSection } from '../../src/modules/comic/utils/panelAnnotation'
import { composeFinalPrompt } from '../../src/modules/comic/services/panelPromptService'

describe('单图调整：参考图与提示词拼装', () => {
  it('上一版结果图取当前图之前最近的一张，不取列表最后一张', () => {
    const images = ['图1', '图2', '图3']
    // 选中的是第 3 张 → 上一版是第 2 张
    expect(previousImageOf(images, '图3')).toBe('图2')
    // 选中中间那张时，上一版指它自己之前的那张（不是列表末尾，否则会和当前图顺序颠倒）
    expect(previousImageOf(images, '图2')).toBe('图1')
    // 第一张没有上一版
    expect(previousImageOf(images, '图1')).toBeNull()
    // 只有一张、或选中值对不上（被删/未选）时不给
    expect(previousImageOf(['图1'], '图1')).toBeNull()
    expect(previousImageOf(images, '不存在的图')).toBeNull()
    expect(previousImageOf(images, null)).toBeNull()
    expect(previousImageOf([], undefined)).toBeNull()
  })

  it('调整要求单独成段，不能被当成画面内容混进描述', () => {
    const text = buildAdjustDescription('苏梨站在照片墙前，冷白顶光。', '把背景改成雨夜')
    expect(text.startsWith('苏梨站在照片墙前，冷白顶光。')).toBe(true)
    expect(text).toContain('【本次调整要求】\n把背景改成雨夜')
    // 标题必须在描述之后：放前面会被模型读成"这一页要画一个新场景"
    expect(text.indexOf('【本次调整要求】')).toBeGreaterThan(text.indexOf('照片墙'))
  })

  it('基准描述或要求为空时只保留有内容的那一边', () => {
    expect(buildAdjustDescription('', '把人物衣服改成白色')).toBe('【本次调整要求】\n把人物衣服改成白色')
    expect(buildAdjustDescription('原描述', '')).toBe('原描述')
    expect(buildAdjustDescription('   ', '  ')).toBe('')
  })

  it('附加参考图按「当前图 → 上一版 → 本次上传」排序，空项不占位', () => {
    const extras = buildAdjustExtras({ current: 'current', previous: 'previous', uploads: ['u1', 'u2'] })
    expect(extras.map((entry) => entry.image)).toEqual(['current', 'previous', 'u1', 'u2'])
    // 每张图的说明必须互不相同：模型靠这句区分"这张是基准"还是"这张只是参考"
    expect(new Set(extras.map((entry) => entry.label)).size).toBe(extras.length)
    expect(extras[0].label).toContain('调整')

    const onlyUploads = buildAdjustExtras({ current: null, previous: undefined, uploads: ['u1'] })
    expect(onlyUploads).toHaveLength(1)
    expect(onlyUploads[0].image).toBe('u1')

    expect(buildAdjustExtras({})).toEqual([])
  })

  it('上一结果图来自别的分镜时，说明文字要换掉', () => {
    // 多数分镜只生成过一张，本镜没有「上一版」时会退回上一个分镜的成图；
    // 那时如果还写「本镜上一版」，模型会以为那是这一镜的旧稿而去保留它的构图。
    const own = buildAdjustExtras({ current: 'c', previous: 'p' })
    const other = buildAdjustExtras({ current: 'c', previous: 'p', previousIsOtherPanel: true })
    expect(own[1].label).toContain('本镜上一版')
    expect(other[1].label).toContain('上一个分镜')
    expect(other[1].label).not.toContain('本镜')
    // 当前结果图那条不受影响
    expect(other[0].label).toBe(own[0].label)
  })
})

describe('单图调整：最终提示词（参考图说明 + 要求 + 标注评论）', () => {
  /**
   * 父级 `runAdjustedGenerate` 的实发全文：空清单（单图调整不带项目参考图与共用属性）
   * + 本次的参考图说明 + `buildAdjustDescription`。这里锁定形状，改任一端都会红。
   *
   * 弹窗里的「查看提示词」**只显示下面 description 那一截**（调整要求 + 标注评论），
   * 参考图说明与画面基准不拼进去 —— 那是给用户核对「我要求改什么」用的，不是给模型看的全文。
   */
  function sent(options: { annotated?: boolean } = {}): string {
    const description = buildAdjustDescription(
      '苏梨站在照片墙前。',
      '把椅子改成红色',
      buildCommentSection(
        [{ id: 'p1', kind: 'pin', x: 0.2, y: 0.7, w: 0.05, h: 0.05, index: 1, comment: '这里加一盏路灯' }],
        { imageLabel: '图1' },
      ),
    )
    const extras = buildAdjustExtras({ current: 'c', previous: 'p', uploads: ['u1'], ...options })
    return composeFinalPrompt(description, [], { images: [], entries: [] }, extras, { attachShared: false })
  }

  it('四段顺序固定：参考图说明 → 画面描述 → 调整要求 → 标注评论', () => {
    const text = sent()
    expect(text.startsWith('【动态参考图】')).toBe(true)
    // 图号必须与发送顺序一一对应，模型靠它认图
    expect(text).toContain('图1 = ')
    expect(text).toContain('图2 = ')
    expect(text).toContain('图3 = 本次调整附加参考图 1。')
    const order = ['【动态参考图】', '【漫画画面描述】', '【本次调整要求】', '【标注评论】']
    const positions = order.map((title) => text.indexOf(title))
    expect(positions.every((index) => index >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  it('弹窗预览只拼调整要求与标注评论，不混入参考图说明与画面基准', () => {
    const preview = buildAdjustDescription(
      '',
      '把椅子改成红色',
      buildCommentSection(
        [{ id: 'p1', kind: 'pin', x: 0.2, y: 0.7, w: 0.05, h: 0.05, index: 1, comment: '这里加一盏路灯' }],
        { imageLabel: '图1' },
      ),
    )
    expect(preview.startsWith('【本次调整要求】')).toBe(true)
    expect(preview).toContain('【标注评论】')
    expect(preview).not.toContain('【动态参考图】')
    expect(preview).not.toContain('【画面描述】')
    expect(preview).not.toContain('照片墙')
  })

  it('不带共用属性段：单图调整刻意不发项目参考图', () => {
    const text = sent()
    expect(text).not.toContain('【共用属性】')
    // attachShared=false 时前置段为空，提示词第一行就是参考图定义
    expect(text.split('\n')[0]).toBe('【动态参考图】')
  })

  it('合成过标注的当前图要在参考图说明里提醒「框线不许画进成图」', () => {
    expect(sent({ annotated: true })).toContain('绝不能画进成图')
    expect(sent()).not.toContain('绝不能画进成图')
  })
})

describe('单图调整：画面显示尺寸（AI 预览与自由编辑必须完全一致）', () => {
  it('画框宽高比必须等于原图比例：两个方向各自取整会差出 1~2px', () => {
    // 1024×1536 装进 800×800 的框：高度受限，宽度由高度回算
    const size = fitDisplaySize({ w: 800, h: 800 }, { w: 1024, h: 1536 })
    expect(size).toEqual({ w: 533, h: 800 })
    // 关键断言：拿画框比例和原图比例比，误差必须在半像素以内（否则 <img> 会等比留白、
    // 画布却是拉伸填满，切换模式时会「变高一点点」）
    expect(Math.abs(size.w / size.h - 1024 / 1536)).toBeLessThan(0.5 / size.h)

    const wide = fitDisplaySize({ w: 900, h: 300 }, { w: 2048, h: 1024 })
    expect(Math.abs(wide.w / wide.h - 2)).toBeLessThan(0.5 / wide.h)
  })

  it('永不超出容器，也不放大原图', () => {
    const box = { w: 640, h: 480 }
    const size = fitDisplaySize(box, { w: 3000, h: 4000 })
    expect(size.w).toBeLessThanOrEqual(box.w)
    expect(size.h).toBeLessThanOrEqual(box.h)

    // 原图比框小：保持原像素
    expect(fitDisplaySize({ w: 1200, h: 1200 }, { w: 512, h: 640 })).toEqual({ w: 512, h: 640 })
  })

  it('尺寸未知时返回 0，避免画一块空框', () => {
    expect(fitDisplaySize({ w: 0, h: 0 }, { w: 1024, h: 1536 })).toEqual({ w: 0, h: 0 })
    expect(fitDisplaySize({ w: 800, h: 800 }, { w: 0, h: 0 })).toEqual({ w: 0, h: 0 })
  })
})

describe('单图调整：上一结果图的候选池（可左右翻）', () => {
  it('优先本镜当前图之前的那些版本，顺序按生成先后', () => {
    // 本镜 4 张，选中第 3 张 → 池子是前两张，末尾 = 最近的一张
    const pool = previousCandidates({ images: ['a', 'b', 'c', 'd'], current: 'c' })
    expect(pool).toEqual({ images: ['a', 'b'], fromOtherPanel: false })
    expect(pool.images.at(-1)).toBe('b')
  })

  it('本镜只有一张时退回上一个分镜的全部成图，并标记来源', () => {
    const pool = previousCandidates({ images: ['only'], current: 'only', previousPanelImages: ['p1', 'p2'] })
    expect(pool.images).toEqual(['p1', 'p2'])
    // 来源不同 → 提示词里那张图的说明要换成「上一个分镜」
    expect(pool.fromOtherPanel).toBe(true)
  })

  it('两张都没有时是空池，开关该收起而不是发一张不存在的图', () => {
    expect(previousCandidates({ images: ['only'], current: 'only' })).toEqual({ images: [], fromOtherPanel: false })
    expect(previousCandidates({ images: [], current: null })).toEqual({ images: [], fromOtherPanel: false })
  })

  it('当前图是最新一张时，池子是它之前的全部版本（能一路往左翻）', () => {
    const pool = previousCandidates({ images: ['a', 'b', 'c'], current: 'c', previousPanelImages: ['p1'] })
    expect(pool.images).toEqual(['a', 'b'])
    expect(pool.fromOtherPanel).toBe(false)
  })
})
