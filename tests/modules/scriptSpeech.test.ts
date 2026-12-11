import { describe, expect, it } from 'vitest';
import { extractScriptSpeech, splitScriptSentences } from '../../src/modules/comic/utils/scriptSpeech';

describe('extractScriptSpeech · 从剧本行提取台词（不改原文符号）', () => {
  it('连续问答（无说话人）逐句提出，按出现顺序', () => {
    const line = '「你原谅你前任了吗？」「没有啊。」「那他怎么又开直播了？」「怎么可能，他就在我旁边，开什么直播——」';
    const items = extractScriptSpeech(line);
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.text)).toEqual([
      '你原谅你前任了吗？',
      '没有啊。',
      '那他怎么又开直播了？',
      '怎么可能，他就在我旁边，开什么直播——',
    ]);
    // 原文没写说话人 → 全部留空，交给画面描述按上下文判断（不瞎猜名字）
    expect(items.every((item) => item.speaker === '')).toBe(true);
    expect(items.every((item) => item.kind === '对白')).toBe(true);
  });

  it('「名字：」前缀能认出说话人，且不串到下一句', () => {
    const line = '林小雨：“你原谅你前任了吗？”陈默：“没有啊。”林小雨：“那他怎么又开直播了？”';
    const items = extractScriptSpeech(line);
    expect(items.map((item) => `${item.speaker}:${item.text}`)).toEqual([
      '林小雨:你原谅你前任了吗？',
      '陈默:没有啊。',
      '林小雨:那他怎么又开直播了？',
    ]);
  });

  it('「名字说/问/道」形态也能识别说话人', () => {
    expect(extractScriptSpeech('陈默冷笑：“可能吗？”')[0]).toMatchObject({ speaker: '陈默', kind: '对白' });
    expect(extractScriptSpeech('林小雨低声问：“谁在外面？”')[0]).toMatchObject({ speaker: '林小雨', kind: '对白' });
  });

  it('心声 / 画外 按引号前的标记归类', () => {
    expect(extractScriptSpeech('林小雨（心声）：“不会是他。”')[0]).toMatchObject({ kind: '心声', text: '不会是他。' });
    expect(extractScriptSpeech('门外的人（画外）：“开门。”')[0]).toMatchObject({ kind: '画外', text: '开门。' });
    expect(extractScriptSpeech('林小雨心想：“他怎么会在这里。”')[0]).toMatchObject({ kind: '心声' });
  });

  it('显式旁白前缀按旁白处理，并与台词保持先后顺序', () => {
    const line = '旁白：雨下了整夜。林小雨：“你来了。”';
    const items = extractScriptSpeech(line);
    expect(items.map((item) => item.kind)).toEqual(['旁白', '对白']);
    expect(items[0]!.text).toContain('雨下了整夜');
    expect(items[1]!.text).toBe('你来了。');
  });

  it('旁白紧跟在动作句之后（句号分隔）也能识别', () => {
    // 2026-12-09：剧本行改成「动作句。旁白：叙述」的写法，旁白前不是空白而是句号
    const line = '林晚独自走在空荡的街道上。旁白：夜色渐深，街道上早已空无一人。';
    const items = extractScriptSpeech(line);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: '旁白' });
    expect(items[0]!.text).toContain('夜色渐深');
  });

  it('旁白紧跟在台词收尾引号之后也能识别', () => {
    const line = '她攥紧信。「又是这种天气。」旁白：夜色渐深，街道上早已空无一人。';
    const items = extractScriptSpeech(line);
    expect(items.map((item) => item.kind)).toEqual(['对白', '旁白']);
    expect(items[1]!.text).toContain('夜色渐深');
  });

  it('纯叙述（无引号）不产生台词——动作与环境描写不该变成旁白框', () => {
    expect(extractScriptSpeech('她推开门，看见满屋子的血。')).toEqual([]);
    expect(extractScriptSpeech('   ')).toEqual([]);
    expect(extractScriptSpeech(undefined)).toEqual([]);
  });

  it('直角引号与双直角引号同样识别', () => {
    expect(extractScriptSpeech('「站住。」')).toHaveLength(1);
    expect(extractScriptSpeech('『站住。』')).toHaveLength(1);
    expect(extractScriptSpeech('“站住。”')).toHaveLength(1);
  });

  it('空引号与超长内容不炸', () => {
    expect(extractScriptSpeech('「」')).toEqual([]);
    const long = `“${'字'.repeat(120)}”`;
    expect(extractScriptSpeech(long)[0]!.text).toHaveLength(120);
  });
});

describe('splitScriptSentences — 逐句清单（画面描述层的旁白任务表）', () => {
  it('按句号/叹号/问号/省略号/换行切句', () => {
    expect(splitScriptSentences('我老老实实地回答。我哥的队员们相继走过来。看见我，惊讶地睁大了眼睛。')).toEqual([
      '我老老实实地回答。',
      '我哥的队员们相继走过来。',
      '看见我，惊讶地睁大了眼睛。',
    ]);
    expect(splitScriptSentences('最后一分钟！\n我哥一个三分球反超对方，拿到了冠军。')).toEqual([
      '最后一分钟！',
      '我哥一个三分球反超对方，拿到了冠军。',
    ]);
  });

  it('不切引号里的句号：一句台词不能被切成两半', () => {
    // 引号内两个句号、引号外才收尾 —— 整句台词必须留在一个片段里
    const sentences = splitScriptSentences('「又是这种天气。你别来了。」我哥接过水。');
    expect(sentences).toHaveLength(1);
    expect(sentences[0]).toBe('「又是这种天气。你别来了。」我哥接过水。');
    // 没有被引号里的句号切出半个片段
    expect(sentences.some((sentence) => sentence === '「又是这种天气。')).toBe(false);
  });

  it('只有标点/空白不算一句；空输入返回空数组', () => {
    expect(splitScriptSentences('……')).toEqual([]);
    expect(splitScriptSentences('  \n  ')).toEqual([]);
    expect(splitScriptSentences(undefined)).toEqual([]);
  });
});
