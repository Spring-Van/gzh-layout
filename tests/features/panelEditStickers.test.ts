import { describe, expect, it } from 'vitest'
import {
  STICKER_LIBRARY_LIMIT,
  addStickerToLibrary,
  nextStickerId,
  parseStickerLibrary,
  removeStickerFromLibrary,
  validateStickerDataUrl,
  type SavedSticker,
} from '../../src/modules/comic/utils/panelEditStickers'

function sticker(id: string, dataUrl = `data:image/png;base64,${id}`): SavedSticker {
  return { id, name: id, dataUrl, createdAt: 0 }
}

describe('我的贴纸：解析本地库存', () => {
  it('空值 / 坏 JSON / 非数组都退回空列表，不抛错', () => {
    expect(parseStickerLibrary(null)).toEqual([])
    expect(parseStickerLibrary('')).toEqual([])
    expect(parseStickerLibrary('{oops')).toEqual([])
    expect(parseStickerLibrary('{"id":"a"}')).toEqual([])
  })

  it('逐条校验：缺 id、dataUrl 不是图片的条目丢掉，好条目留下', () => {
    const raw = JSON.stringify([
      sticker('a'),
      { id: 'b' },
      { id: '', dataUrl: 'data:image/png;base64,b' },
      { id: 'c', dataUrl: 'https://example.com/c.png' },
      { id: 'd', dataUrl: 'data:image/webp;base64,d', name: '  自定义  ', createdAt: 12 },
    ])
    const list = parseStickerLibrary(raw)
    expect(list.map((item) => item.id)).toEqual(['a', 'd'])
    // 名字 blank 时有兜底，有值时去空格
    expect(list[1].name).toBe('自定义')
    expect(list[1].createdAt).toBe(12)
    expect(list[0].name).toBe('a')
  })

  it('名字为空 / createdAt 缺失时给默认值', () => {
    const list = parseStickerLibrary(JSON.stringify([{ id: 'x', dataUrl: 'data:image/png;base64,x', name: '   ' }]))
    expect(list[0].name).toBe('贴纸')
    expect(list[0].createdAt).toBe(0)
  })
})

describe('我的贴纸：增删', () => {
  it('加一张排在最前', () => {
    const list = addStickerToLibrary([sticker('a')], sticker('b'))
    expect(list.map((item) => item.id)).toEqual(['b', 'a'])
  })

  it('同一张图不重复存（按 dataUrl 判重）', () => {
    const list = [sticker('a', 'data:image/png;base64,same')]
    expect(addStickerToLibrary(list, sticker('b', 'data:image/png;base64,same'))).toBe(list)
  })

  it('超过上限时丢掉最老的（末尾），新的留下', () => {
    const list = Array.from({ length: STICKER_LIBRARY_LIMIT }, (_, index) => sticker(`old-${index}`))
    const next = addStickerToLibrary(list, sticker('new'))
    expect(next).toHaveLength(STICKER_LIBRARY_LIMIT)
    expect(next[0].id).toBe('new')
    expect(next.some((item) => item.id === `old-${STICKER_LIBRARY_LIMIT - 1}`)).toBe(false)
  })

  it('删除只按 id 过滤，原数组不被改写', () => {
    const list = [sticker('a'), sticker('b')]
    const next = removeStickerFromLibrary(list, 'a')
    expect(next.map((item) => item.id)).toEqual(['b'])
    expect(list).toHaveLength(2)
  })
})

describe('我的贴纸：上传校验与 id', () => {
  it('非图片 dataURL 与超大文件都给出明确文案', () => {
    expect(validateStickerDataUrl('data:text/plain;base64,abc')).toContain('只支持图片')
    expect(validateStickerDataUrl('data:image/png;base64,' + 'A'.repeat(20))).toBeNull()
    expect(validateStickerDataUrl('data:image/png;base64,' + 'A'.repeat(20), 10)).toContain('太大')
  })

  it('id 由时间戳 + 随机后缀组成，可读且够唯一', () => {
    const a = nextStickerId(1_700_000_000_000, 0.5)
    const b = nextStickerId(1_700_000_000_000, 0.9)
    expect(a).toMatch(/^st-[0-9a-z]+-[0-9a-z]{4}$/)
    expect(a).not.toBe(b)
    // 同一时刻不同随机数 → 不同 id；换时刻也变
    expect(nextStickerId(1_700_000_000_001, 0.5)).not.toBe(a)
  })
})
