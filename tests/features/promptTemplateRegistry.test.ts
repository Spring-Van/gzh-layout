import { describe, expect, it } from 'vitest';
import {
  LONG_STORY_TEMPLATE_TYPES,
  OUTPUT_FORMAT_SPECS,
  PANEL_BACKGROUND_RULES,
  PANEL_FLOAT_RULES,
  PANEL_LAYOUT_RULES,
  PANEL_POV_RULES,
  PANEL_STRUCTURE_NAMES,
  PANEL_STRUCTURE_SEMANTICS,
  RECOMMENDED_TEMPLATES,
  findUnknownVariables,
  getTemplateVariables,
  migrateTemplateContent,
  normalizeTemplateVariables,
  outputFormatSpec,
  renderPromptTemplate,
} from '../../src/modules/comic/services/promptTemplateRegistry';

describe('promptTemplateRegistry · 变量归一化与检测', () => {
  it('旧英文占位符归一化为中文占位符', () => {
    expect(normalizeTemplateVariables('【章节原文】\n{{chapter_content}}', 'analysis')).toBe('【章节原文】\n{{章节原文}}');
    expect(normalizeTemplateVariables('{{script_content}}+{{analysis}}', 'storyboard')).toBe('{{漫画剧本}}+{{原文分析}}');
    // asset-prompt 不再注册「风格上下文」：画风由生图时的共用属性拼接，不进绘画提示词，
    // 因此旧占位符 {{style}} 保持原样（渲染时按未注册占位符清理）
    expect(normalizeTemplateVariables('{{assets}}/{{style}}/{{target_model}}', 'asset-prompt')).toBe('{{状态清单}}/{{style}}/{{目标生图模型}}');
  });

  it('归一化按类型生效：chapter_content 在分镜模板中不识别', () => {
    // storyboard 的「章节原文」刻意不注册 legacy 别名：旧模板误用的 {{chapter_content}} 保持原样，
    // 会被 findUnknownVariables 检出并在渲染时清理，避免存量模板被灌进整章原文
    expect(normalizeTemplateVariables('{{chapter_content}}', 'storyboard')).toBe('{{chapter_content}}');
    expect(findUnknownVariables('{{chapter_content}}', 'storyboard')).toEqual(['chapter_content']);
  });

  it('findUnknownVariables 检出未注册占位符（含中文误插）', () => {
    expect(findUnknownVariables('{{章节原文}} {{画风}}', 'analysis')).toEqual(['画风']);
    expect(findUnknownVariables('{{章节原文}}', 'analysis')).toEqual([]);
  });

  it('migrateTemplateContent：需要迁移返回新内容，否则返回 null', () => {
    expect(migrateTemplateContent('{{chapter_content}}', 'script')).toBe('{{章节原文}}');
    expect(migrateTemplateContent('{{章节原文}}', 'script')).toBeNull();
  });
});

describe('promptTemplateRegistry · 渲染引擎', () => {
  it('变量在模板中：原地替换', () => {
    const prompt = renderPromptTemplate({
      type: 'analysis',
      content: '请分析：\n{{章节原文}}',
      values: { 章节原文: '第一章……' },
    });
    expect(prompt).toContain('请分析：\n第一章……');
    expect(prompt).not.toContain('{{');
    // 渲染不再追加任何协议段（返回格式约定写在模板内容里）
    expect(prompt).toBe('请分析：\n第一章……');
  });

  it('变量在模板中但值为空：替换为 emptyText', () => {
    const prompt = renderPromptTemplate({
      type: 'script',
      content: '【原文分析】\n{{原文分析}}',
      values: { 章节原文: 'x', 原文分析: '' },
    });
    expect(prompt).toContain('（本章尚未生成原文分析）');
  });

  it('变量不在模板中：一律不出现（无自动追加兜底）', () => {
    const prompt = renderPromptTemplate({
      type: 'analysis',
      content: '只做人物梳理。',
      values: { 章节原文: '第一章……' },
    });
    expect(prompt.startsWith('只做人物梳理。')).toBe(true);
    expect(prompt).not.toContain('第一章……');
    expect(prompt).not.toContain('【章节原文】');
  });

  it('未插入的变量即使有值也不出现（关键输入与辅助上下文一视同仁）', () => {
    const prompt = renderPromptTemplate({
      type: 'panel-prompt',
      content: '描述画面：{{当前分镜}}',
      values: { 当前分镜: '分镜序号：1', 风格上下文: '整体画风：日漫', 本章分镜概要: '分镜1：开场' },
    });
    expect(prompt).toContain('分镜序号：1');
    expect(prompt).not.toContain('整体画风：日漫');
    expect(prompt).not.toContain('分镜1：开场');
  });

  it('资产绘画提示词不再接收风格上下文：画风由生图共用属性拼接，模板中的该占位符被清理', () => {
    const prompt = renderPromptTemplate({
      type: 'asset-prompt',
      content: '【风格上下文】\n{{风格上下文}}\n请生成提示词。',
      values: { 状态清单: '- 状态1', 风格上下文: '整体画风：国风' },
    });
    expect(prompt).not.toContain('整体画风：国风');
    expect(prompt).not.toContain('{{风格上下文}}');
    expect(prompt).toContain('请生成提示词。');
  });

  it('未注册占位符构建时被清理', () => {
    const prompt = renderPromptTemplate({
      type: 'analysis',
      content: '分析 {{章节原文}}，风格参考 {{画风}}',
      values: { 章节原文: 'x' },
    });
    expect(prompt).not.toContain('{{画风}}');
    expect(prompt).not.toContain('{{');
  });

  it('允许占位符两侧带空白：{{ 章节原文 }}', () => {
    const prompt = renderPromptTemplate({
      type: 'analysis',
      content: '{{ 章节原文 }}',
      values: { 章节原文: 'x' },
    });
    expect(prompt).toContain('x');
  });
});

describe('promptTemplateRegistry · 推荐模板', () => {
  it('全部长篇类型的推荐模板都显式插入了该类型的全部变量（不再依赖兜底）', () => {
    for (const type of LONG_STORY_TEMPLATE_TYPES) {
      const template = RECOMMENDED_TEMPLATES[type];
      expect(template, `缺少推荐模板：${type}`).toBeTruthy();
      for (const spec of getTemplateVariables(type)) {
        expect(template!.content, `${type} 推荐模板缺少 {{${spec.name}}}`).toContain(`{{${spec.name}}}`);
      }
    }
  });
});

