import { describe, expect, it } from 'vitest';
import { buildPanelInfoText } from '../../src/modules/comic/services/panelPromptService';
import { parseStoryboardResponse, resolvePanelCellLabel } from '../../src/modules/comic/services/storyboardService';
import type { LongProjectAsset } from '../../src/modules/comic/types';

/**
 * 页级分镜协议回归（2026-05 定稿）：
 *
 * - 一个分镜 = 一页，**不产 cells**，分格与版面交给画面描述层；
 * - 页头 `·` 后面是页标题；旧数据的结构名（双格/悬浮散格）仍归 cellLabel；
 * - 说明书字段（剧情目的/范围/内容/页面容量/结尾）只进 blockText，
 *   解析器必须整段跳过，否则会被当成「说话人：台词」；
 * - 页级台词/旁白要落有序的 speech，分桶会丢「旁白 → 对白 → 旁白」的顺序。
 */

const suLi = {
  id: 'a1',
  name: '苏梨',
  type: 'character',
  aliases: [],
  variants: [{ id: 'v1', name: '黑白吊唁装', description: '吊唁装', chapterRange: { startChapterId: 'c1' }, generatedImageIds: [] }],
} as unknown as LongProjectAsset;

const huoXieShan = {
  id: 'a2',
  name: '霍谢山',
  type: 'character',
  aliases: [],
  variants: [{ id: 'v2', name: '清贵结婚遗像', description: '遗像造型', chapterRange: { startChapterId: 'c1' }, generatedImageIds: [] }],
} as unknown as LongProjectAsset;

const PAGE = `## 分镜 25 · 撕下外皮
剧情目的：呈现霍谢山仿佛站在苏梨面前，撕下清贵儒雅的外皮，露出阴翳病态的注视。读者应获得的信息：霍谢山自认恶劣不堪、扭曲病态。
剧情范围：从"就仿佛死去的霍谢山此刻就站在她的面前"开始，到"涎液满地"结束。
剧情内容：就仿佛死去的霍谢山此刻站在苏梨面前，撕下衣冠楚楚的外皮，双眸阴翳黏稠，病态地注视着她。他仿佛在说：瞧，梨梨，我就是这么恶劣不堪。
画面：灵堂内，苏梨背对供桌站立，霍谢山的半透明虚影浮在她正前方，抬手撕开自己衣冠楚楚的外皮；视觉重心落在两人之间的对峙距离上。
旁白：就仿佛死去的霍谢山此刻就站在她的面前，撕下了那张衣冠楚楚的外皮。
对白：霍谢山：“瞧，梨梨，我就是这么恶劣不堪，扭曲病态，我是一只在阴暗处窥视你已久的疯狗。”
出场资产：苏梨（黑白吊唁装）、霍谢山（清贵结婚遗像）
页面容量：剧情信息量偏高／文字容量偏高／视觉表现复杂度偏高／承载判断合理。
判断依据：本页为病态自白的开始，需给独白留承载空间。
页面结尾：结束于"涎液满地"的自白，下一页承接惊恐与想要逃离的追问。`;

