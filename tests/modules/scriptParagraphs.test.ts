import { describe, expect, it } from 'vitest';
import {
  insertTextAtSelection,
  parseParagraphs,
  serializeParagraphs,
  stripScriptLineContinuation,
} from '../../src/modules/comic/utils/scriptParagraphs';

describe('stripScriptLineContinuation · 去掉行尾续行符', () => {
  it('去掉每行末尾的反斜杠（Markdown 硬换行语法），行结构不变', () => {
    const dirty = [
      '网恋被骗五十万后，我实在咽不下这口气。我跑到对方的城市，强行要求他补偿我。\\',
      '可对方很有骨气，抵死不承认自己是骗子。为了逼他认错，我准备了更羞辱的手段。\\',
      '计划原本进行得很顺利，在我的威胁之下，他不情不愿地跪在地上叫我主人。',
    ].join('\n');
    const clean = stripScriptLineContinuation(dirty);
    expect(clean).not.toContain('\\');
    expect(clean.split('\n')).toHaveLength(3);
    expect(clean.split('\n')[0]).toBe('网恋被骗五十万后，我实在咽不下这口气。我跑到对方的城市，强行要求他补偿我。');
  });

  it('连续多个反斜杠、以及反斜杠前后的空格一起清掉', () => {
    expect(stripScriptLineContinuation('第一行 \\\\')).toBe('第一行');
    expect(stripScriptLineContinuation('第一行  \\  ')).toBe('第一行');
    expect(stripScriptLineContinuation('第一行　\\')).toBe('第一行');
  });

  it('CRLF 行尾同样处理，且 \\r 保留（换行不改）', () => {
    expect(stripScriptLineContinuation('a\\\r\nb\\\r\nc')).toBe('a\r\nb\r\nc');
  });

  it('行内的反斜杠不动（可能是正文：路径、公式、转义写法）', () => {
    const text = '他打开了 C:\\Windows\\System32 那个目录。\n第二行正常';
    expect(stripScriptLineContinuation(text)).toBe(text);
  });

  it('没有反斜杠时原样返回同一个字符串（不做无谓复制）', () => {
    const text = '普通的一行剧本。\n第二行。';
    expect(stripScriptLineContinuation(text)).toBe(text);
  });

  it('空值与只有反斜杠的行不炸', () => {
    expect(stripScriptLineContinuation('')).toBe('');
    expect(stripScriptLineContinuation('\\')).toBe('');
    expect(stripScriptLineContinuation('a\\\nb')).toBe('a\nb');
  });

  it('清洗后的文本仍能无损往返段落视图', () => {
    const clean = stripScriptLineContinuation('甲。\\\n乙。\\\n丙。');
    const doc = parseParagraphs(clean);
    expect(doc.paragraphs.map((p) => p.text)).toEqual(['甲。', '乙。', '丙。']);
    expect(serializeParagraphs(doc)).toBe(clean);
  });
});

describe('insertTextAtSelection · 粘贴插入', () => {
  it('光标位置插入，光标落在插入内容之后', () => {
    const result = insertTextAtSelection('甲乙丙', '新', 1, 1);
    expect(result.text).toBe('甲新乙丙');
    expect(result.caret).toBe(2);
  });

  it('替换选区：选中部分被插入内容取代', () => {
    const result = insertTextAtSelection('甲乙丙丁', '新', 1, 3);
    expect(result.text).toBe('甲新丁');
    expect(result.caret).toBe(2);
  });

  it('start / end 互换也能正确处理（浏览器偶尔给反的）', () => {
    expect(insertTextAtSelection('甲乙丙丁', '新', 3, 1).text).toBe('甲新丁');
  });

  it('越界值钳到合法范围，不丢字也不抛错', () => {
    expect(insertTextAtSelection('甲乙', '新', -5, 99).text).toBe('新');
    expect(insertTextAtSelection('甲乙', '新', 99, 99).text).toBe('甲乙新');
    expect(insertTextAtSelection('', '新', 0, 0).text).toBe('新');
  });

  it('NaN 视作 0', () => {
    expect(insertTextAtSelection('甲乙', '新', Number.NaN, Number.NaN).text).toBe('新甲乙');
  });

  it('插入空串等于删掉选区', () => {
    expect(insertTextAtSelection('甲乙丙', '', 1, 2).text).toBe('甲丙');
  });
});