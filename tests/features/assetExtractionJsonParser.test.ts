import { describe, expect, it } from 'vitest';
import {
  AssetExtractionJsonError,
  parseAssetExtractionJson,
} from '../../src/modules/comic/services/assetExtractionJsonParser';

const character = (overrides: Record<string, unknown> = {}) => ({
  名称: '角色C', 别名: ['别称'], 重要性: '主要', 原文依据: ['主角登场'],
  性别年龄: '女·30±3', 身高体型: '178cm·瘦高', 脸型: '长方脸', 眉眼: '剑眉·细长眼',
  鼻唇: '直鼻·薄唇', 皮肤头发: '黑短发', 标志: '左眉尾断疤', 面部张力: '克制',
  视觉状态: [{
    状态名: '阶段一', 状态标签: ['便装'],
    服装: { 廓形: 'H直筒', 腰线: '高' },
    剧情锚点: '全章默认',
    出处: [{ 分镜: [1, 2, 3], 原句: '主角登场' }],
  }],
  ...overrides,
});

describe('parseAssetExtractionJson · JSON 协议', () => {
  it('三类数组解析为候选，字段键进 attributes，服装拍平成键=值串', () => {
    const candidates = parseAssetExtractionJson(JSON.stringify({
      人物: [character()],
      场景: [{ 名称: '示例地点', 重要性: '次要', 时代地域: '现代', 视觉状态: [{ 状态名: '全章默认', 视觉描述: '同资产字段', 剧情锚点: '全章默认', 出处: [] }] }],
      道具: [],
    }));
    expect(candidates).toHaveLength(2);
    const [person, scene] = candidates;
    expect(person).toMatchObject({ name: '角色C', type: 'character', importance: 'major', aliases: ['别称'] });
    expect(person.attributes['性别年龄']).toBe('女·30±3');
    expect(person.attributes['标志']).toBe('左眉尾断疤');
    expect(person.content).toContain('### 视觉状态：阶段一');
    expect(person.states?.[0]?.description).toBe('廓形=H直筒｜腰线=高');
    expect(person.states?.[0]?.evidence).toEqual([
      { scriptLine: 1, text: '主角登场' },
      { scriptLine: 2, text: '主角登场' },
      { scriptLine: 3, text: '主角登场' },
    ]);
    expect(scene.type).toBe('scene');
    expect(scene.attributes['时代地域']).toBe('现代');
  });

  it('容错：分镜号写成区间字符串 / 数组混排都能解析', () => {
    const candidates = parseAssetExtractionJson(JSON.stringify({
      人物: [character({
        视觉状态: [
          { 状态名: '甲', 出处: [{ 分镜: '3-5', 原句: '区间写法' }] },
          { 状态名: '乙', 出处: [{ 分镜: [7, '9-11'], 原句: '混排写法' }] },
        ],
      })],
      场景: [], 道具: [],
    }));
    const [a, b] = candidates[0].states!;
    expect(a.evidence).toEqual([
      { scriptLine: 3, endLine: 5, text: '区间写法' },
    ]);
    expect(b.evidence).toEqual([
      { scriptLine: 7, text: '混排写法' },
      { scriptLine: 9, endLine: 11, text: '混排写法' },
    ]);
  });

  it('容错：顶层直接给资产数组（漏外层分类）时按字段特征归类', () => {
    const candidates = parseAssetExtractionJson(JSON.stringify([
      { 类型: '场景', 名称: '礼堂', 空间类型: '室内', 尺度: '大', 视觉状态: [{ 状态名: '全章默认', 视觉描述: '同资产字段', 出处: [] }] },
      character(),
    ]));
    expect(candidates.map((item) => `${item.type}:${item.name}`).sort()).toEqual(['character:角色C', 'scene:礼堂']);
    // 没写「类型」的按独有字段猜：人物字段命中最多
    const byName = candidates.find((item) => item.name === '角色C');
    expect(byName?.type).toBe('character');
  });

  it('容错：别名 / 原文依据写成单字符串也能收', () => {
    const candidates = parseAssetExtractionJson(JSON.stringify({
      人物: [character({ 别名: '别称一、别称二', 原文依据: '主角登场' })],
      场景: [], 道具: [],
    }));
    expect(candidates[0].aliases).toEqual(['别称一', '别称二']);
    expect(candidates[0].evidence).toEqual(['主角登场']);
  });

  it('被代码块围栏包裹 / 前后夹杂解释文字时仍可解析', () => {
    const payload = JSON.stringify({ 人物: [character()], 场景: [], 道具: [] });
    const candidates = parseAssetExtractionJson(`以下是提取结果：\n\`\`\`json\n${payload}\n\`\`\`\n请查收。`);
    expect(candidates).toHaveLength(1);
  });

  it('围栏只是外层包装：带围栏 / 不带围栏 / 夹解释文字，解析结果完全一致', () => {
    // 模板现在要求模型把 JSON 放进 ```json 代码块（方便用户复制），
    // 但解析**不依赖**围栏存在：模型不听话、直接吐裸 JSON 时照样要能解析。
    const payload = JSON.stringify({ 人物: [character()], 场景: [], 道具: [] });
    // 候选里带随机 id，只比对内容字段
    const shape = (list: ReturnType<typeof parseAssetExtractionJson>) =>
      list.map((item) => ({
        name: item.name,
        type: item.type,
        importance: item.importance,
        attributes: item.attributes,
        states: item.states?.map((state) => ({ name: state.name, description: state.description, evidence: state.evidence })),
      }));

    const bare = shape(parseAssetExtractionJson(payload));
    const fenced = shape(parseAssetExtractionJson('```json\n' + payload + '\n```'));
    const noisy = shape(parseAssetExtractionJson('好的：\n```json\n' + payload + '\n```\n以上。'));
    expect(fenced).toEqual(bare);
    expect(noisy).toEqual(bare);
  });

  it('非 JSON / 空数组 / 缺名称的条目：报错或跳过', () => {
    expect(() => parseAssetExtractionJson('这是纯文本，没有 JSON')).toThrow(AssetExtractionJsonError);
    expect(() => parseAssetExtractionJson('{"人物": [], "场景": [], "道具": []}')).toThrow(AssetExtractionJsonError);
    // 缺名称的条目跳过，不影响其它条目
    const candidates = parseAssetExtractionJson(JSON.stringify({
      人物: [{ 重要性: '主要' }, character()],
      场景: [], 道具: [],
    }));
    expect(candidates).toHaveLength(1);
    expect(candidates[0].name).toBe('角色C');
  });
});