describe('页级分镜协议：解析', () => {
  it('一个页块 = 一页，不产 cells，标题归 title、不占结构名槽位', () => {
    const [panel] = parseStoryboardResponse(PAGE, [suLi, huoXieShan], 'c1', {});
    expect(panel.title).toBe('撕下外皮');
    expect(panel.cells).toBeUndefined();
    // 默认协议不再产出「格数建议」：没有这一行时不得凭空给格数
    expect(panel.cellCountHint).toBeUndefined();
    // 结构名槽位空着：页头这一位是标题，不是「双格」
    expect(panel.cellLabel).toBeUndefined();
    expect(panel.content).toContain('灵堂内');
    expect(panel.content).toContain('半透明虚影');
  });

  it('说明书字段与嵌套子行不进台词，原文留在 blockText', () => {
    const [panel] = parseStoryboardResponse(PAGE, [suLi, huoXieShan], 'c1', {});
    // 五个说明书字段 + 嵌套的「判断依据」都不能变成台词
    for (const leaked of ['剧情目的', '剧情范围', '剧情内容', '页面容量', '判断依据', '页面结尾']) {
      expect(panel.dialogue ?? '', `「${leaked}」被当成了台词`).not.toContain(leaked);
      expect(panel.narration ?? '', `「${leaked}」被当成了旁白`).not.toContain(leaked);
    }
    // 一个字不丢：原文仍在 blockText，供画面描述层读
    expect(panel.blockText).toContain('剧情目的：呈现霍谢山');
    expect(panel.blockText).toContain('判断依据：本页为病态自白的开始');
  });

  it('台词/旁白落有序 speech，说话人与 delivery 拆得开', () => {
    const [panel] = parseStoryboardResponse(PAGE, [suLi, huoXieShan], 'c1', {});
    expect(panel.speech?.map((item) => item.kind)).toEqual(['旁白', '对白']);
    expect(panel.speech?.[0].text).toContain('撕下了那张衣冠楚楚的外皮');
    expect(panel.speech?.[1].speaker).toBe('霍谢山');
    // 引号被剥掉：正文字面量不带中文引号
    expect(panel.speech?.[1].text.startsWith('瞧，梨梨')).toBe(true);
  });

  it('出场资产按页级绑定，状态名逐一匹配', () => {
    const [panel] = parseStoryboardResponse(PAGE, [suLi, huoXieShan], 'c1', {});
    const names = (panel.assetBindings ?? []).map((binding) => `${binding.assetName}（${binding.visualVersionName}）`);
    expect(names).toEqual(['苏梨（黑白吊唁装）', '霍谢山（清贵结婚遗像）']);
  });

  it('画外只用于声源不在画面里；有形在画面内的话写对白', () => {
    const text = `## 分镜 3 · 门外
画面：门内只有苏梨，门缝透进走廊的光。
画外：霍谢山：“梨梨。”
对白：苏梨：“谁？”`;
    const [panel] = parseStoryboardResponse(text, [], 'c1', {});
    expect(panel.speech?.map((item) => item.kind)).toEqual(['画外', '对白']);
    expect(panel.speech?.[0].speaker).toBe('霍谢山');
  });

  it('外部粘贴格式（P25｜标题 + 本页XX + 逐行资产）也能落成页级字段', () => {
    const messy = `P25｜撕下外皮
本页剧情目的：
呈现霍谢山仿佛站在苏梨面前，撕下清贵儒雅的外皮。
本页剧情范围：
从"就仿佛死去的霍谢山此刻就站在她的面前"开始，到"涎液满地"结束。
本页剧情内容：
就仿佛死去的霍谢山此刻站在苏梨面前，撕下衣冠楚楚的外皮，双眸阴翳黏稠。
本页文字内容：
旁白：就仿佛死去的霍谢山此刻就站在她的面前，撕下了那张衣冠楚楚的外皮。
画外：霍谢山：“瞧，梨梨，我就是这么恶劣不堪。”
本页涉及资产：
A1 苏梨（黑白吊唁装）
B1 霍谢山（清贵结婚遗像）
页面容量评估：
剧情信息量：偏高
文字容量：偏高
页面结尾：
结束于"涎液满地"的自白。`;
    const [panel] = parseStoryboardResponse(messy, [suLi, huoXieShan], 'c1', {});
    expect(panel.title).toBe('撕下外皮');
    expect(panel.cells).toBeUndefined();
    // 没有「画面」字段：用「剧情内容」兜底，不能让整页解析失败
    expect(panel.content).toContain('就仿佛死去的霍谢山此刻站在苏梨面前');
    expect(panel.speech?.map((item) => item.kind)).toEqual(['旁白', '画外']);
    expect(panel.speech?.[1].speaker).toBe('霍谢山');
    // 逐行列出的资产按声明累加
    expect((panel.assetBindings ?? []).map((binding) => `${binding.assetName}（${binding.visualVersionName}）`))
      .toEqual(['苏梨（黑白吊唁装）', '霍谢山（清贵结婚遗像）']);
    // 嵌套子行不当台词
    expect(panel.dialogue ?? '').not.toContain('剧情信息量');
  });

  it('旧数据兼容：页头结构名仍归 cellLabel', () => {
    const [panel] = parseStoryboardResponse('## 分镜 2 · 双格\n【第1格】\n「画面」：两人对峙。', [], 'c1', {});
    expect(panel.cellLabel).toBe('双格');
    expect(panel.title).toBeUndefined();
    expect(resolvePanelCellLabel(panel)).toBe('双格');
  });
});

