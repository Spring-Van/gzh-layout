import { describe, expect, it } from 'vitest'
import {
  collectImageLines,
  mergeScriptLines,
  panelHasImages,
  readScriptLines,
  removeScriptLine,
  resolveScriptLineLock,
  splitScriptLineInto,
  syncPanelsFromScript,
  updateScriptLine,
} from '../../src/modules/comic/services/storyboardSync'
import type {
  LongProjectPanelArtwork,
  LongProjectStoryboardPanel,
  LongProjectStoryboardRun,
} from '../../src/modules/comic/types'

/** 建一版分镜（模拟已同步过的状态）。 */
function buildPanels(texts: string[]): LongProjectStoryboardPanel[] {
  return texts.map((text, index) => ({
    id: `p-${index}`,
    order: index + 1,
    content: text,
    scriptLine: index,
    assetBindings: [],
  }))
}

const SCRIPT = ['她推开门。', '屋里没人。', '桌上放着一封信。']

describe('剧本行 ⇄ 分镜：行读取', () => {
  it('逐行切分，空行不产页（与剧本页签的卡片口径一致）', () => {
    expect(readScriptLines('第一行\n\n第二行\n第三行')).toEqual([
      { index: 0, text: '第一行' },
      { index: 1, text: '第二行' },
      { index: 2, text: '第三行' },
    ])
  })

  it('空剧本不产任何页', () => {
    expect(readScriptLines('')).toEqual([])
    expect(readScriptLines('\n\n')).toEqual([])
  })
})

describe('剧本行 ⇄ 分镜：同步对位', () => {
  it('首次同步：一行一页，order 与 scriptLine 依次排开', () => {
    const result = syncPanelsFromScript(readScriptLines(SCRIPT.join('\n')), [])
    expect(result.panels.map((panel) => panel.content)).toEqual(SCRIPT)
    expect(result.panels.map((panel) => panel.order)).toEqual([1, 2, 3])
    expect(result.panels.map((panel) => panel.scriptLine)).toEqual([0, 1, 2])
    expect(result.created).toBe(3)
    expect(result.removed).toEqual([])
  })

  it('幂等：同样的剧本再同步一次，id 一个都不换（成图不会丢）', () => {
    const first = syncPanelsFromScript(readScriptLines(SCRIPT.join('\n')), []).panels
    const second = syncPanelsFromScript(readScriptLines(SCRIPT.join('\n')), first).panels
    expect(second.map((panel) => panel.id)).toEqual(first.map((panel) => panel.id))
    expect(second).toEqual(first)
  })

  it('改一行文字：文本对不上，靠行号兜底认回同一页（只标内容变化，不换 id）', () => {
    const panels = buildPanels(SCRIPT)
    const lines = readScriptLines(['她推开门。', '屋里站着一个陌生人。', '桌上放着一封信。'].join('\n'))
    const result = syncPanelsFromScript(lines, panels)
    expect(result.panels.map((panel) => panel.id)).toEqual(['p-0', 'p-1', 'p-2'])
    expect(result.panels[1].content).toBe('屋里站着一个陌生人。')
    expect(result.removed).toEqual([])
  })

  it('插入一行：后面各页文本没变，全部认回原页，只有新行是新页', () => {
    const panels = buildPanels(SCRIPT)
    const lines = readScriptLines(['她推开门。', '风灌了进来。', '屋里没人。', '桌上放着一封信。'].join('\n'))
    const result = syncPanelsFromScript(lines, panels)
    expect(result.panels.map((panel) => panel.content)).toEqual(['她推开门。', '风灌了进来。', '屋里没人。', '桌上放着一封信。'])
    expect(result.panels[0].id).toBe('p-0')
    expect(result.panels[2].id).toBe('p-1')
    expect(result.panels[3].id).toBe('p-2')
    expect(result.created).toBe(1)
    expect(result.panels.map((panel) => panel.scriptLine)).toEqual([0, 1, 2, 3])
  })

  it('删除一行：那一页被移除，后面各页按文本认回，不错位', () => {
    const panels = buildPanels(SCRIPT)
    const lines = readScriptLines(['她推开门。', '桌上放着一封信。'].join('\n'))
    const result = syncPanelsFromScript(lines, panels)
    expect(result.panels.map((panel) => panel.id)).toEqual(['p-0', 'p-2'])
    expect(result.removed.map((panel) => panel.id)).toEqual(['p-1'])
    expect(result.panels.map((panel) => panel.scriptLine)).toEqual([0, 1])
  })

  it('合并两行：行数减一，保留最上面那一页的 id（图并到它身上）', () => {
    const panels = buildPanels(SCRIPT)
    const merged = mergeScriptLines(SCRIPT.join('\n'), 1, 2)
    expect(readScriptLines(merged)).toEqual([
      { index: 0, text: '她推开门。' },
      { index: 1, text: '屋里没人。桌上放着一封信。' },
    ])
    const result = syncPanelsFromScript(readScriptLines(merged), panels)
    expect(result.panels).toHaveLength(2)
    expect(result.panels[0].id).toBe('p-0')
    expect(result.panels[1].id).toBe('p-1')
    expect(result.panels[1].content).toBe('屋里没人。桌上放着一封信。')
    expect(result.removed.map((panel) => panel.id)).toEqual(['p-2'])
  })

  it('拆分一行：第一段留在原页（保住图），其余是新页', () => {
    const panels = buildPanels(SCRIPT)
    const split = splitScriptLineInto(SCRIPT.join('\n'), 0, ['她推开门。', '门轴发出一声轻响。'])
    expect(readScriptLines(split).map((line) => line.text)).toEqual([
      '她推开门。',
      '门轴发出一声轻响。',
      '屋里没人。',
      '桌上放着一封信。',
    ])
    const result = syncPanelsFromScript(readScriptLines(split), panels)
    expect(result.panels[0].id).toBe('p-0')
    // 后半段是新页，原来的第 2、3 行按文本认回 p-1 / p-2
    expect(result.panels[2].id).toBe('p-1')
    expect(result.panels[3].id).toBe('p-2')
    expect(result.created).toBe(1)
  })

  it('页数归零（剧本被清空）时全部视为移除', () => {
    const result = syncPanelsFromScript([], buildPanels(SCRIPT))
    expect(result.panels).toEqual([])
    expect(result.removed).toHaveLength(3)
  })
})

