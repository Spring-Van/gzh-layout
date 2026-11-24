import { describe, expect, it } from 'vitest'
import {
  appendParagraph,
  insertParagraphAfter,
  mergeParagraphUp,
  paragraphWordCount,
  parseParagraphs,
  removeParagraph,
  serializeParagraphs,
  setParagraphText,
  splitParagraph,
} from '../../src/modules/comic/utils/scriptParagraphs'

/** 剧本生成返回的真实形态：逐行 Markdown，全篇没有空行。 */
const SAMPLE = `## 场景 S01 · 雨夜便利店
### 1 场景信息
- 场景：便利店门口｜深夜｜雨
- 出场人物：她、他
### 5 旁白设计
- 旁白：雨下了一整夜。
### 6 人物对白
- 对白：又是这个点。`

describe('剧本段落：一行一张卡', () => {
  it('逐行切分，Markdown 行也各成一张卡', () => {
    const doc = parseParagraphs(SAMPLE)
    expect(doc.paragraphs).toHaveLength(8)
    expect(doc.paragraphs[0].text).toBe('## 场景 S01 · 雨夜便利店')
    expect(doc.paragraphs[3].text).toBe('- 出场人物：她、他')
  })

  it('空行不产卡片，只作为间距保留', () => {
    const doc = parseParagraphs('A\n\nB\n\n\nC')
    expect(doc.paragraphs.map((p) => p.text)).toEqual(['A', 'B', 'C'])
    expect(doc.paragraphs[1].before).toBe('\n\n')
    expect(doc.paragraphs[2].before).toBe('\n\n\n')
  })

  it('不解析任何 markdown 结构，井号与短横线都是正文', () => {
    const doc = parseParagraphs('## S01 一场\n- 旁白：雨')
    expect(doc.paragraphs.map((p) => p.text)).toEqual(['## S01 一场', '- 旁白：雨'])
  })

  it('行尾空格留在正文里，行首缩进不被吞掉', () => {
    const doc = parseParagraphs('  A  \nB')
    expect(doc.paragraphs[0].text).toBe('  A  ')
    expect(doc.paragraphs[1].text).toBe('B')
  })
})

describe('剧本段落：往返无损', () => {
  const cases = [
    SAMPLE,
    '',
    '\n',
    '\n\n',
    'A\n\nB',
    'A\n\n',
    '\n\nA',
    'A\n   \nB',
    'A  \n\n  B',
    '只有一段',
    'A\n\n\n\nB\n\nC\n',
    'A\r\nB\r\n',
    'A\r\n\r\nB',
  ]

  for (const [index, content] of cases.entries()) {
    it(`样例 ${index + 1}：parse → serialize 逐字节还原`, () => {
      expect(serializeParagraphs(parseParagraphs(content))).toBe(content)
    })
  }
})

describe('剧本段落：编辑与结构操作', () => {
  it('改一段正文，其它段与空行不变', () => {
    const doc = parseParagraphs(SAMPLE)
    setParagraphText(doc.paragraphs[5], '- 旁白：雨下了一整夜，没停。')
    const out = serializeParagraphs(doc)
    expect(out).toContain('- 旁白：雨下了一整夜，没停。\n### 6 人物对白')
    expect(out.split('\n')).toHaveLength(SAMPLE.split('\n').length)
  })

  it('合并到上一段：两行并成一行（不能留换行，否则重新解析又变回两张卡）', () => {
    const doc = parseParagraphs('A\nB')
    expect(mergeParagraphUp(doc, 1)).toBe(true)
    expect(doc.paragraphs).toHaveLength(1)
    expect(doc.paragraphs[0].text).toBe('AB')
    // 关键：合并结果再解析仍是一张卡
    expect(parseParagraphs(serializeParagraphs(doc)).paragraphs).toHaveLength(1)
  })

  it('第一段不能合并', () => {
    const doc = parseParagraphs(SAMPLE)
    expect(mergeParagraphUp(doc, 0)).toBe(false)
  })

  it('在光标处拆分：两段文字合起来仍是原句，中间是一个换行', () => {
    const doc = parseParagraphs('她把伞靠在门口，风铃响了一下。')
    const original = doc.paragraphs[0].text
    expect(splitParagraph(doc, 0, 6)).toBe(true)
    expect(doc.paragraphs).toHaveLength(2)
    expect(doc.paragraphs[0].text + doc.paragraphs[1].text).toBe(original)
    expect(serializeParagraphs(doc)).toBe(`${doc.paragraphs[0].text}\n${doc.paragraphs[1].text}`)
  })

  it('拆分落在首尾不生效', () => {
    const doc = parseParagraphs('一句话。')
    expect(splitParagraph(doc, 0, 0)).toBe(false)
    expect(splitParagraph(doc, 0, 999)).toBe(false)
  })

  it('删除中间一段：前后直接接上，不留多余空行', () => {
    const doc = parseParagraphs('A\nB\nC')
    expect(removeParagraph(doc, 1)).toBe(true)
    expect(doc.paragraphs.map((p) => p.text)).toEqual(['A', 'C'])
    expect(serializeParagraphs(doc)).toBe('A\nC')
  })

  it('删除第一段：前导空白交给新的第一段', () => {
    const doc = parseParagraphs('\n\nA\nB')
    removeParagraph(doc, 0)
    expect(serializeParagraphs(doc)).toBe('\n\nB')
  })

  it('删除最后一段：尾随空白收敛，不堆空行', () => {
    const doc = parseParagraphs('A\nB')
    removeParagraph(doc, 1)
    expect(serializeParagraphs(doc)).toBe('A')
  })

  it('末尾追加空段落：序列化多一个换行', () => {
    const doc = parseParagraphs('A')
    const added = appendParagraph(doc)
    expect(added.text).toBe('')
    expect(serializeParagraphs(doc)).toBe('A\n')
  })

  it('在指定段后插入空段落', () => {
    const doc = parseParagraphs('A\nB')
    expect(insertParagraphAfter(doc, 0)?.text).toBe('')
    expect(doc.paragraphs).toHaveLength(3)
    expect(serializeParagraphs(doc)).toBe('A\n\nB')
  })

  it('同一行连插两次，id 不能重复（否则 Vue key 打架）', () => {
    const doc = parseParagraphs('A\nB')
    insertParagraphAfter(doc, 0)
    insertParagraphAfter(doc, 0)
    const ids = doc.paragraphs.map((paragraph) => paragraph.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('字数不含空白', () => {
    expect(paragraphWordCount({ id: 'x', text: '雨 下\n了', before: '', after: '' })).toBe(3)
  })
})