describe('页级分镜协议：交给画面描述层的信息', () => {
  const [panel] = parseStoryboardResponse(PAGE, [suLi, huoXieShan], 'c1', {});
  const text = buildPanelInfoText(panel);

  it('给标题、画面与出场资产（状态名，不带图号）', () => {
    expect(text).toContain('页面标题：撕下外皮');
    // 分镜不再给建议格数：只剩「由你按本页信息量决定」这一句
    expect(text).toContain('建议格数：未指定');
    expect(text).not.toContain('建议格数：2 格');
    expect(text).toContain('本镜原文（动作与叙述）：灵堂内');
    expect(text).toContain('出场资产：苏梨（黑白吊唁装）、霍谢山（清贵结婚遗像）');
    // 图号由生图前现算，绝不能写进画面描述提示词
    expect(text).not.toContain('图1');
    // 分格已下移：不再给页面结构
    expect(text).not.toContain('页面结构：');
  });

  it('文字按原文顺序列出，一条不漏且带说话人', () => {
    expect(text).toContain('【本页文字】');
    expect(text).toContain('1. 旁白：就仿佛死去的霍谢山此刻就站在她的面前');
    expect(text).toContain('2. 对白：霍谢山：“瞧，梨梨，我就是这么恶劣不堪');
  });

  it('说明书进提示词，且结构化字段不重复出现', () => {
    expect(text).toContain('【分镜说明书】');
    expect(text).toContain('剧情目的：呈现霍谢山');
    expect(text).toContain('页面结尾：结束于"涎液满地"的自白');
    // 画面/旁白/对白/出场资产已单独给出，说明书里不能再出现第二遍
    expect(text.split('灵堂内').length).toBe(2);
    expect(text.split('撕下了那张衣冠楚楚的外皮').length).toBe(2);
  });

  it('没有标注文字时给出旁白来源提示，不让模型把叙述当画面画掉', () => {
    const [silent] = parseStoryboardResponse('## 分镜 4 · 空镜\n画面：雨落在空荡的站台上。', [], 'c1', {});
    const silentText = buildPanelInfoText(silent);
    expect(silentText).toContain('【本页文字】\n无标注台词与显式旁白');
    expect(silentText).toContain('按旁白规则逐句提取（这是原文内容，不是凭空添加）');
  });

  // 2026-12-11：旁白从「顺手抓几句」变成「逐句过清单」——多句原文必须编号，
  // 编号就是模型的任务清单（每句决定留为旁白／并入画面／删除）。
  it('多句原文按句编号交出去，逐句处理而不是整段给', () => {
    const [panel] = parseStoryboardResponse(
      '## 分镜 5 · 赛后\n画面：我老老实实地回答。我哥的队员们相继走到了篮球场边上喝水。看见我，惊讶地睁大了眼睛。',
      [],
      'c1',
      {},
    );
    const text = buildPanelInfoText(panel);
    expect(text).toContain('本镜原文（动作与叙述）：共 3 句');
    expect(text).toContain('1. 我老老实实地回答。');
    expect(text).toContain('2. 我哥的队员们相继走到了篮球场边上喝水。');
    expect(text).toContain('3. 看见我，惊讶地睁大了眼睛。');
    expect(text).toContain('每句都要决定留为旁白／并入画面／删除');
  });
});
