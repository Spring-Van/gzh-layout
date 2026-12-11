import { describe, expect, it } from 'vitest'
import { isReferenceOnlyClause, visualContentRanges, visualScanText } from '../../src/modules/comic/utils/visualPrompt'

/**
 * 「可视图层」口径锁：绑定扫描、输入框高亮、`[图N]` 标注三处共用。
 * 只认「画面内容：」字段，并剔除转述类子句（只被说/发/收/想起的名字不算出场）。
 */

const DESC = [
  '漫画版面：双格，宁溪在左。',
  '第1格：',
  '景别与镜头：宁溪近景。',
  '画面内容：宁溪站在门口，手机屏幕显示发给鸣野的消息；贺司然拿着手机走过来。',
  '表现元素：网点。',
  '文字元素：',
  '旁白框（叙事）：宁溪想起鸣野。',
].join('\n')

describe('visualPrompt · 可视图层', () => {
  it('只保留画面内容：漫画版面 / 景别 / 文字元素都不进', () => {
    const text = visualScanText(DESC)
    expect(text).toContain('宁溪站在门口')
    expect(text).toContain('贺司然拿着手机走过来')
    expect(text).not.toContain('漫画版面')
    expect(text).not.toContain('景别与镜头')
    expect(text).not.toContain('旁白框')
  })

  it('画面内容里的转述子句整句剔除', () => {
    expect(visualScanText(DESC)).not.toContain('发给鸣野')
    expect(isReferenceOnlyClause('屏幕上显示发给鸣野的信息')).toBe(true)
    expect(isReferenceOnlyClause('屏幕出现鸣野的回复')).toBe(true)
    expect(isReferenceOnlyClause('她拿出手机操作转账')).toBe(false)
  })

  it('照片 / 视频 / 直播里能看到形象时保留（与出场资产口径一致）', () => {
    const text = visualScanText('第1格：\n画面内容：手机屏幕上的一张照片清晰显示鸣野。')
    expect(text).toContain('鸣野')
  })

  it('没有「画面内容」字段时退回可视图层（剔除文字元素）', () => {
    const text = visualScanText('第1格：\n景别与镜头：中景\n宁溪站在门口。\n文字元素：旁白（宁溪）：鸣野走了。')
    expect(text).toContain('宁溪站在门口')
    expect(text).not.toContain('鸣野走了')
  })

  it('画面内容跨行也收；空字段不产生范围', () => {
    expect(visualScanText('画面内容：宁溪站在门口，\n手里拿着手机。')).toContain('手里拿着手机')
    expect(visualScanText('画面内容：\n文字元素：旁白（叙事）：宁溪走了。')).toBe('')
  })

  it('范围下标能映射回原文（高亮 / [图N] 用）', () => {
    const text = '画面内容：宁溪站在门口。\n文字元素：宁溪走了。'
    const ranges = visualContentRanges(text)
    expect(ranges.length).toBe(1)
    expect(text.slice(ranges[0].start, ranges[0].end)).toBe('宁溪站在门口。')
  })
})