describe('promptTemplateRegistry · 返回格式（写在模板内容里）', () => {
  it('渲染不再追加任何协议段：模板内容就是最终提示词', () => {
    const prompt = renderPromptTemplate({
      type: 'panel-prompt',
      content: '内容',
      values: {},
    });
    expect(prompt).toBe('内容');
    expect(prompt).not.toContain('【返回格式】');
    expect(prompt).not.toContain('【内容要求】');
  });

  it('需要解析的环节：推荐模板内容自带【返回格式】段', () => {
    for (const type of ['storyboard', 'extract', 'asset-prompt'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, `${type} 推荐模板缺少格式约定`).toContain('【返回格式】');
      expect(content).toContain(outputFormatSpec(type));
    }
  });

  it('需要 Markdown 的长篇类型明确声明 Markdown；分镜只声明页级标题使用 Markdown', () => {
    for (const type of ['analysis', 'script', 'extract', 'asset-prompt', 'panel-prompt', 'panel-prompt-chapter'] as const) {
      expect(outputFormatSpec(type).length).toBeGreaterThan(0);
      expect(outputFormatSpec(type), `${type} 应明确要求 Markdown 返回`).toContain('Markdown');
    }
    expect(outputFormatSpec('storyboard')).toContain('仅页头使用 Markdown');
    expect(outputFormatSpec('style')).toBe('');
    expect(OUTPUT_FORMAT_SPECS.story).toBeUndefined();
  });

  it('asset-prompt 返回格式只有一份：批量与逐条同格式（逐条只解析一条）', () => {
    const format = outputFormatSpec('asset-prompt');
    expect(format).toContain('Markdown');
    expect(format).toContain('## 资产名｜状态名');
  });

  it('画面描述协议不要求模型输出参考图、图号或共用属性', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const format = outputFormatSpec(type);
      expect(format).toContain('纯画面内容');
      expect(format).toContain('不要输出资产参考图清单、图号、共用属性');
      expect(RECOMMENDED_TEMPLATES[type]!.content).not.toContain('{{参考图清单}}');
      expect(RECOMMENDED_TEMPLATES[type]!.content).not.toContain('{{全章参考图清单}}');
    }
  });

  it('画面描述模板内嵌漫画规则库与气泡规范（写模板正文，用户可改）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 规则库：结构 / 占比 / 景深 / 视角一致性 / 光线 / 连续性
      expect(content).toContain('【漫画画面规则】');
      expect(content).toContain('人物占比');
      expect(content).toContain('浅景深');
      expect(content).toContain('视角一致性');
      // 气泡规范：含画外音的气尾指向（不得指向画面内人物）
      expect(content).toContain('【文字元素与气泡】');
      expect(content).toContain('气尾');
      expect(content).toContain('不得指向画面内的任何人物');
      expect(content).toContain('旁白');
      // 资产名指代：绑定扫描靠它，外观交给参考图
      expect(content).toContain('不要描写人物外貌、服装、发型、配饰与颜色');
      // 表现元素：拟声词艺术字 / 速度线 / 情绪符号 / 气氛网点 / 留白 / 情绪背景
      // 节标题与输出行标签必须是同一个 token（旧节标题叫「漫画表现元素」、输出行叫「表现元素：」→ 已统一）
      expect(content).toContain('【表现元素】');
      expect(content).not.toContain('漫画表现元素');
      expect(content).toContain('拟声词');
      expect(content).toContain('速度线');
      expect(content).toContain('情绪符号');
      expect(content).toContain('留白');
      // 拟声词属于画面艺术字，不进气泡
      expect(content).toContain('拟声词不进气泡');
      // 页面结构（漫画排版）与要素齐全要求
      expect(content).toContain('页面结构');
      expect(content).toContain('一个都不能缺');
      // 输出协议：气泡层是画面的一部分（不再禁止写台词）
      const format = outputFormatSpec(type);
      expect(format).toContain('气泡');
      expect(format).toContain('版面：');
      expect(format).toContain('表现元素');
      expect(format).toContain('文字元素：');
      expect(format).toContain('一个都不能缺');
      expect(format).not.toContain('不要写对白或旁白');
      expect(content).not.toContain('不写对白与旁白');
    }
  });

  it('剧本模板：旁白独立成行（不再折进剧情），声音字段含可画的拟声词', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    expect(content).toContain('旁白独立成行');
    expect(content).toContain('旁白逐字保留');
    expect(content).toContain('拟声词');
    // 旧口径「旁白叙述直接写进「剧情」」已翻转
    expect(content).not.toContain('旁白叙述直接写进「剧情」');
    const format = outputFormatSpec('script');
    expect(format).toContain('旁白');
    expect(format).toContain('原文叙述逐字');
    expect(format).not.toContain('旁白叙述直接写进「剧情」，不进「对白」');
  });

  // 2026-11-09：用户反馈分析报告列了太多实体（含"苏梨私人物品：沙发/散放衬衣/发夹…"），
  // 提取环节照着清单填空而不再读原文。分析层收窄成纯剧情三节。
  it('原文分析模板：只输出剧情三节，不列人物、场景、道具清单', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    expect(content).toContain('本环节只看剧情，不看画面');
    expect(content).toContain('不列人物／场景／道具清单');
    expect(content).toContain('章节概述：3~5 句话');
    expect(content).toContain('事件与时间线：按发生顺序逐条列出本章事件');
    expect(content).toContain('剧情重点：按戏剧功能归纳本章');
    // 旧的实体与视觉小节必须全部下线，否则提取环节又会照着清单填空
    for (const stale of [
      '- 人物：', '- 场景：', '- 道具：', '- 关键对白：', '- 可入画的视觉信息：',
      '- 画面硬约束：', '- 原文未交代：', '- 原著必须保留：', '复用预期', '固定视觉形象',
    ]) {
      expect(content, `旧的实体/视觉小节残留：${stale}`).not.toContain(stale);
    }
    // 格式段必须同步成三节，并显式禁止实体清单
    const format = outputFormatSpec('analysis');
    expect(format).toContain('## 章节概述');
    expect(format).toContain('## 事件与时间线');
    expect(format).toContain('## 剧情重点');
    expect(format).toContain('不要输出 ## 人物');
    expect(format).toContain('实体识别归资产提取');
  });

  it('原文分析模板：剧情重点五类齐全，且落到具体位置', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    for (const point of ['冲突', '高潮', '反转', '悬念', '伏笔']) {
      expect(content, `剧情重点缺项：${point}`).toContain(point);
    }
    expect(content).toContain('必须落到具体动作或台词上');
    expect(content).toContain('每条标出位置（第几段或哪句台词）');
    // 上限是为了防止它退化成第二份剧情摘要
    expect(content).toContain('只列真正不可丢的，控制在 8~12 条');
    // 供剧本决定开场怎么切的两点事实保留
    expect(content).toContain('该处在原文中的先后位置');
    expect(content).toContain('是否已换装、是否已跨时期');
  });

  it('原文分析模板：只看本章、不补写、存疑单标', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    expect(content).toContain('你只拿得到**本章原文**');
    expect(content).toContain('没有前序章节、没有后文');
    expect(content).toContain('只靠「这类故事通常会有」推出来的内容，一律不得当作事实');
    expect(content).toContain('不写漫画剧本、不写分镜');
    expect(content).toContain('单标「存疑」');
    expect(content).toContain('出处标注只要求在「伏笔」与标了「存疑」的条目上');
    expect(content).toContain('全篇总长控制在原文篇幅的三成以内');
    expect(outputFormatSpec('analysis')).not.toContain('## 世界观与画面硬规则');
  });

  it('原文分析模板：正文小节与格式段清单一致（仅三节）', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    const format = outputFormatSpec('analysis');
    const sections = ['章节概述', '事件与时间线', '剧情重点'];
    // 正文里每个小节都得有定义（「- 小节名：」开头）
    for (const section of sections) {
      expect(content, `正文缺少小节定义：${section}`).toContain(`- ${section}：`);
    }
    // 格式段顺序 == 上面的顺序
    const listed = sections.map((section) => `## ${section}`);
    const order = listed.map((item) => format.indexOf(item));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('剧本模板：伏笔动作不得删减、高潮不得压缩，剧情目的含伏笔与高潮取值', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    expect(content).toContain('伏笔动作不得当作过渡删减');
    expect(content).toContain('高潮不得压缩成结果');
    expect(content).toContain('伏笔埋设／伏笔回收／高潮');
    expect(content).toContain('供下游分镜判断该场景不可压缩');
    const format = outputFormatSpec('script');
    expect(format).toContain('伏笔埋设/伏笔回收/高潮');
  });

  // 2026-10-07：爆款开头 + 章末留人（用户实报要求：把小说爆点前置吸引人、结尾留足悬念）
  it('剧本模板：开场与收尾——爆点前置三禁、章末六类钩子、禁止收干净', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    const format = outputFormatSpec('script');

    // 结构节与「先定两端」的流程步骤必须存在，否则模型仍从日常铺垫写起
    expect(content).toContain('【开场与收尾】');
    expect(content).toContain('先定两端，再写中间');
    expect(content).toContain('连载内容的留人节奏');

    // 开场：禁铺垫 + 允许前置
    expect(content).toContain('开场——本章第一场的第一件事就要有冲击力');
    expect(content).toContain('**禁止**用环境交代、天气、日常起居、人物出场介绍、身世与世界观说明开场');

    // 前置的三条硬约束（缺任何一条都会出事：编造 / 剧透 / 资产状态错乱）
    expect(content).toContain('不得新增原文没有的事件');
    expect(content).toContain('只给入口，不给答案');
    expect(content).toContain('不得跨越服装或时期的状态切换点');
    expect(content).toContain('下游分镜无法判断该格该声明哪个资产状态');

    // 章末：禁止收干净 + 六类钩子齐备 + 只调落点不调内容
    expect(content).toContain('禁止把情绪收干净');
    expect(content).toContain('不得只写「收束」');
    for (const hook of ['危机降临', '真相前一秒', '反转暗示', '新威胁入场', '倒计时']) {
      expect(content, `章末钩子缺少类型：${hook}`).toContain(hook);
    }
    expect(content).toContain('钩子**只调落点，不调内容**');
    expect(content).toContain('平静之下最不对劲的那一处');
    expect(content).toContain('必须是能画出来的具体动作、表情或画面');
    expect(content).toContain('不写「气氛变得紧张」');

    // 中段：每 3~5 场一个爆点
    expect(content).toContain('每 3~5 场安排一次明确的信息爆点');

    // 字段契约：钩子进场景信息模块，且只在首尾两场出现（防退化成每场都挂一句的固定尾段）
    expect(format).toContain('### 1 场景信息');
    expect(format).toContain('### 5 旁白设计');
    expect(format).toContain('### 7 内心独白');
    expect(format).toContain('- 场景：地点｜时间');
    expect(format).toContain('钩子：**只有第 1 场与最后一场写，其余场景整行省略**');
    expect(format).toContain('开场·前置');
    expect(format).toContain('取自第 N 场');
    expect(format).toContain('不揭示结果');
    expect(format).toContain('开场·切入');
    expect(format).toContain('危机降临/真相前一秒/反转暗示/新威胁入场/倒计时');
    // 正文与格式段同源：两处都要有「只在首尾场」的约束
    expect(content).toContain('只有第 1 场与最后一场写');
  });

  // 2026-11-07：剧本重设计——两份输入有优先级、五类文字各归其位、九模块
  it('剧本模板：输入优先级（原文最高，冲突以原文为准）', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    expect(content).toContain('【输入与优先级】');
    expect(content).toContain('章节原文优先级最高');
    expect(content).toContain('分析报告与原文冲突时，一律以原文为准');
    expect(content).toContain('改编备注」里写明按原文改回了什么');
    // 分析报告只作剧情辅助：不再给实体清单，人物场景道具要自己从原文读
    expect(content).toContain('不含人物、场景、道具清单');
    expect(content).toContain('人物、场景、道具一律以原文为准');
    // 未生成分析时不得凭空编造
    expect(content).toContain('不要凭空编造分析结论');
    // 两份输入都必须在模板里落成变量
    expect(content).toContain('{{章节原文}}');
    expect(content).toContain('{{原文分析}}');
  });

  it('剧本模板：原文文字五种去向，旁白／对白／内心独白三栏分离', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    const format = outputFormatSpec('script');

    expect(content).toContain('【原文的文字有五种，去向各不相同】');
    for (const kind of ['叙述性旁白', '人物对白', '内心独白', '心理描写', '声音描述']) {
      expect(content, `正文缺少文字类型：${kind}`).toContain(kind);
    }
    // 两条最容易混的分辨线
    expect(content).toContain('心理描写 ≠ 内心独白');
    expect(content).toContain('叙述性旁白 ≠ 人物说话');
    expect(content).toContain('旁白 / 对白 / 内心独白三栏分开写');
    // 三栏在格式段各有独立字段，不许合并成一个「文字」字段
    expect(format).toContain('### 5 旁白设计');
    expect(format).toContain('### 6 人物对白');
    expect(format).toContain('### 7 内心独白');
    expect(format).toContain('- 内心独白：角色名：“心里的话”');
  });

  it('剧本模板：原文信息完整性八条规则，且旁白对白只允许截取不允许改写', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    expect(content).toContain('【原文信息完整性规则】');
    expect(content).toContain('必须完整读原文');
    expect(content).toContain('逐条判断它要不要以旁白框呈现');
    expect(content).toContain('不允许把所有叙述一律转成画面');
    expect(content).toContain('不得因为视觉化改编而消失');
    expect(content).toContain('只允许截取原话的连续片段（段内逐字不动）');
    expect(content).toContain('不得删词、改写、概括、合并两句、换掉说法');
    expect(content).toContain('画面说不清的信息');
    expect(content).toContain('优先保留为旁白或内心独白');
    expect(content).toContain('不得擅自编造原著没有的剧情事实');
  });

  it('剧本模板：九个模块顺序固定，剧情衔接与改编备注各自落位', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    const format = outputFormatSpec('script');

    const modules = ['场景信息', '剧情演出', '人物行为', '人物情绪', '旁白设计', '人物对白', '内心独白', '音效设计', '改编备注'];
    for (const [index, name] of modules.entries()) {
      const title = `### ${index + 1} ${name}`;
      expect(content, `正文缺少模块：${title}`).toContain(`${index + 1}. **${name}**`);
      expect(format, `格式段缺少模块：${title}`).toContain(title);
    }
    // 恒写模块 vs 可省略模块
    expect(format).toContain('1 / 2 / 5 / 6 恒写');
    expect(format).toContain('- 旁白：无');
    expect(format).toContain('- 对白：无');
    // 场景之间要有衔接行，供分镜补跨场旁白
    expect(format).toContain('- 衔接：');
    expect(content).toContain('让分镜知道跨场处该补哪一句旁白');
    // 本环节不写镜头语言，格式段与正文都要有这条边界
    expect(format).toContain('不写景别、机位、镜头角度、构图');
    expect(content).toContain('不定每一格的景别、机位、镜头角度与构图');
  });

  it('剧本模板：末尾不再输出文字呈现清单，自检只在脑内完成', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    const format = outputFormatSpec('script');

    // 清单表已下线：正文与格式段都不得再出现表格输出要求
    expect(content).not.toContain('文字呈现清单');
    expect(content).not.toContain('| 编号 | 场景 |');
    expect(format).not.toContain('文字呈现清单');
    // 但「按原文逐条核对」的自检职责不能一起丢，只是改为脑内
    expect(content).toContain('【全章自检】');
    expect(content).toContain('不要写进输出');
    expect(format).toContain('不要追加总结、自检清单、表格或任何尾句');
    // 改编备注仍是处理方式的唯一落点（原先由清单表承担的追溯职责）
    expect(content).toContain('必须在「改编备注」里记录处理方式');
    // 分镜不再需要「不要从清单表取词」这条防御
    const storyboard = RECOMMENDED_TEMPLATES.storyboard!.content;
    expect(storyboard).not.toContain('文字呈现清单');
    expect(storyboard).toContain('「- 内心独白：」行对应本环节的「心声」');
  });

  it('分镜模板：旁白有来源/用量/字数/分配规则，台词四选一与画外判据写清', () => {
    const content = RECOMMENDED_TEMPLATES.storyboard!.content;
    expect(content).toContain('【旁白怎么写】');
    expect(content).toContain('逐字继承剧本的「旁白」行');
    expect(content).toContain('旁白不带说话人、不加引号');
    expect(content).toContain('每条 ≤ 30 字');
    expect(content).toContain('短旁白页');
    // 画外判据从「人在不在画面里」讲清：虚影/幻觉只要形体在画面内就归对白
    expect(content).toContain('画外的判据只有一条：声源在不在这一页的画面里');
    expect(content).toContain('只要他的形体出现在画面里，就写对白');
  });

  it('分镜格式说明：只有页头使用 Markdown，页内只写字段行', () => {
    const spec = outputFormatSpec('storyboard');
    expect(spec).toContain('## 分镜 N');
    expect(spec).toContain('字段名：内容');
    expect(spec).not.toContain('### 第X格');
    expect(spec).not.toContain('- 字段名：内容');
  });

  it('分镜格式说明：只列页级字段，台词类四选一且带说话人', () => {
    const spec = outputFormatSpec('storyboard');
    for (const field of ['画面', '旁白', '对白', '画外', '心声', '出场资产']) {
      expect(spec, `分镜格式段缺少页级字段：${field}`).toContain(field);
    }
    // 「格数建议」已从默认协议移除：分格完全交给画面描述环节
    expect(spec).not.toContain('格数建议');
    expect(RECOMMENDED_TEMPLATES.storyboard!.content).not.toContain('格数建议');
    expect(spec).toContain('说话人：“台词”');
    expect(spec).toContain('旁白不带说话人');
    // 【】不再用于台词包装（旧 v3 协议已废弃）
    expect(spec).not.toContain('说话人：【台词】');
  });

  // 2026-05 用户定调：分镜只到「页」，切格下移给画面描述层
  it('分镜模板：页级协议不再声明结构与格数，结构词表移交画面描述层', () => {
    const content = RECOMMENDED_TEMPLATES.storyboard!.content;
    const spec = outputFormatSpec('storyboard');
    // 结构名与分格排布整体下移：分镜不再选结构名、不再写格
    for (const label of ['单格满版', '悬浮散格', '多格连打', '上下错位双格']) {
      expect(content, `分镜正文不该再出现结构名：${label}`).not.toContain(label);
      expect(spec, `分镜格式段不该再出现结构名：${label}`).not.toContain(label);
    }
    expect(content).not.toContain('第1格');
    expect(spec).not.toContain('景别 取 远景');
    // 页级字数上限（正文与格式段两处同改）
    expect(content).toContain('一页「台词 + 旁白」合计 ≤ 60 字');
    expect(spec).toContain('每页「台词 + 旁白」合计不超过 60 字');
    // 页标题语义：不是格数、不是结构名
    expect(content).toContain('不是格数、不是结构名');
    expect(spec).toContain('不是格数、不是结构名');
    // 没有格，就没有「本页第一格重复定位」这条
    expect(content).not.toContain('本页第一格必须重复定位信息');
  });

  // 上游 novel-to-manga 对照补齐（2026-10-05）：动态版式 + 文字铁律 + 反 AI 味 + 页尾钩子
  it('画面描述模板：动态版式、文字铁律、反 AI 味与页尾钩子（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 动态版式硬性：禁整齐 2×2 / 大小差 / 错位格底 / 出血 / splash 稀缺
      expect(content).toContain('禁止等宽等高的整齐方格阵列');
      expect(content).toContain('4%~8%');
      expect(content).toContain('出血到页缘');
      expect(content).toContain('单格满版是稀缺资源');
      // 页尾钩子（条漫「继续往下滑」）——归画面描述层，靠构图而非改台词
      expect(content).toContain('页尾钩子');
      expect(content).toContain('不要把情绪收干净');
      expect(content).toContain('不改动也不删减给定的台词与旁白文字');
      // 2026-10-07：章末页强化（本章最后一镜是追更/付费卡点，比普通页高一档）
      expect(content).toContain('章末页强化');
      expect(content).toContain('章末页要再高一档');
      expect(content).toContain('清单里的最后一镜就是章末页');
      expect(content).toContain('不要每页都上最强悬念');
      expect(content).toContain('绝不允许在本页把情绪或事件收干净');
      // 跨镜延续时首格重复定位
      expect(content).toContain('本镜第一格必须重复定位信息');
      // 文字铁律：单泡字数 / 手写感笔迹 / 可读优先
      expect(content).toContain('单个气泡内文字尽量 ≤ 12 字');
      expect(content).toContain('手写感笔迹');
      expect(content).toContain('不要印刷体');
      expect(content).toContain('文字的清晰可读优先级最高');
      // 反 AI 味：非居中构图 + 不完美细节 + 不重复描述媒介质感（那是共用属性块的职责）
      expect(content).toContain('【反 AI 味】');
      expect(content).toContain('非居中构图');
      expect(content).toContain('至少给 2 处不完美');
      expect(content).toContain('重复描述会互相打架');
    }
    // 格式段硬约束（两份同源）：章末页 + 「不要把这句判断写进输出」（防变成新的固定尾段）
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const spec = outputFormatSpec(type);
      expect(spec).toContain('章末页（本章最后一个分镜）的最后 1~2 格必须写成最强悬念');
      expect(spec).toContain('禁止收束式画面（情绪落地、事情讲完、平静空镜）');
      expect(spec).toContain('不要把这句判断写进输出');
    }
    // 分镜模板仍然不碰钩子：待在这里会触碰「备注被绑定扫描」的已知坑
    const storyboard = RECOMMENDED_TEMPLATES.storyboard!.content;
    expect(storyboard).not.toContain('章末页强化');
    expect(storyboard).not.toContain('页尾钩子');
  });

  it('资产提取格式说明：字段行结构与解析器对齐', () => {
    const spec = outputFormatSpec('extract');
    expect(spec).toContain('# 人物、# 场景、# 道具');
    expect(spec).toContain('## 资产名称');
    expect(spec).toContain('### 视觉状态：状态名');
    expect(spec).toContain('状态标签 / 视觉描述 / 剧情锚点');
    expect(spec).not.toContain('{{章节原文}}');
    expect(spec).not.toContain('{{原文分析}}');
    const recommended = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    // 输入四段各一次
    expect(recommended.match(/\{\{章节原文\}\}/g)?.length).toBe(1);
    expect(recommended.match(/\{\{原文分析\}\}/g)?.length).toBe(1);
    expect(recommended.match(/\{\{漫画剧本\}\}/g)?.length).toBe(1);
    expect(recommended.match(/\{\{已有资产\}\}/g)?.length).toBe(1);
    // 人物资产级 8 个字段行——正文与格式段两处同源
    for (const field of ['性别年龄', '身高体型', '脸型', '眉眼', '鼻唇', '皮肤头发', '标志', '面部张力']) {
      expect(recommended, `人物字段缺失：${field}`).toContain(field);
      expect(spec, `格式段缺人物字段：${field}`).toContain(field);
    }
    // 状态级服装 14 键，写成单行「键=值｜键=值」
    for (const key of ['廓形', '腰线', '长短', '外套', '上装', '下装', '鞋袜', '结构', '配色', '材质', '纹样', '磨损', '妆造', '局部']) {
      expect(spec, `服装键缺失：${key}`).toContain(key);
    }
    expect(spec).toContain('「键=值」串');
    expect(spec).toContain('14 个键');
    // 场景 8 行 / 道具 6 行
    for (const field of ['时代地域', '空间类型', '尺度', '结构原点', '固定物件', '光线', '痕迹']) {
      expect(recommended, `场景字段缺失：${field}`).toContain(field);
    }
    for (const field of ['用途', '轮廓各面', '材质光泽', '结构细节', '当前状态']) {
      expect(recommended, `道具字段缺失：${field}`).toContain(field);
    }
    // 不再产出散文「描述」段（这是提示词冗余的源头）
    expect(spec).toContain('不要输出「- 描述：」段落');
    expect(recommended).toContain('不要写「- 描述：」这段散文');
    // 结构与状态口径保留
    expect(recommended).toContain('一个真实对象只建一个资产');
    expect(recommended).toContain('状态数量上限：人物 ≤4；场景、道具一般 1 个');
    expect(recommended).toContain('少年时期·回忆校服');
    // 旧散文口径必须归零
    for (const stale of ['9 维外貌', '9 个维度', '逐维写全', '共享空间地图', '6 维物理描述', '脑补原则：全维度填充']) {
      expect(recommended, `旧散文口径残留：${stale}`).not.toContain(stale);
    }
  });

  // 2026-11-09：只有人物拆多个视觉状态；场景与道具靠画面描述表达昼夜/开合等变化，
  // 只有不可逆的改建与形态改变才多建一个状态（多一个状态就多一张要出的图）
  it('视觉状态：只给人物多状态，场景与道具默认一个状态', () => {
    const recommended = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    const spec = outputFormatSpec('extract');
    // 前提：资产层只给人物多状态
    expect(recommended).toContain('只有人物在资产层拆多个视觉状态');
    // 人物：时期（含回忆/闪回/未来）、换装、身体剧变
    expect(recommended).toContain('本章与回忆、闪回、未来片段里年龄感明显不同');
    expect(recommended).toContain('重伤战损');
    expect(recommended).toContain('变装伪装');
    expect(recommended).toContain('非人形态');
    // 场景默认不拆：昼夜天气靠画面描述
    expect(recommended).toContain('场景默认不拆');
    expect(recommended).toContain('白天／夜晚／黄昏、晴天／雨雪雾');
    expect(recommended).toContain('画面描述里写「深夜，只开一盏台灯」就画得对');
    // 只有不可逆改建才另建
    expect(recommended).toContain('空间本身被不可逆地改建');
    expect(recommended).toContain('被烧毁、被砸塌、重建翻新');
    // 道具默认不拆：开合亮灭靠画面描述
    expect(recommended).toContain('道具默认不拆');
    expect(recommended).toContain('开合、亮灭、在谁手里');
    expect(recommended).toContain('物件形态被永久改变');
    expect(recommended).toContain('断裂、碎裂缺损、烧焦');
    // 防拆过头 + 默认状态锚点（storyboardService 靠「全章默认」找默认状态）
    expect(recommended).toContain('反向约束：多拆一个状态就多一张要出的图');
    expect(recommended).toContain('场景与道具正常就只有这一个');
    // 场景/道具一般写「同资产字段」，人物写全 14 键
    expect(recommended).toContain('场景与道具通常只有「全章默认」一个状态、直接写「同资产字段」');
    // 格式段同步（改规则三处同改）
    expect(spec).toContain('只有人物需要多个视觉状态');
    expect(spec).toContain('全章默认');
    // 上一版「三类资产都拆」的口径必须归零
    expect(recommended).not.toContain('三类资产都要主动找状态');
    expect(recommended).not.toContain('场景必拆');
    expect(recommended).not.toContain('道具必拆');
    expect(spec).not.toContain('人物、场景、道具都可以有多个视觉状态');
  });

  // 2026-11-09：提取筛选从「剧情重要性」改为「复用预期」——钥匙与台灯是反例
  it('资产筛选：实体由提取环节自己从原文识别，不照抄分析清单', () => {
    const analysis = RECOMMENDED_TEMPLATES.analysis?.content ?? '';
    const extract = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    // 分析层不再产出任何实体清单与复用标注
    expect(analysis).not.toContain('复用预期');
    expect(analysis).not.toContain('固定视觉形象');
    // 提取层明确宣布自己识别，并点名分析里没有清单（这是用户报的根因）
    expect(extract).toContain('不含任何实体清单');
    expect(extract).toContain('由你自己从【章节原文】和【漫画剧本】里识别');
    expect(extract).toContain('分析没列到的不等于原文没有');
    // 三条判据取代「看分析标的复用预期」
    expect(extract).toContain('会不会被认出来');
    expect(extract).toContain('会不会再次出现');
    expect(extract).toContain('会不会脱离人物单独出图');
    // 两个反例 + 不建的实体根本不输出（解析器只认 # 与 ##）
    expect(extract).toContain('一把钥匙');
    expect(extract).toContain('书桌上的旧台灯');
    expect(extract).toContain('**根本不输出**');
    // 重要性语义与解析值域对齐
    expect(extract).toContain('主要＝必建');
    expect(extract).toContain('次要＝按需');
    expect(outputFormatSpec('extract')).toContain('不建的实体');
  });

  // 2026-10-23：人物特征字段化——辨识度靠取值约束，不靠堆维度数量
  it('资产提取模板：人物字段化，气质并入面部张力', () => {
    const recommended = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    // 8 行固定字段、每个 ≤20 字
    expect(recommended).toContain('只输出下面 8 行');
    expect(recommended).toContain('一行不超过 20 字');
    // 气质不再单独成行——去掉一条汇总字段就是去冗余
    expect(recommended).toContain('面部张力是「气质」的唯一落点');
    expect(recommended).toContain('不要再单独输出「气质」字段行');
    expect(recommended).toContain('禁止情绪词');
    for (const p of ['眉眼舒展度', '眉头间距', '唇角走势', '咬肌与下颌松紧', '目光状态']) {
      expect(recommended, `张力落点缺失：${p}`).toContain(p);
    }
    // 标志行装三类：锚点 / 母题两处落点 / 视觉反差
    expect(recommended).toContain('识别锚点 2~3 个');
    expect(recommended).toContain('两处落点');
    expect(recommended).toContain('视觉反差');
    // 服装取值约束（防撞衫、防灰度糊成一片）
    expect(recommended).toContain('H 直筒／A 上窄下宽');
    expect(recommended).toContain('彩色合计 ≤3 种');
    expect(recommended).toContain('灰度不能融成一片');
    expect(recommended).toContain('主色相间隔 60° 以上');
    expect(recommended).toContain('能被身份与处境解释的磨损');
    expect(recommended).toContain('同一场戏内不换装');
    expect(recommended).toContain('主色相与母题不得更换');
    // 同章错开（防全员同脸）
    expect(recommended).toContain('两两至少 3 项明显不同');
    expect(recommended).toContain('鹅蛋脸＋黑色直发＋大眼睛＋深色外套');
    // 场景时代地域防穿帮、道具各面
    expect(recommended).toContain('日式木地板教室');
    expect(recommended).toContain('各面必须覆盖');
    expect(recommended).toContain('正面／侧面／俯视');
    // 上一版「三层权重 6:3:1」整节已撤（用户否决：加权重不解决冗余）
    expect(recommended).not.toContain('三层权重 6:3:1');
    expect(recommended).not.toContain('【人物辨识度');
  });

  // 2026-10-23：资产提示词从「设定稿撰写」改为「字段直译」——用户要求提示词不冗余
  it('资产绘画提示词模板：直译不重写、定序与字数硬上限', () => {
    const recommended = RECOMMENDED_TEMPLATES['asset-prompt']?.content ?? '';
    expect(recommended).toContain('资产提示词编译器');
    expect(recommended).toContain('【怎么写：直译，不重写】');
    expect(recommended).toContain('原样搬入');
    expect(recommended).toContain('不出现键名');
    expect(recommended).toContain('禁止解释性语句');
    // 反面典型要留在模板里，模型才知道那种写法被禁
    expect(recommended).toContain('整体给人一种');
    expect(recommended).toContain('同义反复');
    // 人物定序
    for (const step of ['性别年龄', '身高体型', '脸型', '眉眼', '鼻唇', '皮肤头发', '标志', '面部张力', '妆造与局部']) {
      expect(recommended, `顺序缺失：${step}`).toContain(step);
    }
    // 字数硬上限（对冗余的直接约束）
    expect(recommended).toContain('200~320 字');
    expect(recommended).toContain('100~160 字');
    expect(recommended).toContain('60~110 字');
    expect(recommended).toContain('不许删身份特征与配色');
    // 多状态共用身份字段
    expect(recommended).toContain('只允许服装与妆造不同');
    // 旧「补全到可画精度」口径必须归零（它是冗余的根因）
    for (const stale of ['补全到可画精度', '设定稿撰写者', '【清单优先，脑补补全】', '【人物设计：先廓形、再配色、最后细节】', '六层写全']) {
      expect(recommended, `旧冗余口径残留：${stale}`).not.toContain(stale);
    }
    // 格式段同源（ASSET_PROMPT_FORMAT 是第二处硬约束）
    const spec = outputFormatSpec('asset-prompt');
    expect(spec).toContain('按字段顺序直译');
    expect(spec).toContain('不出现字段键名');
    expect(spec).toContain('200~320 字');
  });

  // 2026-10-24：用户实报人物提示词只剩形容词（「极度高瘦、窄肩」），没有性别年龄与身高，
  // 生图无法控制比例。模板改成「十项必备要素 + 两处受控换算」，这里锁住口径。
  it('资产绘画提示词模板：人物十项必备要素与受控换算规则', () => {
    const recommended = RECOMMENDED_TEMPLATES['asset-prompt']?.content ?? '';
    expect(recommended).toContain('十项必备要素');
    for (const item of ['性别·年龄', '身高·头身比·体型·肩型', '脸型', '眉眼', '鼻唇', '皮肤·头发', '标志', '面部张力', '服装', '妆造·局部']) {
      expect(recommended, `要素缺失：${item}`).toContain(item);
    }
    // 身高必须带单位、必须给头身比，否则比例没有依据
    expect(recommended).toContain('必须带单位');
    expect(recommended).toContain('头身比');
    // 缺失处理：体型做可测量化换算 + 性别不许猜 + 数值跨状态一致
    expect(recommended).toContain('缺失项怎么补');
    expect(recommended).toContain('换算成可测量的量');
    expect(recommended).toContain('绝对不许猜性别');
    expect(recommended).toContain('同一组数值');
    // 格式段（第二处硬约束）同源
    const spec = outputFormatSpec('asset-prompt');
    expect(spec).toContain('十项必须写到');
    expect(spec).toContain('不许猜');
    // 提取侧同源：新提取的人物必须带可画的身高体型，不许只留形容词
    const extract = RECOMMENDED_TEMPLATES['extract']?.content ?? '';
    expect(extract).toContain('比例与骨相依据');
    expect(extract).toContain('不许只留形容词');
  });

  // 2026-10-25：机位图改为**用户手动新建状态 + 自己的绘画提示词**，模板里不再保留任何机位图分支
  it('资产绘画提示词模板：机位图规则已彻底移出（正文 / 格式段 / description 三处）', () => {
    const recommended = RECOMMENDED_TEMPLATES['asset-prompt']?.content ?? '';
    const format = outputFormatSpec('asset-prompt');
    const description = RECOMMENDED_TEMPLATES['asset-prompt']?.description ?? '';
    // 九宫格版式与机位语义表只留在 `services/cameraSheetSpec.ts` 的默认提示词里
    for (const banned of ['3×3 九宫格', '9 个互不重复的机位', '机位语义', '高位俯视', '电影主机位', 'LOC-', '机位图.png', '唯一例外', '不受此限']) {
      expect(recommended, `模板正文仍残留机位图规则：${banned}`).not.toContain(banned);
      expect(format, `格式段仍残留机位图规则：${banned}`).not.toContain(banned);
      expect(description, `description 仍残留机位图规则：${banned}`).not.toContain(banned);
    }
    // 只保留「任何状态都不例外」这类否定指令（防止旧状态名把版式带回来），而不是豁免它
    expect(recommended).toContain('任何状态都不例外');
    // 三类默认版式一律不写
    for (const banned of ['四联角色设定图', '1×4 非等宽', '2:3 竖幅', '伦勃朗光', 'FRONT', '附角色基础信息', '统一角色设定版式', '统一道具设定版式', '统一空间全景版式']) {
      expect(recommended, `版式声明仍在模板里：${banned}`).not.toContain(banned);
    }
  });

  // 2026-10-05：两个模板的角色设定只处理当前环节，不描述后续管线
  it('提取与资产提示词模板：角色设定不谈后续环节，状态描述只写自身', () => {
    const extract = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    const assetPrompt = RECOMMENDED_TEMPLATES['asset-prompt']?.content ?? '';
    for (const [name, content] of [['extract', extract], ['asset-prompt', assetPrompt]] as const) {
      for (const banned of ['供后续', '下游', '后续所有分镜', '画面描述环节', '参考图接管', '分镜绑定']) {
        expect(content, `${name} 仍残留下游措辞：${banned}`).not.toContain(banned);
      }
    }
    // 视觉描述只写本状态，不做跨状态比较
    expect(extract).toContain('只写本状态自身');
    expect(extract).toContain('不与其他状态作比较');
    expect(outputFormatSpec('extract')).toContain('不与其他状态作横向比较');
    // 多视图排布不归本环节写，且**没有**任何状态可以例外（机位图那条例外已于 2026-10-25 删除）
    expect(assetPrompt).toContain('多视图排布');
    expect(assetPrompt).not.toContain('唯一例外');
  });

  // 2026-10-05 三轮收敛：格数上限放宽到 8 + 叙事页/连打页双模式 + 信息取舍（分镜层）
  it('分镜模板：页容量上限、页级节奏与信息取舍规则', () => {
    const content = RECOMMENDED_TEMPLATES.storyboard!.content;
    const spec = outputFormatSpec('storyboard');
    // 格数建议已移除：节奏改由「页」承担，分格完全交给画面描述层
    expect(content).not.toContain('建议格数');
    expect(spec).not.toContain('格数建议');
    expect(content).toContain('节奏在「页」这一层调');
    expect(content).toContain('单独占一页');
    // 页容量与节奏
    expect(content).toContain('一页的「台词 + 旁白」合计 ≤ 60 字');
    expect(content).toContain('信息爆点');
    expect(content).toContain('呼吸页');
    // 信息取舍：格级措辞已改页级
    expect(content).toContain('【信息取舍】');
    expect(content).toContain('伏笔的「埋」与「收」必须各占一页');
  });

  it('分镜模板：连打与 POV 的格级写法整体下移，不再出现在分镜正文', () => {
    const content = RECOMMENDED_TEMPLATES.storyboard!.content;
    expect(content).not.toContain('【连打页怎么写】');
    expect(content).not.toContain('冲击主格');
    expect(content).not.toContain('POV 必须拆成两格');
    // 但节奏意图保留：用「单独占一页」表达「把一个瞬间拉长」，不再借建议格数
    expect(content).toContain('要把一个瞬间拉长');
  });

  // 2026-10-07：全章「台词 + 旁白」要能连读成一条故事线（叙事连贯）
  it('分镜模板：叙事连贯——三类断层用衔接旁白过桥，主线落在文字上', () => {
    const content = RECOMMENDED_TEMPLATES.storyboard!.content;
    const spec = outputFormatSpec('storyboard');
    // 新小节 + 判定标准
    expect(content).toContain('【叙事连贯】');
    expect(content).toContain('连起来，必须是一条能独立看懂的故事线');
    // 三类断层（时间／地点／视角）必须用旁白过桥
    expect(content).toContain('时间跨越');
    expect(content).toContain('地点转移');
    expect(content).toContain('视角切换');
    expect(content).toContain('衔接旁白');
    // 取材于剧本场景头、只交代跨度不写剧情
    expect(content).toContain('取材只允许来自剧本的场景头');
    expect(content).toContain('只交代跨度，不写剧情');
    // 主线落在文字上 + 不许复述
    expect(content).toContain('主线必须落在文字上');
    expect(content).toContain('不许复述');
    // 不是每页都写（防固定尾段）+ 自检不写进输出
    expect(content).toContain('只在断层处补，不是每页都写');
    expect(content).toContain('不要为了「连贯」给每一页挂一条旁白');
    expect(content).toContain('不要写进任何输出');
    // 旁白两种职责 + 台词承载主线
    expect(content).toContain('两种职责、两个来源');
    expect(content).toContain('原文旁白');
    expect(content).toContain('台词是故事主线的主要载体');
    // 格式段（硬约束）与正文同源
    expect(spec).toContain('连起来必须是一条能独立看懂的故事线');
    expect(spec).toContain('不要把这条自检写进输出');
    // 回归守卫：衔接旁白不引入分镜层「页尾钩子」
    expect(content).not.toContain('页尾钩子');
    expect(spec).not.toContain('页尾钩子');
  });

  // 2026-10-05 三轮收敛：画面描述层为连打页补节奏排布 + 气泡字数随格数收紧（两份同源）
  it('画面描述模板：连打页节奏排布与气泡字数收敛（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 连打页走悬浮散格：格子尺寸与水平位置逐格变化，冲击格放大（旧的「平均分配格高」说法已废弃）
      expect(content).toContain('5 格以上的连打页');
      expect(content).toContain('优先用悬浮散格');
      expect(content).toContain('冲击格明显放大并对准动作顶点');
      expect(content).toContain('不要沿同一条页边平铺成一列等宽窄条');
      // 格数 ≥5 时逐格声明阅读顺序
      expect(content).toContain('格数 ≥5 时必须逐格写明');
      // 气泡字数随格数收紧
      expect(content).toContain('连打页气泡控制在 ≤ 8 字');
    }
  });

  // 2026-10-05：统一「本格无文字」的终止符 —— 正文原写「无文字」，与格式段/写作要求的
  // 「文字元素：无」不一致，模型会在两个 token 之间摇摆，导致输出形态不定。
  // 2026-10-05 三轮：「文字气泡」升级为「文字元素」（含 音效 艺术字，不再只是气泡）。
  it('画面描述模板：本格无文字的终止符统一为「文字元素：无」（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      const spec = outputFormatSpec(type);
      expect(content).not.toContain('写「无文字」');
      expect(content).toContain('本格没有任何文字元素时整段写「文字元素：无」');
      // 正文与格式段必须写同一个 token
      expect(spec).toContain('文字元素：无');
      // 旧 token 必须归零（两份模板都不许残留）
      // 2026-10-05：节标题原叫「漫画表现元素」、输出行叫「表现元素：」—— 同一模板两个 token 会让模型摇摆，
      // 已统一为「表现元素」（情绪背景也并进这一行），正文与格式段一起归零。
      for (const dead of ['文字气泡：无', '本格没有文字的写', '页面结构：', '漫画表现元素']) {
        expect(content, `${type} 仍残留旧 token：${dead}`).not.toContain(dead);
      }
      // 正文与格式段必须写同一个 token（节标题 ↔ 输出行标签）
      expect(content).toContain('【表现元素】');
      expect(content).toContain('表现元素：');
      expect(spec).toContain('表现元素：');
      // 格式段：旧 token 全清
      for (const dead of ['文字气泡：无', '页面结构：', '漫画表现元素']) {
        expect(spec, `${type} 格式段仍残留旧 token：${dead}`).not.toContain(dead);
      }
    }
  });

  // 2026-10-05 二轮收敛：版式声明具体化 / 阅读顺序 / 文字铁律 / 禁止项 / 写法原则（画面描述层）
  it('画面描述模板：版式声明具体化、阅读顺序、文字铁律、禁止项与写法原则（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 版式声明必须写成具体布局语言，不能只抄结构名
      expect(content).toContain('具体的布局语言');
      expect(content).toContain('只抄结构名不算落地');
      // 阅读顺序声明（不规则布局必须写）
      expect(content).toContain('阅读顺序不能乱');
      expect(content).toContain('阅读顺序：自上而下、自左而右');
      // 视线方向决定气泡顺序
      expect(content).toContain('人物视线方向决定台词气泡的先后与摆放');
      // 文字铁律：唯一允许的文字 + 禁止编号/水印
      expect(content).toContain('【文字铁律】');
      expect(content).toContain('唯一允许出现的文字');
      expect(content).toContain('不得出现任何编号或序号');
      expect(content).toContain('水印、签名、作者名、页码');
      // 禁止项（2026-10-07：只禁「剧情角色」，给群众/背景让路）
      expect(content).toContain('【禁止项】');
      expect(content).toContain('不得添加分镜之外的**剧情角色**');
      expect(content).toContain('不得改动分镜声明的格数、格序、主格位置');
      // 写法原则（信噪比）
      expect(content).toContain('【写法原则】');
      expect(content).toContain('肯定句为主');
      expect(content).toContain('最多 1 条');
      // 情绪必须落成可画的动作，不写抽象情绪词
      expect(content).toContain('情绪一律落成可见的肢体与表情动作');
      expect(content).toContain('不写「在说话」「很难过」');
      // 格式段同步：页面结构行要补布局与阅读顺序，且限定画面文字边界
      const format = outputFormatSpec(type);
      expect(format).toContain('具体的布局语言');
      expect(format).toContain('阅读顺序：自上而下、自左而右');
      expect(format).toContain('画面上唯一允许出现的文字');
      expect(format).toContain('不得出现编号、序号、水印、签名');
    }
  });

  // 2026-10-05 四轮：漫画排版（不规则分栏）+ 气泡形状与放置规则 + 情绪背景
  //（用户给了参考条漫页与一份期望的输出样例，据此定稿）
  it('画面描述模板：不规则版面、气泡形状与放置规则、情绪背景（两份同源，且与分镜词表同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      const format = outputFormatSpec(type);
      // 版面段：用户样例的输出形状
      expect(content).toContain('第一行写「版面：」');
      expect(content).toContain('表现元素：');
      expect(content).toContain('文字元素：');
      // 分栏分组（用户样例：左栏 4 格堆叠 + 右栏 1 格贯通整栏）
      expect(content).toContain('左栏分镜：');
      expect(content).toContain('右栏分镜：');
      expect(content).toContain('格号跨栏连续');
      // 结构名 → 排布语义：必须与 storyboard 同一份常量（「分镜选的名字画面层认不出」是老病）
      expect(content).toContain(PANEL_STRUCTURE_SEMANTICS);
      expect(content).toContain(PANEL_LAYOUT_RULES);
      // 悬浮散格规则：与 storyboard 同一份常量（多格页默认不拼满整页）
      expect(content).toContain(PANEL_FLOAT_RULES);
      expect(content).toContain('跨栏主格');
      expect(content).toContain('左右分栏');
      expect(content).toContain('悬浮散格');
      expect(content).not.toContain('条带连打');
      // 版面展开必须交代「哪些格不占满页宽 / 落在左中右哪一处 / 谁压住谁」，且不许写成等宽窄条阵列
      expect(format).toContain('哪些格不占满页宽');
      expect(format).toContain('等宽窄条阵列');
      // 气泡形状承载情绪
      expect(content).toContain('气泡形状本身就在传情绪');
      for (const shape of ['锯齿尖角', '虚线或抖动的细边气泡', '云朵边', '方角矩形框', '小圆点']) {
        expect(content, `气泡形态缺失：${shape}`).toContain(shape);
      }
      // 放置规则（顺序 / 避让 / 溢出 / 引流）
      expect(content).toContain('从上到下、从左到右');
      expect(content).toContain('一格最多 3 个气泡');
      expect(content).toContain('不超过该格的 1/3');
      expect(content).toContain('绝不遮挡角色的');
      expect(content).toContain('眼睛与脸部表情');
      expect(content).toContain('气泡可以溢出格线');
      expect(content).toContain('用气泡把视线引向下一格');
      expect(content).toContain('沉默格');
      // 情绪背景
      expect(content).toContain('【情绪背景】');
      expect(content).toContain('情绪焦点格');
      expect(content).toContain('同一页最多 1~2 格');
      expect(content).toContain('把写实背景整体替换');
      expect(content).toContain('闪亮粉色');
      // 情绪背景属于表现元素：必须写明它落到哪一行（否则模型会单开一段、漏进最终提示词）
      expect(content).toContain('情绪背景属于表现元素');
      expect(content).toContain('写进该格的「表现元素：」行');
      // 格式段同步
      expect(format).toContain('左栏分镜：');
      expect(format).toContain('文字元素：');
      expect(format).toContain('对话气泡／内心气泡／旁白框／说明框／音效');
    }
    // 结构词表现只归画面描述层（分镜不再选结构名）：画面两份模板的格式段必须带全词表
    const storyboard = RECOMMENDED_TEMPLATES.storyboard!.content;
    expect(storyboard).not.toContain('单格满版');
    expect(outputFormatSpec('storyboard')).not.toContain('单格满版');
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      expect(outputFormatSpec(type), `${type} 格式段缺少结构词表`).toContain(PANEL_STRUCTURE_NAMES);
      expect(RECOMMENDED_TEMPLATES[type]!.content, `${type} 缺少结构词表`).toContain(PANEL_STRUCTURE_NAMES);
    }
    // 排版要有变化，不能再通篇同样的格子（这条约束留在排版执行者身上）
    expect(RECOMMENDED_TEMPLATES['panel-prompt']!.content).toContain('同一章内相邻两页不要用同一个结构名');
  });

  // 2026-10-05：用户否决「条带连打」（等占比窄条格沿同一条页边平铺，如「1~4 格各占约 12%、沿页面右侧纵向排列」），
  // 改为悬浮散格 —— 格子大小与水平位置逐格变化、左右交替错开、浮在页面上，满宽格与偏窄格交替。
  it('版面模板：多格页走悬浮散格，不再排等宽窄条阵列（四份模板同源）', () => {
    // 规则常量本身：七条硬要求一条不少
    for (const key of [
      '一格不必占满页宽',
      '55%~85%',
      '交替出现',
      '水平起点都要不同',
      '禁止把多格沿同一条页边等距平铺成一列等宽窄条',
      '局部叠压',
      'POV、特写、反应格优先做成偏窄的悬浮格',
    ]) {
      expect(PANEL_FLOAT_RULES, `悬浮散格规则缺少：${key}`).toContain(key);
    }
    // 词表：旧名归零，新名接位
    expect(PANEL_STRUCTURE_NAMES).not.toContain('条带连打');
    for (const label of ['悬浮散格', '浮格连排', '错落浮格']) {
      expect(PANEL_STRUCTURE_NAMES, `结构名词表缺少：${label}`).toContain(label);
      expect(PANEL_STRUCTURE_SEMANTICS, `结构名语义缺少：${label}`).toContain(label);
    }
    // 语义里要逐条交代「不占满页宽」这个新维度
    expect(PANEL_STRUCTURE_SEMANTICS).toContain('不占满页宽');
    expect(PANEL_STRUCTURE_SEMANTICS).toContain('分散浮在页面上');
    // 连打页段落已下移给画面层：分镜不再写悬浮/冲击格，规则只留在画面层
    const storyboard = RECOMMENDED_TEMPLATES.storyboard!.content;
    expect(storyboard).not.toContain('条带连打');
    expect(storyboard).not.toContain('跟着主格分散错落');
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, `${type} 仍残留条带式排布描述`).not.toContain('沿动作方向依次递进');
      expect(content, `${type} 未带上悬浮散格规则`).toContain(PANEL_FLOAT_RULES);
    }
  });

  // 2026-10-05 用户实报：产出里出现「萧媚视线方向用一条极淡的细引导线穿过人群，指向画面右远处的背影，不压人物面部」。
  // 病根是我上一轮在悬浮规则里写了「格与格之间可用一条细引导线、视线或气尾串起阅读路径」——
  // 漫画里没有画在画面上的引导线，阅读引导只靠构图、视线方向、气尾指向与气泡摆放位置完成。
  it('版面模板：不画引导线／指示线／视线连线（四份模板同源，旧措辞归零）', () => {
    // 规则常量：正面禁止 + 旧写法归零
    expect(PANEL_FLOAT_RULES).toContain('不要在画面里画引导线');
    expect(PANEL_FLOAT_RULES).not.toContain('可用一条细引导线');
    expect(PANEL_FLOAT_RULES).not.toContain('串起阅读路径');
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 【表现元素】里的硬约束
      expect(content, `${type} 缺少「不画引导线」规则`).toContain('**不画引导线**');
      // 【禁止项】里的禁令
      expect(content, `${type} 禁止项缺少引导线禁令`).toContain('不得出现引导线、指示线、视线连线、指向箭头');
      // 旧措辞归零
      expect(content, `${type} 仍残留旧措辞`).not.toContain('可用一条细引导线');
      // 硬约束不得被要求逐格输出，否则又变成新的固定尾段
      expect(content, `${type} 的引导线约束会被逐格抄进提示词`).toContain('不要写进「表现元素：」行');
    }
  });

  // 2026-10-07 用户实报三件事（画面描述层）：
  // ① 只写「人物低头看手机」→ 生图模型把手机屏幕翻向读者、屏幕内容也画出来：
  //    一个镜头里不可能同时完成「看人」和「看屏幕」，模型只能把屏幕转过来。分镜层本来就要求
  //    「看东西拆两格」，但画面描述层没有任何「物件背面朝外、内容另占 POV 格」的落地口径 → 补上。
  // ② 没有场景的格留空 → 出来是纯色/虚化背景；群众也从来不写。
  // ③ 分镜给足的旁白/台词被漏画 → 补一条「文字零遗漏」下限。
  it('画面描述模板：主观视角、背景与群众补全、文字零遗漏（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 主观视角：与分镜层「看东西拆两格」配套，观看格只画背面/侧缘
      expect(content, `${type} 未带上主观视角规则`).toContain(PANEL_POV_RULES);
      expect(content).toContain('【主观视角】');
      expect(content).toContain('物件只露背面或侧缘');
      expect(content).toContain('屏幕内容、信纸字迹、书页图文一律不画');
      expect(content).toContain('这一格不出现人物的脸和上半身');
      // 分格下移后 POV 拆格由画面层自己决定（分镜只到页，不再给格）
      expect(content).toContain('**是否拆出 POV 格由你决定**');

      // 背景与群众：没有场景的格必须补，群众用群体词一笔带过
      expect(content, `${type} 未带上背景与群众规则`).toContain(PANEL_BACKGROUND_RULES);
      expect(content).toContain('【背景与群众】');
      expect(content).toContain('禁止用「背景虚化」「纯色背景」「无背景」「留白」搪塞');
      expect(content).toContain('群众是背景，不是角色');
      expect(content).toContain('群众一律用**群体词**指代');
      // 禁止项同步放开群众；旧口径「不得添加分镜之外的角色」与补背景直接打架，必须归零
      expect(content).toContain('不得添加分镜之外的**剧情角色**');
      expect(content).toContain('不得给群众与路人起名号');
      expect(content).not.toContain('不得添加分镜之外的角色、道具或场景元素');

      // 文字零遗漏：给定几条就写几条，交付前清点
      expect(content).toContain('给定了几条就输出几条「文字元素」条目');
      expect(content).toContain('**交付前做一次文字清点**');
      // 自检不得被逐格输出（否则又变成新的固定尾段）
      expect(content).toContain('不要写进输出');
      // 旧口径归零：允许按情境补背景之后，「不要补写原文没有的细节」不再成立
      expect(content).not.toContain('不要补写原文没有的细节');
      expect(content).toContain('不要补写原文没有的**剧情**');
      // 第 4 条指向新小节，避免两条 POV 口径各说各话
      expect(content).toContain('POV 内容单独成格（细则见【主观视角】）');
    }

    // 分镜层：POV 拆格已随分格一起下移，分镜正文不再写格级拆法
    const storyboard = RECOMMENDED_TEMPLATES.storyboard!.content;
    expect(storyboard).not.toContain('一格「看的动作」');
    expect(storyboard).not.toContain('一格「看到的内容」');
    const storyboardSpec = outputFormatSpec('storyboard');
    expect(storyboardSpec).not.toContain('画面只写内容物正面特写');

    // 画面描述格式段（硬约束层）：三件事都要有
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const format = outputFormatSpec(type);
      expect(format).toContain('给定了几条就写几条，一条不少、一字不改');
      expect(format).toContain('没有给出场景的格必须自己补出写实背景');
      expect(format).toContain('观看格只画物件背面或侧缘、不画内容物正面');
    }
  });
});