describe('剧本行编辑：文本往返', () => {
  it('改一行不动其它行', () => {
    const next = updateScriptLine('甲\n乙\n丙', 1, '乙改')
    expect(next).toBe('甲\n乙改\n丙')
  })

  it('合并三行为一行的文本是直接拼接（不保留换行）', () => {
    const next = mergeScriptLines('甲\n乙\n丙\n丁', 0, 3)
    expect(next).toBe('甲乙丙\n丁')
  })

  it('删除中间一行', () => {
    expect(removeScriptLine('甲\n乙\n丙', 1)).toBe('甲\n丙')
  })

  it('拆分一行：第一段替换原行，其余按顺序插入', () => {
    expect(splitScriptLineInto('甲\n乙', 0, ['甲一', '甲二', '甲三'])).toBe('甲一\n甲二\n甲三\n乙')
  })
})

// ========== 已出图行的结构锁定（合并/拆分/删除只能在分镜页签做） ==========

/** 造一条分镜 run（只填锁定判据用得到的字段）。 */
function buildRun(panels: LongProjectStoryboardPanel[], chapterId = 'ch-1'): LongProjectStoryboardRun {
  return {
    id: 'run-1',
    chapterId,
    sourceContent: '',
    modelId: '',
    templateId: '',
    prompt: '',
    status: 'completed',
    panels,
    createdAt: 1,
    updatedAt: 1,
  }
}

/** 造一条分镜画面记录。 */
function buildArtwork(panelId: string, overrides: Partial<LongProjectPanelArtwork> = {}): LongProjectPanelArtwork {
  return {
    panelId,
    chapterId: 'ch-1',
    promptStatus: 'fresh',
    genStatus: 'idle',
    updatedAt: 1,
    ...overrides,
  }
}

describe('已出图判定', () => {
  it('有候选图或已选中图才算「出过图」', () => {
    expect(panelHasImages(undefined)).toBe(false)
    expect(panelHasImages(buildArtwork('p-0'))).toBe(false)
    expect(panelHasImages(buildArtwork('p-0', { generatedImageIds: [] }))).toBe(false)
    expect(panelHasImages(buildArtwork('p-0', { generatedImageIds: ['img-1'] }))).toBe(true)
    expect(panelHasImages(buildArtwork('p-0', { selectedImageId: 'img-1' }))).toBe(true)
  })
})

describe('已出图行号：collectImageLines', () => {
  it('只算本章、只算有图的页，行号升序返回', () => {
    const run = buildRun(buildPanels(SCRIPT))
    const artworks = [
      buildArtwork('p-0'),
      buildArtwork('p-2', { generatedImageIds: ['img-1'] }),
      buildArtwork('p-1', { selectedImageId: 'img-2' }),
    ]
    expect(collectImageLines(run, artworks)).toEqual([1, 2])
  })

  it('别的章节的图不算（面板 id 相同也不行）', () => {
    const run = buildRun(buildPanels(SCRIPT), 'ch-1')
    const artworks = [buildArtwork('p-1', { chapterId: 'ch-2', generatedImageIds: ['img-1'] })]
    expect(collectImageLines(run, artworks)).toEqual([])
  })

  it('没有分镜 run / 没有图时返回空数组（剧本页签全放开）', () => {
    expect(collectImageLines(undefined, [])).toEqual([])
    expect(collectImageLines(buildRun(buildPanels(SCRIPT)), [])).toEqual([])
  })

  it('缺 scriptLine 的页按 order 兜底取行号', () => {
    const run = buildRun(buildPanels(SCRIPT).map((panel) => ({ ...panel, scriptLine: undefined })))
    expect(collectImageLines(run, [buildArtwork('p-2', { generatedImageIds: ['img-1'] })])).toEqual([2])
  })
})

describe('行级锁定状态：resolveScriptLineLock', () => {
  const locked = new Set([1])

  it('本行已出图：拆分/删除锁、合并也锁', () => {
    expect(resolveScriptLineLock(locked, 1)).toEqual({ locked: true, mergeLocked: true })
  })

  it('只有上一行已出图：本行能拆能删，但不能向上合并（会吃掉上一页的图）', () => {
    expect(resolveScriptLineLock(locked, 2)).toEqual({ locked: false, mergeLocked: true })
  })

  it('前后都没有出图的行：全部放开', () => {
    expect(resolveScriptLineLock(locked, 3)).toEqual({ locked: false, mergeLocked: false })
    expect(resolveScriptLineLock(new Set(), 0)).toEqual({ locked: false, mergeLocked: false })
  })
})
