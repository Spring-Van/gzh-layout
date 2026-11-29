import { describe, expect, it } from 'vitest';
import { buildAnalysisPrompt, buildScriptPrompt } from '../../src/modules/comic/services/chapterDocService';
import { buildStoryboardPrompt, buildPanelPolishPrompt } from '../../src/modules/comic/services/storyboardService';
import { buildAssetExtractionPrompt } from '../../src/modules/comic/services/assetExtractionService';
import { buildSingleAssetPrompt, buildTargetList } from '../../src/modules/comic/services/assetPromptService';
import { buildPanelPromptPrompt } from '../../src/modules/comic/services/panelPromptService';
import type { LongProjectAsset, LongProjectAssetVariant } from '../../src/modules/comic/types';

const asset = (overrides: Partial<LongProjectAsset> = {}): LongProjectAsset => ({
  id: 'a1',
  type: 'character',
  name: '角色C',
  aliases: [],
  importance: 'major',
  description: '主角',
  fixedTraits: ['黑色长发'],
  attributes: {},
  variants: [],
  sourceChapterIds: [],
  scope: 'project',
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
} as LongProjectAsset);

const variant = (overrides: Partial<LongProjectAssetVariant> = {}): LongProjectAssetVariant => ({
  id: 'v1',
  name: '阶段一',
  referenceImageIds: [],
  sourceChapterIds: [],
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
} as LongProjectAssetVariant);

