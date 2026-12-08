import { describe, expect, it } from 'vitest';
import { parseStoryboardResponse, parsePanelBlock, parsePageLevelBlock, serializePanelBlock, summarizeCells, cellCountLabel, resolvePanelCellLabel } from '../../src/modules/comic/services/storyboardService';
import { parseAssetExtractionResponse, parseCandidateContent, countCandidatesAppearances, buildAssetExtractionPrompt } from '../../src/modules/comic/services/assetExtractionService';
import { sanitizeExternalAiResult } from '../../src/modules/comic/services/manualImportService';

describe('手动导入：解析函数复用（外部 AI 代跑）', () => {
  it('自动移除 XML 思考块，只保留正式 Markdown 正文', () => {
    const result = sanitizeExternalAiResult('<think>先分析格式，再组织内容。</think>\n\n## 分镜 1\n- 画面：角色推门而入');
    expect(result.removedThinking).toBe(true);
    expect(result.content).toBe('## 分镜 1\n- 画面：角色推门而入');
  });

  it('自动移除「思考过程」前缀，不误删正文中的同名字段', () => {
    const result = sanitizeExternalAiResult('思考过程：\n先判断应该使用双格。\n\n## 分镜 1 · 双格\n### 第1格\n- 画面：角色抬头。');
    expect(result.removedThinking).toBe(true);
    expect(result.content).toContain('## 分镜 1 · 双格');
    expect(result.content).not.toContain('先判断应该使用双格');
  });

  it('没有明确思考标记时保持原文，避免误删正常导入内容', () => {
    const raw = '## 分镜 1\n- 画面：角色推门而入';
    expect(sanitizeExternalAiResult(raw)).toEqual({ content: raw, removedThinking: false });
  });

  it('分镜：解析标准 Markdown 为结构化分镜（与 LLM 路径同解析器）', () => {
    const content = [
      '## 分镜 1',
      '- 画面：清晨，角色D推开房门',
      '- 镜头：中景',
      '- 对白：早',
      '## 分镜 2',
      '- 画面：窗外雨落',
      '- 镜头：远景',
      '- 旁白：夜雨滂沱',
    ].join('\n');
    const panels = parseStoryboardResponse(content, [], 'c1', {});
    expect(panels).toHaveLength(2);
    expect(panels[0].content).toBe('清晨，角色D推开房门');
    expect(panels[0].shot).toBe('中景');
    expect(panels[0].dialogue).toBe('早');
    expect(panels[1].narration).toBe('夜雨滂沱');
  });

  it('分镜：无有效分镜结构时抛错（导入弹窗据此红字提示）', () => {
    expect(() => parseStoryboardResponse('这是一段没有任何分镜标题的文本', [], 'c1', {})).toThrow();
  });

  it('分镜：解析页块格式（一页一块、一格一行、台词带说话人）', () => {
    const content = [
      '## 分镜 1 · 单格',
      '①【中景】角色A把关键道具护到身后，冷脸盯着角色B。',
      '角色A：角色B，你怎么能那么残忍？',
      '## 分镜 2 · 双格',
      '①【近景】角色A指节收紧，关键道具缠上小臂。',
      '角色A：破坏了它的关键部分，跟要了它的命有什么区别？',
      '②【中景】角色B站在沙发边，眉头拧起。',
    ].join('\n');
    const panels = parseStoryboardResponse(content, [], 'c1', {});
    expect(panels).toHaveLength(2);
    expect(panels[0].cells).toHaveLength(1);
    expect(panels[0].cells?.[0]).toMatchObject({ shot: '中景', content: '角色A把关键道具护到身后，冷脸盯着角色B。', speaker: '角色A' });
    expect(panels[0].dialogue).toBe('角色A：角色B，你怎么能那么残忍？');
    expect(panels[1].cells).toHaveLength(2);
    expect(panels[1].shot).toBe('近景/中景');
    expect(panels[1].cells?.[0].dialogue).toBe('破坏了它的关键部分，跟要了它的命有什么区别？');
    expect(panels[1].cells?.[1]).toMatchObject({ shot: '中景', content: '角色B站在沙发边，眉头拧起。' });
    expect(panels[1].cells?.[1].dialogue).toBeUndefined();
  });

  it('分镜：识别心声 / 画外音 / 无人称旁白', () => {
    const content = [
      '## 分镜 4 · 单格',
      '①【特写】角色B睫毛低垂，张了张嘴又把话咽回去。',
      '角色A（画外）：你怎么能说出这种话？',
      '## 分镜 5 · 单格',
      '①【特写】关键道具昂起一端，表面弯成月牙。',
      '关键道具（心声）：果然，角色A最爱的是我！',
      '旁白：三年后，一切都不一样了。',
    ].join('\n');
    const panels = parseStoryboardResponse(content, [], 'c1', {});
    expect(panels[0].cells?.[0]).toMatchObject({ speaker: '角色A', delivery: '画外', dialogue: '你怎么能说出这种话？' });
    expect(panels[1].cells?.[0]).toMatchObject({ speaker: '关键道具', delivery: '心声', dialogue: '果然，角色A最爱的是我！' });
    expect(panels[1].cells?.[0].narration).toBe('三年后，一切都不一样了。');
  });

  it('分镜：页头 Markdown、格内普通文本，多页逐字段解析', () => {
    const content = [
      '## 分镜 1 · 双格',
      '第1格',
      '景别：近景',
      '画面：角色A的手臂占前景，指节收紧。',
      '台词：角色A：“站住。”',
      '第2格',
      '景别：中景',
      '画面：角色B停在原地，没有回头。',
      '旁白：风停了。',
      '## 分镜 2 · 单格',
      '第1格',
      '景别：特写',
      '画面：关键道具躺在地上，泛着冷光。',
      '备注：冷光必须画出来。',
    ].join('\n');
    const panels = parseStoryboardResponse(content, [], 'c1', {});
    expect(panels).toHaveLength(2);
    expect(panels[0].cellLabel).toBe('双格');
    expect(panels[0].cells?.[0]).toMatchObject({ shot: '近景', speaker: '角色A', dialogue: '站住。' });
    expect(panels[0].cells?.[1]).toMatchObject({ shot: '中景', narration: '风停了。' });
    expect(panels[1].cells?.[0]).toMatchObject({ shot: '特写', note: '冷光必须画出来。' });
  });

  it('分镜：兼容 v2 行内分格（‖ 分格、｜ 分字段）', () => {
    const panels = parseStoryboardResponse('## 分镜 1\n近景｜角色A指节收紧 ‖ 中景｜角色B皱眉｜角色B：你怎么能那么残忍？', [], 'c1', {});
    expect(panels[0].cells).toHaveLength(2);
    expect(panels[0].cells?.[0]).toMatchObject({ shot: '近景', content: '角色A指节收紧' });
    expect(panels[0].cells?.[1]).toMatchObject({ shot: '中景', speaker: '角色B', dialogue: '你怎么能那么残忍？' });
  });

  it('分镜：v4 页块格式（【第X格】+「字段名」：内容，符号规则）逐字段解析', () => {
    const content = [
      '## 分镜 1 · 双格',
      '【第1格】',
      '「景别」：近景转特写',
      '「镜头」：从角色A侧脸下摇至小臂',
      '「画面」：角色A的手臂占前景，指节收紧，青筋凸起。',
      '「人物」：角色A',
      '「动作」：指节收紧，手臂绷紧。',
      '「表情」：侧脸冷硬，眼神压着怒意。',
      '「台词」：角色A：“破坏了它的关键部分，跟要了它的命有什么区别？”',
      '「音效」：沙沙——鳞片摩擦。',
      '「光效」：暖黄顶灯，背景压暗。',
      '【第2格】',
      '「景别」：中景',
      '「画面」：角色B一手扶住室内靠背，身体微僵。',
      '「人物」：角色B',
      '「心声」：角色B：“他到底想干什么……”',
      '「旁白」：夜色压下来，屋里的灯忽然灭了。',
      '「备注」：灯灭必须画出来。',
    ].join('\n');
    const panels = parseStoryboardResponse(content, [], 'c1', {});
    expect(panels).toHaveLength(1);
    expect(panels[0].cellLabel).toBe('双格');
    expect(panels[0].cells).toHaveLength(2);
    expect(panels[0].cells?.[0]).toMatchObject({
      shot: '近景转特写', camera: '从角色A侧脸下摇至小臂', cast: '角色A',
      action: '指节收紧，手臂绷紧。', expression: '侧脸冷硬，眼神压着怒意。',
      speaker: '角色A', dialogue: '破坏了它的关键部分，跟要了它的命有什么区别？',
      sfx: '沙沙——鳞片摩擦。', lighting: '暖黄顶灯，背景压暗。',
    });
    expect(panels[0].cells?.[1]).toMatchObject({
      shot: '中景', cast: '角色B', delivery: '心声', speaker: '角色B',
      narration: '夜色压下来，屋里的灯忽然灭了。', note: '灯灭必须画出来。',
    });
    // 页级字段照旧汇总（生图推导 / 概览 / 资产计数等消费方无需改造）
    expect(panels[0].shot).toBe('近景转特写/中景');
    expect(panels[0].dialogue).toContain('角色B（心声）：他到底想干什么……');
  });

  it('分镜：旧 v5 Markdown 页块文本兼容解析并升级为普通文本（台词正文入库去引号）', () => {
    const text = [
      '### 第1格',
      '- 景别：近景转特写',
      '- 镜头：从角色A侧脸下摇至小臂',
      '- 画面：角色A的手臂占前景，指节收紧，青筋凸起。',
      '- 人物：角色A',
      '- 动作：指节收紧，手臂绷紧。',
      '- 表情：侧脸冷硬，眼神压着怒意。',
      '- 台词：角色A：“破坏了它的关键部分，跟要了它的命有什么区别？”',
      '- 音效：沙沙——鳞片摩擦。',
      '- 光效：暖黄顶灯，背景压暗。',
      '### 第2格',
      '- 景别：中景',
      '- 画面：角色B一手扶住室内靠背，身体微僵。',
      '- 人物：角色B',
      '- 心声：角色B：“他到底想干什么……”',
      '- 旁白：夜色压下来，屋里的灯忽然灭了。',
      '- 备注：灯灭必须画出来。',
    ].join('\n');
    const cells = parsePanelBlock(text);
    expect(cells).toHaveLength(2);
    // 页级汇总保持裸文本——这两个字段会喂给下一环节的画面描述提示词
    const summary = summarizeCells(cells);
    expect(summary.dialogue).toBe('角色A：破坏了它的关键部分，跟要了它的命有什么区别？\n角色B（心声）：他到底想干什么……');
    expect(summary.narration).toBe('夜色压下来，屋里的灯忽然灭了。');
    // 序列化统一为页头 Markdown、格内普通文本
    const serialized = serializePanelBlock({ id: 'p1', order: 1, content: '', cells, assetBindings: [] });
    expect(serialized).toContain('第1格');
    expect(serialized).toContain('景别：近景转特写');
    expect(serialized).not.toContain('### 第1格');
    expect(serialized).not.toContain('- 景别：近景转特写');
    expect(parsePanelBlock(serialized)).toEqual(cells);
  });

  it('分镜：v4 页块格式（【第X格】+「字段名」：）作为历史兼容仍可解析，序列化升级为新协议', () => {
    const v4 = [
      '【第1格】',
      '「景别」：近景转特写',
      '「镜头」：从角色A侧脸下摇至小臂',
      '「画面」：角色A的手臂占前景，指节收紧，青筋凸起。',
      '「台词」：角色A：“破坏了它的关键部分，跟要了它的命有什么区别？”',
    ].join('\n');
    const cells = parsePanelBlock(v4);
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ shot: '近景转特写', camera: '从角色A侧脸下摇至小臂', speaker: '角色A' });
    // 打开即升级：旧符号重新序列化为页内普通文本
    const upgraded = serializePanelBlock({ id: 'p1', order: 1, content: '', cells, assetBindings: [] });
    expect(upgraded).toContain('第1格');
    expect(upgraded).toContain('景别：近景转特写');
    expect(parsePanelBlock(upgraded)).toEqual(cells);
  });

  it('分镜：兼容旧 v3 页块（①【镜头】画面 + 说话人：【台词】），序列化升级为 v4', () => {
    const v3 = [
      '①【近景】角色A指节收紧，关键道具缠上小臂。',
      '角色A：【破坏了它的关键部分，跟要了它的命有什么区别？】',
      '②【中景】角色B站在沙发边，眉头拧起。',
      '旁白：【空气安静了一分钟。】',
    ].join('\n');
    const cells = parsePanelBlock(v3);
    expect(cells).toHaveLength(2);
    expect(cells[0]).toMatchObject({ shot: '近景', speaker: '角色A', dialogue: '破坏了它的关键部分，跟要了它的命有什么区别？' });
    expect(cells[1]).toMatchObject({ shot: '中景', narration: '空气安静了一分钟。' });
    // 打开即升级：旧文本重新序列化为页头 Markdown、格内普通文本
    const upgraded = serializePanelBlock({ id: 'p1', order: 1, content: '', cells, assetBindings: [] });
    expect(upgraded).toContain('第1格');
    expect(upgraded).toContain('景别：近景');
    expect(upgraded).toContain('台词：角色A：“破坏了它的关键部分，跟要了它的命有什么区别？”');
    expect(upgraded).toContain('旁白：空气安静了一分钟。');
    // 升级后再解析仍是同一份格列表（幂等）
    expect(parsePanelBlock(upgraded)).toEqual(cells);
  });

  it('分镜：旧数据（无 cells）按页级协议序列化，页级对白/旁白各占一行', () => {
    const legacy = {
      id: 'p1', order: 1, content: '两人对峙', shot: '中景',
      dialogue: '角色A：放它走吧', narration: '夜深了', assetBindings: [],
    };
    const text = serializePanelBlock(legacy as any);
    expect(text).toBe([
      '画面：两人对峙',
      '对白：角色A：“放它走吧”',
      '旁白：夜深了',
    ].join('\n'));
    // 页级文本没有格结构，不能再被折成一格
    expect(parsePanelBlock(text)).toEqual([]);
    const parsed = parsePageLevelBlock(text, [], '', {});
    expect(parsed?.content).toBe('两人对峙');
    expect(parsed?.speech?.map((item) => item.kind)).toEqual(['对白', '旁白']);
  });

  it('分镜：完全空白页不给格块（不产生空的格标题）', () => {
    expect(serializePanelBlock({ id: 'p1', order: 1, content: '', assetBindings: [] } as any)).toBe('');
  });

  it('分镜：格数标签取页头声明，缺省按实际格数推导', () => {
    expect(cellCountLabel(1)).toBe('单格');
    expect(cellCountLabel(2)).toBe('双格');
    expect(cellCountLabel(5)).toBe('5 格');
    const [declared] = parseStoryboardResponse('## 分镜 1 · 三格\n【第1格】\n「画面」：只有一格。', [], 'c1', {});
    expect(resolvePanelCellLabel(declared)).toBe('三格');
    // 旧数据无 cellLabel：按实际格数推导
    expect(resolvePanelCellLabel({ id: 'p2', order: 2, content: 'x', cells: [{ content: 'a' }, { content: 'b' }], assetBindings: [] } as any)).toBe('双格');
    // 页级协议不产 cells：没有格数建议时不给标签（不能误导成「单格」）
    expect(resolvePanelCellLabel({ id: 'p3', order: 3, content: 'x', assetBindings: [] } as any)).toBe('');
    // 页级协议按「格数建议」展示
    expect(resolvePanelCellLabel({ id: 'p4', order: 4, content: 'x', cellCountHint: 3, assetBindings: [] } as any)).toBe('三格');
  });

  it('分镜：页块文本为空 / 无格标记时按页级处理，不造假的格', () => {
    expect(parsePanelBlock('')).toEqual([]);
    // 没有格结构 = 页级文本，不该被折成一格
    expect(parsePanelBlock('随便一段没有格标记的文字')).toEqual([]);
    // 没有格结构 = 页级文本，不该被折成一格；整段文字按「画面」兜住，不丢内容
    expect(parsePageLevelBlock('随便一段没有格标记的文字', [], '', {})?.content).toBe('随便一段没有格标记的文字');
    expect(parsePageLevelBlock('画面：两人对峙', [], '', {})?.content).toBe('两人对峙');
  });

  it('资产：解析 JSON 协议为候选（人物 / 场景 / 道具三类数组）', () => {
    const content = JSON.stringify({
      人物: [{
        名称: '角色C', 别名: ['别称'], 重要性: '主要', 原文依据: ['主角登场'],
        性别年龄: '女·30±3', 身高体型: '178cm·瘦高', 脸型: '长方脸', 眉眼: '剑眉·细长眼',
        鼻唇: '直鼻·薄唇', 皮肤头发: '黑短发', 标志: '左眉尾断疤', 面部张力: '克制',
        视觉状态: [{ 状态名: '阶段一', 状态标签: ['便装'], 服装: { 廓形: 'H直筒', 腰线: '高' }, 剧情锚点: '全章默认' }],
      }],
      场景: [{ 名称: '示例地点', 重要性: '次要', 原文依据: ['主角的家'], 时代地域: '现代', 空间类型: '住宅', 尺度: '两室一厅', 结构原点: '客厅', 材质: '木地板', 固定物件: '沙发（南侧）', 光线: '暖光', 痕迹: '无', 视觉状态: [{ 状态名: '全章默认', 视觉描述: '同资产字段', 剧情锚点: '全章默认' }] }],
      道具: [],
    });
    const candidates = parseAssetExtractionResponse(content, []);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].name).toBe('角色C');
    expect(candidates[0].type).toBe('character');
    expect(candidates[0].importance).toBe('major');
    expect(candidates[0].attributes['性别年龄']).toBe('女·30±3');
    expect(candidates[0].states?.[0]?.name).toBe('阶段一');
    // 服装对象被拍平成「键=值｜…」视觉描述（与既有数据形态一致）
    expect(candidates[0].states?.[0]?.description).toContain('廓形=H直筒');
    // 出处已下线：状态上不再有 evidence 字段（旧数据里的 出处 键被忽略）
    expect(candidates[0].states?.[0]).not.toHaveProperty('evidence');
    expect(candidates[1].type).toBe('scene');
    // content 由结构化字段重新生成 Markdown（审核页编辑器照旧消费）
    expect(candidates[0].content).toContain('### 视觉状态：阶段一');
  });

  it('资产：Markdown 里的旧「出处」行被丢弃，不混进自定义字段', () => {
    const parsed = parseCandidateContent([
      '- 重要性：主要',
      '- 原文依据：她把外套甩在椅背上',
      '### 视觉状态：便装',
      '- 视觉描述：米色风衣',
      '- 剧情锚点：全章默认',
      '- 出处：分镜 3-5｜她把外套甩在椅背上',
    ].join('\n'));
    expect(parsed.states[0].anchor).toBe('全章默认');
    expect(parsed.states[0]).not.toHaveProperty('evidence');
    expect(parsed.attributes['出处']).toBeUndefined();
    // 资产级「原文依据」保留（它是资产为什么存在的依据，不是分镜出处）
    expect(parsed.evidence).toEqual(['她把外套甩在椅背上']);
  });

  it('资产：非 JSON 返回直接报错（不再做 Markdown 协议回退）', () => {
    const content = ['# 人物', '## 角色C', '- 重要性：主要'].join('\n');
    expect(() => parseAssetExtractionResponse(content, [])).toThrow(/JSON/);
  });

  it('分镜：外部 AI 给页头 / 格标题 / 字段名加粗时仍可解析', () => {
    const content = [
      '## **分镜 1 · 双格**',
      '### **第1格**',
      '- **景别**：近景',
      '- **画面**：角色A推门而入。',
      '- **台词**：角色A：“站住。”',
    ].join('\n');
    const panels = parseStoryboardResponse(content, [], 'c1', {});
    expect(panels).toHaveLength(1);
    expect(panels[0].cells?.[0]).toMatchObject({ shot: '近景', content: '角色A推门而入。', speaker: '角色A', dialogue: '站住。' });
  });

  it('资产：JSON 里混入解释文字 / 代码块围栏时仍可解析', () => {
    const payload = JSON.stringify({
      人物: [{ 名称: '角色C', 别名: ['别称'], 重要性: '主要', 性别年龄: '女', 身高体型: '178cm', 脸型: '长方脸', 眉眼: '剑眉', 鼻唇: '直鼻', 皮肤头发: '黑发', 标志: '断疤', 面部张力: '克制', 视觉状态: [{ 状态名: '阶段一', 视觉描述: '外观描述', 剧情锚点: '全章默认', 出处: [] }] }],
      场景: [{ 名称: '示例地点', 重要性: '次要', 时代地域: '现代', 空间类型: '住宅', 尺度: '两室', 结构原点: '客厅', 材质: '木地板', 固定物件: '沙发', 光线: '暖光', 痕迹: '无', 视觉状态: [{ 状态名: '全章默认', 视觉描述: '同资产字段', 剧情锚点: '全章默认', 出处: [] }] }],
      道具: [],
    });
    const content = `好的，以下是提取结果：\n\`\`\`json\n${payload}\n\`\`\`\n如需调整请告诉我。`;
    const candidates = parseAssetExtractionResponse(content, []);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({ name: '角色C', type: 'character' });
    expect(candidates[0].aliases).toEqual(['别称']);
    expect(candidates[0].states?.[0]?.name).toBe('阶段一');
    expect(candidates[1]).toMatchObject({ name: '示例地点', type: 'scene' });
  });

  it('资产：提取输入只有剧本，正文带「一行 = 一个分镜」说明头且只出现一次', () => {
    const script = '## 场景 S01\n- 剧情 1：角色C推门而入。';
    const prompt = buildAssetExtractionPrompt('', script);
    expect(prompt).toContain('本章剧本共 2 行');
    // 剧本正文只出现一次（不会被「底稿 + 剧本段」渲染两遍）
    expect(prompt.split('角色C推门而入').length - 1).toBe(1);
    // 2026-11-26 起提取不再吃章节原文 / 原文分析
    expect(prompt).not.toContain('【章节原文】');
    expect(prompt).not.toContain('【原文分析】');
    // 2026-12-08 起不再印行号前缀（出处对位下线）
    expect(prompt).not.toContain('2｜- 剧情 1');
  });

  it('资产：无有效 JSON 结构时抛错（导入弹窗据此红字提示格式不符）', () => {
    expect(() => parseAssetExtractionResponse('完全没有资产结构的文本', [])).toThrow();
  });

  it('资产出现次数：确定性统计候选在分镜文本中的出现数', () => {
    const candidates = parseAssetExtractionResponse(JSON.stringify({
      人物: [{ 名称: '角色C', 重要性: '主要', 性别年龄: '女', 身高体型: '178cm', 脸型: '长方脸', 眉眼: '剑眉', 鼻唇: '直鼻', 皮肤头发: '黑发', 标志: '断疤', 面部张力: '克制', 视觉状态: [{ 状态名: '阶段一', 视觉描述: '外观描述', 剧情锚点: '全章默认', 出处: [] }] }],
      场景: [],
      道具: [],
    }), []);
    const counts = countCandidatesAppearances(candidates, [
      { id: 'p1', order: 1, content: '角色C推门而入', assetBindings: [] },
      { id: 'p2', order: 2, content: '角色C离开', assetBindings: [] },
      { id: 'p3', order: 3, content: '空镜', assetBindings: [] },
    ] as any);
    expect(counts[candidates[0].id]).toBe(2);
  });
});