describe('builder 关键行为（切换渲染引擎后）', () => {
  it('原文分析：旧英文模板自动归一化后注入章节原文', () => {
    const prompt = buildAnalysisPrompt('【章节原文】\n{{chapter_content}}', '第一章正文');
    expect(prompt).toContain('【章节原文】\n第一章正文');
    expect(prompt).not.toContain('{{');
    // 渲染不再追加任何协议段：返回格式约定由模板内容自带
    expect(prompt).not.toContain('【返回格式】');
    expect(prompt).toBe('【章节原文】\n第一章正文');
  });

  it('漫画剧本：原文分析缺失时替换为占位提示', () => {
    const prompt = buildScriptPrompt('{{章节原文}}\n{{原文分析}}', '原文', undefined);
    expect(prompt).toContain('原文');
    expect(prompt).toContain('（本章尚未生成原文分析）');
  });

  it('分镜：模板未插入的变量不再追加，未注册占位符被清理', () => {
    // 旧推荐分镜模板错误地使用 {{chapter_content}}，且不含 {{漫画剧本}} / {{原文分析}}
    const prompt = buildStoryboardPrompt('请拆分分镜。\n【章节原文】\n{{chapter_content}}', '第一场：……', '分析内容');
    expect(prompt).not.toContain('{{');
    expect(prompt).toContain('请拆分分镜。');
    expect(prompt).not.toContain('第一场：……');
    expect(prompt).not.toContain('分析内容');
  });

  it('分镜：推荐中文模板（{{漫画剧本}}/{{原文分析}}）原地替换', () => {
    const prompt = buildStoryboardPrompt('【剧本】\n{{漫画剧本}}\n【分析】\n{{原文分析}}', '剧本正文', '分析正文');
    expect(prompt).toContain('【剧本】\n剧本正文');
    expect(prompt).toContain('【分析】\n分析正文');
    expect(prompt).not.toContain('【漫画剧本】\n【');
  });

  it('分镜：章节原文可插入；有剧本时按原文渲染', () => {
    const template = '【剧本】\n{{漫画剧本}}\n【原文】\n{{章节原文}}';
    const prompt = buildStoryboardPrompt(template, '剧本正文', undefined, '第一章原文');
    expect(prompt).toContain('【剧本】\n剧本正文');
    expect(prompt).toContain('【原文】\n第一章原文');
  });

  it('分镜：剧本缺失时原文已作为剧本底稿，不再重复渲染章节原文', () => {
    const template = '【剧本】\n{{漫画剧本}}\n【原文】\n{{章节原文}}';
    const prompt = buildStoryboardPrompt(template, '第一章原文', undefined, '第一章原文');
    // 原文只出现一次（在剧本槽位）
    expect(prompt.match(/第一章原文/g)?.length).toBe(1);
    expect(prompt).toContain('（本章无独立原文）');
  });

  it('资产提取：只有模板插入了的变量才进入提示词', () => {
    const template = '提取资产。\n【漫画剧本】\n{{漫画剧本}}';
    const prompt = buildAssetExtractionPrompt(template, '第一行剧本\n第二行剧本', {
      existingAssets: [asset()],
    });
    // 插入的变量：剧本（带行号说明头）
    expect(prompt).toContain('第一行剧本');
    expect(prompt).toContain('第二行剧本');
    expect(prompt).toContain('本章剧本共 2 个分镜');
    // 没插入的变量：即使有值也不出现
    expect(prompt).not.toContain('已有视觉状态');
  });

  it('资产提取：剧本段带「一行 = 一个分镜」的行号说明头', () => {
    const prompt = buildAssetExtractionPrompt('{{漫画剧本}}', '第一镜\n第二镜\n第三镜');
    expect(prompt).toContain('本章剧本共 3 个分镜');
    expect(prompt).toContain('第 1 个非空行 = 分镜 1');
    expect(prompt).toContain('第 3 个非空行 = 分镜 3');
    // 行尾空行不计入分镜数（与 readScriptLines 同口径）
    const trailing = buildAssetExtractionPrompt('{{漫画剧本}}', '第一镜\n\n第二镜\n\n');
    expect(trailing).toContain('本章剧本共 2 个分镜');
  });

  // 2026-11-26：只给说明头不够 —— 实测模型会按情节段落估位置（真实数据整体漂 4~6 行），
  // 所以行号直接印在每行开头，模型只需引用看得见的数字。
  it('资产提取：每行剧本前印好分镜号（12｜正文），模型不用自己数行', () => {
    const prompt = buildAssetExtractionPrompt('{{漫画剧本}}', '第一镜\n第二镜\n第三镜');
    expect(prompt).toContain('1｜第一镜');
    expect(prompt).toContain('2｜第二镜');
    expect(prompt).toContain('3｜第三镜');
    // 说明头要把口径说透：行首数字就是分镜号、别自己数、抄原句不带号
    expect(prompt).toContain('每行开头的数字就是这一行的分镜号');
    expect(prompt).toContain('不要自己数');
    expect(prompt).toContain('不要带行首数字');
    // 行号前缀不改变行数：仍与 readScriptLines 同口径（空行不产）
    const trailing = buildAssetExtractionPrompt('{{漫画剧本}}', '第一镜\n\n第二镜\n\n');
    expect(trailing).toContain('1｜第一镜');
    expect(trailing).toContain('2｜第二镜');
    expect(trailing).not.toContain('3｜');
  });

  it('资产提取：不携带已有资产时清单整段消失，且不退化为「项目暂无资产」', () => {
    const template = '提取资产。\n【已有资产】\n{{已有资产}}';
    const carried = buildAssetExtractionPrompt(template, '第一镜\n第二镜', { existingAssets: [asset()] });
    expect(carried).toContain('角色C（人物；已有视觉状态：无）');

    const skipped = buildAssetExtractionPrompt(template, '第一镜\n第二镜', {
      existingAssets: [asset()],
      withoutExistingAssets: true,
    });
    expect(skipped).not.toContain('角色C');
    // 项目里明明有资产，不能渲染成「（项目暂无资产）」误导模型
    expect(skipped).not.toContain('项目暂无资产');
    expect(skipped).toContain('当作全新资产识别');
  });

  it('资产单条：逐条路径支持 {{目标生图模型}}，运行时不追加协议段', () => {
    const prompt = buildSingleAssetPrompt({
      asset: asset(),
      variant: variant({ description: '外观描述' }),
      styleContext: '整体画风：国风',
      targetImageModel: '即梦 v3',
      templateContent: '模型：{{目标生图模型}}\n状态：{{状态清单}}',
    });
    expect(prompt).toContain('模型：即梦 v3');
    expect(prompt).toContain('状态：- 资产：角色C');
    // 模板内容就是最终提示词：系统不再另附【返回格式】段
    expect(prompt.startsWith('模型：即梦 v3\n状态：- 资产：角色C（人物）')).toBe(true);
    expect(prompt).not.toContain('【返回格式】');
  });

  it('资产单条：无模板时内置兜底自带【返回格式】逐条约定', () => {
    const prompt = buildSingleAssetPrompt({
      asset: asset(),
      variant: variant({ description: '外观描述' }),
    });
    expect(prompt).toContain('【返回格式】');
    expect(prompt).toContain('## 资产名｜状态名');
  });

  // 2026-10-07：单条路径此前不读 attributes → 人物气质/身份在逐条重写时丢失，
  // 与批量路径口径不一致。现在两条路径都带上属性（前 8 项同口径）。
  it('资产单条：属性（含人物气质）与批量路径同口径传入', () => {
    const prompt = buildSingleAssetPrompt({
      asset: asset({ attributes: { 身份: '宗门弟子', 职业: '画师', 气质: '清冷、克制' } }),
      variant: variant({ description: '外观描述' }),
    });
    expect(prompt).toContain('- 属性：身份：宗门弟子；职业：画师；气质：清冷、克制');
    // 单条兜底与批量模板同口径：字段直译、不重写、有字数上限
    expect(prompt).toContain('直译，不重写');
    expect(prompt).toContain('不出现字段键名');
    expect(prompt).toContain('200~320 字');
    // 无属性时不出现空行，保持旧输出的干净形态
    const plain = buildSingleAssetPrompt({
      asset: asset(),
      variant: variant({ description: '外观描述' }),
    });
    expect(plain).not.toContain('- 属性：');
  });

  // 2026-10-24：老资产（字段化改造之前的散文数据）attributes 里没有「性别年龄／身高体型」，
  // 而模板的默认规则是「清单没写的字段跳过」→ 生成的人像没有比例依据（用户实报：
  // 输出只有「极度高瘦、窄肩」这类形容词）。所以输入侧必须显式标出缺项并说明可以换算。
  it('资产绘画提示词：人物缺身份必填项时在清单里显式标出', () => {
    const { text } = buildTargetList([
      {
        asset: asset({ name: '宋玉', description: '极度高瘦、窄肩、病态苍白', attributes: {} }),
        variants: [variant({ name: '病中' })],
      },
    ]);
    expect(text).toContain('性别年龄、身高体型');
    expect(text).toContain('绝不猜');
  });

  // 2026-10-24 二次修正：只换算性别身高还不够——老资产连「脸型／眉眼／鼻唇／皮肤头发」都没有，
  // 模板的「清单没写就跳过」会让输出只剩「常垂眼、薄唇」（用户实报）。骨相层缺字段必须推定写满。
  it('资产绘画提示词：人物缺骨相字段时要求推定写满，且与换算区分开', () => {
    const { text } = buildTargetList([
      {
        asset: asset({ name: '宋玉', description: '极度高瘦、窄肩、偏头', attributes: {} }),
        variants: [variant({ name: '病中' })],
      },
    ]);
    expect(text).toContain('【缺失项提示');
    expect(text).toContain('脸型、眉眼、鼻唇、皮肤头发、面部张力');
    expect(text).toContain('推定出一组协调值并写满');
  });

  it('资产绘画提示词：多状态只提示一次缺项，不按状态重复', () => {
    const { text } = buildTargetList([
      {
        asset: asset({ name: '宋玉', attributes: {} }),
        variants: [variant({ name: '初始' }), variant({ name: '病中' }), variant({ name: '康复' })],
      },
    ]);
    const hits = text.split('面部张力——字段缺失').length - 1;
    expect(hits).toBe(1);
  });

  it('资产绘画提示词：人物已有性别年龄与身高体型时不标缺项', () => {
    const { text } = buildTargetList([
      {
        asset: asset({ attributes: { 性别年龄: '男·21±2', 身高体型: '172cm·6.5头身·中等·肩窄' } }),
        variants: [variant()],
      },
    ]);
    expect(text).not.toContain('缺失必填项');
  });

  it('资产绘画提示词：场景与道具不参与身份必填项检查', () => {
    const { text } = buildTargetList([
      { asset: asset({ type: 'scene', name: '教室', attributes: {} }), variants: [variant()] },
      { asset: asset({ type: 'prop', name: '裁信刀', attributes: {} }), variants: [variant()] },
    ]);
    expect(text).not.toContain('缺失必填项');
  });

  it('分镜单页 AI 优化：携带本页页块文本与剧本上下文，并复用分镜输出协议', () => {
    const block = [
      '【第1格】',
      '「景别」：近景',
      '「画面」：角色A指节收紧，关键道具缠上小臂。',
      '「台词」：角色A：“破坏了它的关键部分，跟要了它的命有什么区别？”',
    ].join('\n');
    const prompt = buildPanelPolishPrompt(block, '第一场 室内·夜：两方对峙');
    // 本页原文与剧本上下文都要给到模型
    expect(prompt).toContain(block);
    expect(prompt).toContain('【当前这一页分镜】');
    expect(prompt).toContain('第一场 室内·夜：两方对峙');
    // 输出仍走页块协议（解析器据此回填格列表）
    expect(prompt).toContain('## 分镜 N');
    expect(prompt).toContain('第X格');
    expect(prompt).toContain('字段名：内容');
    expect(prompt).not.toContain('### 第X格');
    expect(prompt).not.toContain('- 字段名：内容');
    // 校正说明与新符号规则一致
    expect(prompt).toContain('「景别」');
    expect(prompt).toContain('说话人：“台词”');
    // 未提供剧本时给出占位，避免指令空洞
    expect(buildPanelPolishPrompt(block)).toContain('（本章尚未生成剧本）');
  });

  it('画面描述：多格页把每格字段（景别/镜头/画面/人物/动作/表情/光效）一并交给模型', () => {
    const panel = {
      id: 'p1', order: 1, content: '汇总画面', shot: '近景/中景',
      cellLabel: '双格',
      assetBindings: [],
      cells: [
        { shot: '近景', camera: '从侧脸下摇至小臂', content: '手臂占前景，指节收紧。', cast: '角色A', action: '指节收紧', expression: '侧脸冷硬', lighting: '暖黄顶灯', sfx: '“啪——”灯管熄灭' },
        { shot: '中景', content: '角色B站在室内。', cast: '角色B' },
      ],
    };
    const prompt = buildPanelPromptPrompt({
      templateContent: '{{当前分镜}}',
      panel: panel as any,
      chapterOutline: '',
      prevEntries: [],
    });
    // 页面结构（分镜声明的格数标签）必须显式传给模型，画面描述层据此决定分格结构与主格
    expect(prompt).toContain('页面结构：双格（本页 2 格）');
    expect(prompt).toContain('分格详情：');
    expect(prompt).toContain('第1格');
    expect(prompt).toContain('景别：近景');
    expect(prompt).toContain('镜头：从侧脸下摇至小臂');
    expect(prompt).toContain('人物：角色A');
    expect(prompt).toContain('动作：指节收紧');
    expect(prompt).toContain('表情：侧脸冷硬');
    expect(prompt).toContain('光效：暖黄顶灯');
    // 拟声词随「音效」进入画面描述，供其画成图上的艺术字
    expect(prompt).toContain('音效：“啪——”灯管熄灭');
    expect(prompt).toContain('第2格');
    // 页级分镜（无 cells）：不再给页面结构，改给页级信息 + 建议格数
    const legacy = buildPanelPromptPrompt({
      templateContent: '{{当前分镜}}',
      panel: { id: 'p2', order: 2, content: '两人对峙', assetBindings: [] } as any,
      chapterOutline: '',
      prevEntries: [],
    });
    expect(legacy).not.toContain('分格详情：');
    expect(legacy).not.toContain('页面结构：');
    expect(legacy).toContain('建议格数：未指定');
    // 页级字段要真的进提示词：标题、建议格数、文字（按顺序）、说明书、资产状态（不给图号）
    const pageLevel = buildPanelPromptPrompt({
      templateContent: '{{当前分镜}}',
      panel: {
        id: 'p3', order: 3, content: '灵堂内两人对峙', title: '撕下外皮', cellCountHint: 2,
        assetBindings: [{ assetName: '角色A', visualVersionName: '黑色大衣', matchSource: 'model' }],
        speech: [
          { kind: '旁白', text: '她认出那道疤的时候，雨还在下。' },
          { kind: '对白', speaker: '角色A', text: '是这个人吗？' },
        ],
        blockText: '剧情目的：确认身份。\n画面：灵堂内两人对峙\n旁白：她认出那道疤的时候，雨还在下。\n页面结尾：停在牙齿打颤上。',
      } as any,
      chapterOutline: '',
      prevEntries: [],
    });
    expect(pageLevel).toContain('页面标题：撕下外皮');
    expect(pageLevel).toContain('建议格数：2 格');
    expect(pageLevel).toContain('出场资产：角色A（黑色大衣）');
    expect(pageLevel).not.toContain('图1');
    expect(pageLevel).toContain('1. 旁白：她认出那道疤的时候，雨还在下。');
    expect(pageLevel).toContain('2. 对白：角色A：“是这个人吗？”');
    expect(pageLevel).toContain('剧情目的：确认身份。');
    expect(pageLevel).toContain('页面结尾：停在牙齿打颤上。');
    // 结构化字段不能同时出现在说明书里（否则同一句会被模型写两遍）
    expect(pageLevel.split('画面：灵堂内两人对峙').length).toBe(2);
  });
});
