import { describe, expect, it } from 'vitest';
import {
  LONG_STORY_TEMPLATE_TYPES,
  OUTPUT_FORMAT_SPECS,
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
    expect(normalizeTemplateVariables('{{chapter_content}}+{{analysis}}', 'script')).toBe('{{章节原文}}+{{原文分析}}');
    // asset-prompt 不再注册「风格上下文」：画风由生图时的共用属性拼接，不进绘画提示词，
    // 因此旧占位符 {{style}} 保持原样（渲染时按未注册占位符清理）
    expect(normalizeTemplateVariables('{{assets}}/{{style}}/{{target_model}}', 'asset-prompt')).toBe('{{状态清单}}/{{style}}/{{目标生图模型}}');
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
        // 可选变量（如剧本环节的原文分析）只用于兼容旧模板，推荐模板不必包含
        if (spec.optional) continue;
        expect(template!.content, `${type} 推荐模板缺少 {{${spec.name}}}`).toContain(`{{${spec.name}}}`);
      }
    }
  });
});

describe('画面描述两份模板 · 统一 JSON 输出协议', () => {
  it('十四节是唯一权威：只输出一个 JSON 代码块', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('十四、输出格式（唯一有效协议）');
      expect(content, type).toContain('只输出一个 JSON 代码块');
      expect(content, type).toContain('代码块外不得出现任何文字');
      // JSON 合法性（转义、尾随逗号、空数组）
      expect(content, type).toContain('JSON 合法性');
      expect(content, type).toContain('按 JSON 规范转义');
      expect(content, type).toContain('无尾逗号');
      // 文字类型判定（旁白负责讲故事，但不要把小说全文原样塞进来）
      expect(content, type).toContain('把小说全文原样塞进漫画');
      expect(content, type).toContain('优先画出来');
      // 屏幕文字与组编号
      expect(content, type).toContain('屏幕文字');
      expect(content, type).toContain('连续气泡组（D01');
      expect(content, type).toContain('连续旁白组（N01');
      // 单页格数上限（9 格以上不再单独定义）
      expect(content, type).toContain('单页不超过 9 格');
    }
  });

  it('整章根对象是「分镜」数组，逐镜是单镜对象', () => {
    expect(RECOMMENDED_TEMPLATES['panel-prompt-chapter']!.content).toContain('"分镜": [');
    const single = RECOMMENDED_TEMPLATES['panel-prompt']!.content;
    expect(single).toContain('"分镜序号": 1');
    expect(single).not.toContain('"分镜": [');
  });

  // 2026-12-09：旁白规则按「小说转漫画：分镜与文字提取规范」整体替换——
  // 核心变化：画面负责视觉呈现、旁白负责讲故事（允许与画面适度呼应），且不设数量上限。
  it('画面描述模板：五类文字元素，旁白按六类标注（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 四层结构总纲：画面 + 对白 + 旁白 + 音效
      expect(content, type).toContain('画面描述 + 人物对白 + 旁白 + 音效');
      expect(content, type).toContain('画面负责视觉呈现，旁白负责讲故事');
      // 五类表达元素
      expect(content, type).toContain('人物对白');
      expect(content, type).toContain('优先用内心气泡');
      expect(content, type).toContain('屏幕文字或物件文字');
      // 六类旁白齐全（每条都要标类型）
      expect(content, type).toContain('旁白六类');
      for (const category of ['时间地点旁白', '叙事旁白', '心理旁白', '背景说明旁白', '情绪渲染旁白', '悬念伏笔旁白']) {
        expect(content, `${type} 缺少旁白类别：${category}`).toContain(category);
      }
      expect(content, type).toContain('保留原著已有的悬念');
      expect(content, type).toContain('承担故事叙述、情绪渲染与阅读节奏');
    }
  });

  // 2026-12-11：12.3 回到《小说转漫画：分镜与文字提取规范》的六条写法（用户：这样写的旁白更适合阅读），
  // 判据从「三级保留表」改为六条原则 + 五类易误删提示。
  it('画面描述模板：旁白深度解读——六条提取原则 + 五类易误删（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('旁白深度解读与保留原则');
      expect(content, type).toContain('旁白不是画面转换后剩下的文字');
      expect(content, type).toContain('先理解原文的叙述意图');
      // 六条原则
      for (const principle of [
        '保留小说的叙事感',
        '允许旁白与画面适度呼应',
        '动作描写优先转化为画面',
        '原文重要信息不能随意删除',
        '旁白不要过度解释',
        '不要为了减少旁白而强行删除',
      ]) {
        expect(content, `${type} 缺少旁白原则：${principle}`).toContain(principle);
      }
      // 三级保留表已按规范口径下线（判据改为六条原则）
      expect(content, type).not.toContain('| 优先保留 | 剧情推进');
      // 五类最容易被误删的内容（仍要求逐类单独问一次）
      expect(content, type).toContain('第一人称叙述');
      expect(content, type).toContain('剧情连接');
      expect(content, type).toContain('情绪与态度');
      expect(content, type).toContain('时间与节奏');
      expect(content, type).toContain('故事悬念');
      expect(content, type).toContain('话音刚落');
      expect(content, type).toContain('我老老实实地回答');
    }
  });

  it('画面描述模板：联合提取流程＝先拆画面、再提旁白（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('旁白与画面的联合提取流程');
      for (const step of ['通读原文', '拆分分镜', '提取对白与内心', '提取旁白', '提取音效', '检查']) {
        expect(content, `${type} 缺少流程步骤：${step}`).toContain(step);
      }
      // 旁白在画面之后提取，但不得只挑「画面没画到的」
      expect(content, type).toContain('不得只挑「画面没画到的」');
      expect(content, type).toContain('叙事价值优先');
    }
  });

  it('画面描述模板：旁白数量不设上限，按故事节奏判断（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('旁白数量与分量');
      expect(content, type).toContain('不设严格数量上限');
      expect(content, type).toContain('不要机械限制每页旁白数量');
      expect(content, type).toContain('判断标准是故事节奏');
      expect(content, type).toContain('适当留白');
      // 补写边界与自足
      expect(content, type).toContain('可以补');
      expect(content, type).toContain('不得编');
      expect(content, type).toContain('不编造原文不存在的心理活动、伏笔、悬念或后续剧情');
      expect(content, type).toContain('旁白的人格就是小说的人格');
      expect(content, type).toContain('时空移动必须给锚点');
      // 补写旁白在输出格式里的写法（不加「补写」标记）
      expect(content, type).toContain('补写的旁白');
      expect(content, type).toContain('每条旁白都要标类型');
    }
  });

  it('画面描述模板：旁白保留的三组对照例子与压缩禁令（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 反向禁令：不要把旁白压到只剩时间地点
      expect(content, type).toContain('不要把旁白压缩到只剩时间、地点和少量解释');
      // 允许呼应：夜色例句
      expect(content, type).toContain('夜色渐深，街道上早已空无一人。');
      expect(content, type).toContain('不知为何，那封信总让她感到一丝不安。');
      // 动作优先转画面：门边手机
      expect(content, type).toContain('她走到门边，拿起手机。');
      // 不过度解释：哭泣正反例
      expect(content, type).toContain('她哭得非常伤心');
      expect(content, type).toContain('直到这一刻，她才终于意识到，自己已经失去了最重要的人。');
    }
  });

  // 2026-12-11：用户定稿的示例是「双轨叙事」——旁白与画面平行讲故事。
  // 原来「不得复述画面」「动作不再写旁白」「不能连着用代词」三条会把这种旁白逐条判死。
  it('画面描述模板：双轨叙事——允许复述画面、保住人称、两三句可并一条（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 复述画面不再是错误，判据换成串读
      expect(content, type).toContain('旁白复述画面是允许的');
      expect(content, type).toContain('本页验收（串读测试）');
      expect(content, type).toContain('要像一段通顺的小说');
      // 动作既画也讲，不必二选一
      expect(content, type).toContain('不必二选一');
      // 一格可同时对白 + 旁白
      expect(content, type).toContain('一格可以同时对白 + 旁白');
      // 原著第一人称不许被「自足」改掉
      expect(content, type).toContain('**保人称**');
      expect(content, type).toContain('旁白的人格就是小说的人格');
      expect(content, type).not.toContain('不能连着几条都用代词');
      // 两三句并一条允许，长段浓缩不允许
      expect(content, type).toContain('允许两三句并一条旁白');
      expect(content, type).toContain('不许把一段五句以上浓缩成一句');
      // 类型可组合
      expect(content, type).toContain('类型可以组合');
    }
  });

  // 2026-12-11：出场资产的「原文依据」下线（画面描述环节不校验也不落库，纯粹是模型顺手编一句），
  // 换成「资产名」——编号是索引键容易错位，名字是语义键，可交叉校验/兜底绑定。
  it('画面描述模板：出场资产三键 = 资产编号 + 资产名 + 状态编号（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('每项只能有 3 个键');
      expect(content, type).toContain('`资产名`');
      expect(content, type).toContain('照抄【本章资产】里那个编号对应的名字');
      expect(content, type).not.toContain('原文依据');
    }
  });


  it('画面描述模板：文字层改编边界（允许 6 / 不允许 7，两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('改编边界（文字层）');
      expect(content, type).toContain('把长句改成更适合漫画阅读的短句');
      expect(content, type).toContain('根据分镜需要调整断句方式');
      expect(content, type).toContain('让对白与旁白更自然');
      expect(content, type).toContain('擅自改变事件发生顺序');
      expect(content, type).toContain('为了制造戏剧性而改变原著结果');
      expect(content, type).toContain('删除重要剧情信息与关键因果关系');
    }
  });

  it('画面描述模板：没有内容的项目可省略，第N格不带名称（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('没有对应内容的项目可以省略');
      expect(content, type).toContain('每格至少要写「第N格：」与「画面内容：」');
      // 第N格只写序号，不跟分镜名称/描述
      expect(content, type).toContain('只写序号，后面不要跟分镜名称或描述');
      expect(content, type).toContain('不要写「第1格：场边发消息」');
    }
  });

  it('画面描述模板：原文信息清账——台词逐字、叙述不默认压缩（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('原文信息清账与旁白保留');
      expect(content, type).toContain('逐字保留');
      // 关键：叙述不要求逐字，允许两三句并一条，但整段浓缩不行
      expect(content, type).toContain('不要求逐字复制');
      expect(content, type).toContain('允许两三句并一条旁白');
      expect(content, type).toContain('每个编号句子都要有落点');
      // 清账标准是「有没有漏」，不是「旁白够不够少」
      expect(content, type).toContain('而不是检查「旁白数量是否足够少」');
    }
  });

  // 2026-12-08：用户要求「示例不是菜单」——镜头/表现元素/音效可以按场景自己构思。
  it('画面描述模板：明说示例不是菜单，镜头／表现元素／音效可自创（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('示例不是菜单');
      expect(content, type).toContain('不是候选清单');
      // 自创授权：镜头角度、音效
      expect(content, type).toContain('常用角度，不是全部');
      expect(content, type).toContain('自主音效可自创');
      // 自创的成立条件（有依据/可绘制/有叙事作用/不越权）
      expect(content, type).toContain('有依据');
      expect(content, type).toContain('可绘制');
      expect(content, type).toContain('有叙事作用');
      expect(content, type).toContain('不越权');
      // 结构名同样允许组合，但不能只丢名字
      expect(content, type).toContain('以本词表为**命名参照**');
    }
  });

  // 2026-12-10：自检 = 格式 5 条 + 叙事 4 问（不再是大而全的内容清单）
  it('画面描述模板：交付前自检 = 格式 5 条 + 叙事 4 问（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('交付前自检（格式 5 条 + 叙事 4 问）');
      // 旧的内容自查清单必须整段下线
      expect(content, type).not.toContain('输出前内部审核清单');
      expect(content, type).not.toContain('A. 剧情与文字');
      expect(content, type).not.toContain('G. 连续性与悬念');
      expect(content, type).not.toContain('以下检查只在内部执行');
      // 格式项
      expect(content, type).toContain('能被标准解析器解析');
      expect(content, type).toContain('每格至少有「第N格：」与「画面内容：」');
      // 叙事 4 问：旁白质量 / 是否过度压缩 / 原文信息 / 章末
      expect(content, type).toContain('旁白是否保留了原文的第一人称');
      expect(content, type).toContain('是否把长段叙述浓缩成了一句');
      expect(content, type).toContain('原文信息是否全部得到呈现');
      expect(content, type).toContain('章末是否用了原文已有的结尾效果');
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
    for (const type of ['extract', 'asset-prompt'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, `${type} 推荐模板缺少格式约定`).toContain('【返回格式】');
      expect(content).toContain(outputFormatSpec(type));
    }
  });

  it('每个环节都自带返回格式说明（有 spec 的用 spec，画面描述写在模板正文里）', () => {
    // 这四个环节的返回格式由 spec 提供（随推荐模板一起下发）
    for (const type of ['analysis', 'script', 'extract', 'asset-prompt'] as const) {
      expect(outputFormatSpec(type).length, `${type} 缺少返回格式说明`).toBeGreaterThan(0);
    }
    // 画面描述两个模板：返回格式在正文第十四节，**不再有独立 spec**（否则就是两套规则打架）
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      expect(outputFormatSpec(type), `${type} 不应再有独立 spec`).toBe('');
      expect(RECOMMENDED_TEMPLATES[type]!.content).toContain('十四、输出格式（唯一有效协议）');
    }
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
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content).toContain('不要写画风、共用属性与系统说明');
      expect(content).toContain('不得重复描述全局画风');
      expect(content).not.toContain('{{参考图清单}}');
      expect(content).not.toContain('{{全章参考图清单}}');
    }
  });

  it('画面描述模板内嵌漫画规则库与气泡规范（写模板正文，用户可改）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 规则库：结构词表 / 景别占比 / 景深 / 轴线 / 光线 / 连续性
      expect(content).toContain('分格结构词表');
      expect(content).toContain('中景（40%~60%');
      expect(content).toContain('近景可浅景深压背景');
      expect(content).toContain('轴线');
      expect(content).toContain('来源（窗、灯、火光、屏幕）');
      expect(content).toContain('连续性');
      // 气泡规范：画外音的气尾不得指向画面内人物
      expect(content).toContain('文字元素与气泡');
      expect(content).toContain('气尾');
      expect(content).toContain('气尾不得指向当前格中的任何人物');
      expect(content).toContain('旁白框');
      // 人物外观交给参考图；只用剧本里的称呼指代
      expect(content).toContain('不得重复描写人物固定的外貌、发型、服装、配饰与颜色');
      expect(content).toContain('人物一律使用剧本中的姓名或称谓指代');
      // 表现元素：拟声词艺术字 / 速度线 / 情绪符号 / 情绪背景
      expect(content).toContain('表现元素与音效');
      expect(content).toContain('拟声词');
      expect(content).toContain('速度线');
      expect(content).toContain('情绪符号');
      expect(content).toContain('留白');
      // 拟声词属于画面艺术字，不进气泡
      expect(content).toContain('手绘艺术字');
      // 页面结构与逐格要素齐全要求
      expect(content).toContain('页面版式');
      expect(content).toContain('每格一个视觉焦点');
      // 输出协议：气泡层是画面的一部分（不再禁止写台词）
      expect(content).toContain('气泡');
      expect(content).toContain('漫画版面：');
      expect(content).toContain('表现元素');
      expect(content).toContain('文字元素：');
      expect(content).not.toContain('不要写对白或旁白');
      expect(content).not.toContain('不写对白与旁白');
    }
  });

  // 2026-12-10：剧本环节改为「只做语义切分，不改写、不改编」——
  // 保留原文措辞/对白/旁白/心理/叙述/顺序，只改变分行方式。
  it('剧本模板：只切分不改编，三阶段与十条保留原则齐全', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    // 三阶段顺序
    for (const step of ['通读全章', '全章规划', '语义划分']) {
      expect(content, `缺少阶段：${step}`).toContain(step);
    }
    expect(content).toContain('禁止一边阅读一边切分');
    // 核心口径
    expect(content).toContain('只进行**语义划分，不进行改写、改编或润色**');
    expect(content).toContain('只改变原文的分行方式，不改变原文的任何实质内容');
    // 十条保留原则
    for (const rule of [
      '不得改写原文', '不得改编原文', '不得压缩原文内容', '不得增加原文内容',
      '不得改变人物关系和事件因果', '不得修改对白', '不得改变叙事形式',
      '不得改变时间和场景关系', '不得添加作者解说', '不得修改原文表达',
    ]) {
      expect(content, `保留原则缺失：${rule}`).toContain(rule);
    }
    expect(content).toContain('【原文分析】');
    expect(content).toContain('原文分析是漫画剧本划分的辅助规划依据');
    expect(content).toContain('剧本每一行必须来自【章节原文】，一字不改');
    expect(content).toContain('完整阅读整章原文');
    expect(content.match(/\{\{章节原文\}\}/g)?.length).toBe(1);
  });

  it('剧本模板：合并/拆分判据与禁止的切分方式齐全', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    // 必须合并
    expect(content).toContain('【必须合并】');
    for (const merge of ['连续对话', '连续动作', '连续心理', '连续环境', '动作与对白', '叙述与心理', '同一事件的多项信息']) {
      expect(content, `合并项缺失：${merge}`).toContain(merge);
    }
    // 三同判据与轮次上限
    expect(content).toContain('同一空间、同一段时间、话题没有转向新的独立事件');
    expect(content).toContain('原则上不超过6轮');
    // 同图六条判据
    for (const criterion of ['人物是否在同一空间', '同一段时间', '画面主体是否一致', '叙事焦点是否一致', '多个对白气泡', '静态画面']) {
      expect(content, `同图判据缺失：${criterion}`).toContain(criterion);
    }
    // 必须拆分十条（抽查）
    expect(content).toContain('【必须拆分】');
    expect(content).toContain('从现实切换到回忆、梦境或其他叙事时空');
    expect(content).toContain('需要独立画面呈现重要事件、反转或情绪变化');
    // 禁止的切分方式
    expect(content).toContain('【禁止的切分方式】');
    expect(content).toContain('原文一个自然段就切一行');
    expect(content).toContain('为了减少行数，把多个不同时间、地点或独立事件强行放在同一行');
  });

  it('剧本模板：100 行规划、六级合并与超限照实输出', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    expect(content).toContain('最多100行');
    expect(content).toContain('规划阶段就控制行数');
    expect(content).toContain('不要按照原文自然段数量平均分配行数');
    // 六级合并优先级
    for (const priority of ['同场景连续对话', '同一个动作过程及其直接结果', '同一事件中的人物动作', '连续的心理活动与情绪描写', '同一场景的背景信息', '重新检查整个场景']) {
      expect(content, `合并优先级缺失：${priority}`).toContain(priority);
    }
    // 不许靠删改压行数；压不下来照实输出
    expect(content).toContain('不得通过概括、缩写、改写或删除原文内容来减少行数');
    expect(content).toContain('此时照实输出（可以超过100行）');
  });

  it('剧本格式段：纯文本、零装饰、不得改写原文', () => {
    const format = outputFormatSpec('script');
    expect(format).toContain('纯文本');
    expect(format).toContain('每个语义单元独占一行');
    expect(format).toContain('不添加序号、编号、项目符号');
    expect(format).toContain('不得改写、改编、润色、概括、删减或补充原文内容');
    expect(format).toContain('严格按照原文顺序进行语义划分');
    // 不能追加任何 Markdown / 表格结构要求
    expect(format).not.toContain('## ');
    expect(format).not.toContain('### ');
    expect(format).not.toContain('| 编号 |');
  });

  it('剧本模板：正文与格式段同源，且旧的改编/钩子口径已归零', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    const format = outputFormatSpec('script');
    // 两处都必须要求「一行一个语义单元」并禁止编号解释
    expect(content).toContain('每个语义单元独占一行');
    expect(format).toContain('每个语义单元独占一行');
    expect(content).toContain('不添加序号、编号或项目符号');
    expect(content).toContain('不解释为什么在某个位置进行切分');
    // 旧口径全部下线
    for (const stale of ['第一行就是钩子', '结尾必须留人', '先按改编策略改写', '自媒体节奏', '旁白：']) {
      expect(content, `旧口径残留：${stale}`).not.toContain(stale);
    }
  });

  // 2026-12-10：原文分析模板改成用户定稿的四部分「语义切分规划报告」。
  it('原文分析模板：章节概述、特殊信息、连续剧情块、注意事项四部分', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    for (const section of ['章节概述', '人物与时间特殊信息', '场景与连续剧情块', '注意事项']) {
      expect(content, `缺少部分：${section}`).toContain(section);
    }
    expect(content).toContain('本次唯一的分析对象');
    expect(content).toContain('完整阅读全部原文');
    expect(content).toContain('不负责生成漫画剧本');
    expect(content).toContain('建议行数');
    expect(content).toContain('各剧情块行数之和必须等于预计总行数');
    expect(content).toContain('不设最低行数，也不设目标行数');
    expect(content).toContain('最多100行');
  });

  it('原文分析模板：剧情块定位必须逐字摘录，行数规划无最低目标', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    expect(content).toContain('原文起始定位');
    expect(content).toContain('原文结束定位');
    expect(content).toContain('直接摘录原文，不得修改');
    expect(content).toContain('定位片段必须保持原文原有的文字、语序和表达');
    expect(content).toContain('不需要额外生成全章行数分配表');
    expect(content).toContain('如果经过合理判断和合并后仍然超过100行，应如实估算');
  });

  it('原文分析模板：只输出有助于切分的信息，不写剧本或文学分析', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    expect(content).toContain('本任务只负责**理解剧情、识别结构、规划剧情块和判断画格边界**');
    expect(content).toContain('不需要逐句解释剧情');
    expect(content).toContain('不需要单独分析所有对白、动作、心理活动和环境描写');
    expect(content).toContain('不进行文学赏析、主题分析或人物性格评价');
    expect(content).toContain('不得提前生成漫画剧本');
    expect(content).toContain('只允许包含以下四个部分');
  });

  it('原文分析模板：正文与格式段都是用户定稿的四部分结构', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    const format = outputFormatSpec('analysis');
    for (const heading of ['## 一、章节概述', '## 二、人物与时间特殊信息', '## 三、场景与连续剧情块', '## 四、注意事项']) {
      expect(content, `正文缺少标题：${heading}`).toContain(heading);
      expect(format, `格式段缺少标题：${heading}`).toContain(heading);
    }
    expect(format).not.toContain('## 改编策略');
    expect(format).not.toContain('## 切分地图');
  });


  // 2026-05 用户定调：分镜只到「页」，切格下移给画面描述层
  // 上游 novel-to-manga 对照补齐（2026-10-05）：动态版式 + 文字铁律 + 反 AI 味 + 页尾钩子
  it('画面描述模板：版式多样性、文字可读与页尾钩子（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 动态版式：禁整齐阵列（原则上）/ 沟槽按页面控制 / 稀缺版式
      expect(content).toContain('原则上避免整齐的等宽等高方格阵列');
      expect(content).toContain('沟槽宽度按页面面积与格数控制');
      expect(content).toContain('满版出血');
      expect(content).toContain('单格满版和满版出血属于稀缺版式');
      // 页尾钩子：原文优先，不硬造悬念
      expect(content).toContain('页尾');
      expect(content).toContain('自然过渡页可以不设钩子');
      expect(content).toContain('原文没有明显悬念时');
      expect(content).toContain('不得擅自增加新的危机、事件或反转');
      expect(content).toContain('结尾留白必须来自原著');
      // 章末页
      expect(content).toContain('章末页');
      // 跨镜延续：必要时才重新交代
      expect(content).toContain('与上一页场景、人物位置、光线相同时，简洁承接即可');
      // 文字铁律：单泡字数 / 手写感笔迹 / 可读优先
      expect(content).toContain('8~12 字为**常规参考**');
      expect(content).toContain('自然手写感笔迹');
      expect(content).toContain('不使用难以辨认的艺术字体');
      expect(content).toContain('保证文字清晰、完整、可读');
      // 反 AI 味：非居中构图 + 不完美细节 + 不重复描述媒介质感
      expect(content).toContain('非居中构图');
      expect(content).toContain('自然克制');
      expect(content).toContain('不为了凑数量强行添加');
      expect(content).toContain('不得重复描述全局画风');
      // 不许把内部分析写进输出
      expect(content).toContain('代码块外不得出现任何文字');
    }
  });

  it('资产提取格式说明：字段行结构与解析器对齐', () => {
    const spec = outputFormatSpec('extract');
    expect(spec).toContain('人物 / 场景 / 道具');
    expect(spec).toContain('只输出**一个 JSON 对象**');
    expect(spec).toContain('状态名 / 状态标签');
    expect(spec).not.toContain('{{章节原文}}');
    expect(spec).not.toContain('{{原文分析}}');
    const recommended = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    // 输入两段各一次（2026-11-26：章节原文 / 原文分析不再是提取输入）
    expect(recommended.match(/\{\{漫画剧本\}\}/g)?.length).toBe(1);
    expect(recommended.match(/\{\{已有资产\}\}/g)?.length).toBe(1);
    expect(recommended).not.toContain('{{章节原文}}');
    expect(recommended).not.toContain('{{原文分析}}');
    expect(recommended).not.toContain('【章节原文】');
    expect(recommended).not.toContain('【原文分析】');
    // 人物资产级 8 个字段行——正文与格式段两处同源
    for (const field of ['性别年龄', '身高体型', '脸型', '眉眼', '鼻唇', '皮肤头发', '标志', '面部张力']) {
      expect(recommended, `人物字段缺失：${field}`).toContain(field);
      expect(spec, `格式段缺人物字段：${field}`).toContain(field);
    }
    // 状态级服装 14 键，写成单行「键=值｜键=值」
    for (const key of ['廓形', '腰线', '长短', '外套', '上装', '下装', '鞋袜', '结构', '配色', '材质', '纹样', '磨损', '妆造', '局部']) {
      expect(spec, `服装键缺失：${key}`).toContain(key);
    }
    expect(spec).toContain('服装 对象');
    expect(spec).toContain('14 键');
    // 场景 8 行 / 道具 6 行
    for (const field of ['时代地域', '空间类型', '尺度', '结构原点', '固定物件', '光线', '痕迹']) {
      expect(recommended, `场景字段缺失：${field}`).toContain(field);
    }
    for (const field of ['用途', '轮廓各面', '材质光泽', '结构细节', '当前状态']) {
      expect(recommended, `道具字段缺失：${field}`).toContain(field);
    }
    // 不再产出散文「描述」段（这是提示词冗余的源头）
    expect(spec).toContain('不要输出「描述」「气质」「身份」这类散文键');
    expect(recommended).toContain('不要写「描述」这类散文键');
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
    expect(spec).toContain('人物可有多个状态');
    expect(spec).toContain('全章默认');
    // 上一版「三类资产都拆」的口径必须归零
    expect(recommended).not.toContain('三类资产都要主动找状态');
    expect(recommended).not.toContain('场景必拆');
    expect(recommended).not.toContain('道具必拆');
    expect(spec).not.toContain('人物、场景、道具都可以有多个视觉状态');
  });

  // 2026-11-09：提取筛选从「剧情重要性」改为「复用预期」——钥匙与台灯是反例
  // 2026-11-26：提取输入收敛为剧本（一行 = 一个分镜），原文与分析退出
  it('资产筛选：实体由提取环节自己从剧本识别，输入不含原文与分析', () => {
    const analysis = RECOMMENDED_TEMPLATES.analysis?.content ?? '';
    const extract = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    // 分析层不产出任何实体清单与复用标注（它已不是提取输入，但仍不得越界）
    expect(analysis).not.toContain('复用预期');
    expect(analysis).not.toContain('固定视觉形象');
    // 提取层只吃剧本，且把「一行 = 一个分镜」写死在输入规则里
    expect(extract).toContain('本次唯一的内容输入是【漫画剧本】');
    expect(extract).toContain('本章不提供章节原文、也不提供原文分析');
    expect(extract).toContain('剧本一行 = 一个分镜页');
    expect(extract).toContain('第 1 个非空行就是分镜 1');
    // 2026-12-08 出处对位下线：模板与返回格式都不再要求「出处 / 分镜号」
    expect(extract).not.toContain('出处规则');
    expect(extract).not.toContain('行号直接抄');
    expect(outputFormatSpec('extract')).not.toContain('出处');
    expect(outputFormatSpec('extract')).toContain('剧情锚点');
    // 三条判据取代「看分析标的复用预期」
    expect(extract).toContain('会不会被认出来');
    expect(extract).toContain('会不会再次出现');
    expect(extract).toContain('会不会脱离人物单独出图');
    // 两个反例 + 不建的实体根本不输出（解析器只认 # 与 ##）
    expect(extract).toContain('一把钥匙');
    expect(extract).toContain('书桌上的旧台灯');
    expect(extract).toContain('**根本不输出**');
    // 重要性语义与解析值域对齐
    expect(extract).toContain('"主要"＝必建');
    expect(extract).toContain('"次要"＝按需');
    expect(outputFormatSpec('extract')).toContain('不建的实体');
  });

  // 2026-10-23：人物特征字段化——辨识度靠取值约束，不靠堆维度数量
  it('资产提取模板：人物字段化，气质并入面部张力', () => {
    const recommended = RECOMMENDED_TEMPLATES.extract?.content ?? '';
    // 8 行固定字段、每个 ≤20 字
    expect(recommended).toContain('只输出下面 8 个字段键');
    expect(recommended).toContain('每个字段值不超过 20 字');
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
  // 2026-10-07：全章「台词 + 旁白」要能连读成一条故事线（叙事连贯）
  // 2026-12-09：精简版把「连打页/气泡字数」压成硬条款，语义不变。
  it('画面描述模板：多格页节奏与气泡字数收敛（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 多格页走悬浮散格/多格连打，不排等宽窄条
      expect(content).toContain('悬浮散格');
      expect(content).toContain('多格连打');
      expect(content).toContain('等宽窄条阵列');
      // 气泡字数与数量：8~12 字为常规参考，超出优先调分镜
      expect(content).toContain('8~12 字为**常规参考**');
      expect(content).toContain('每格常规 ≤3 个气泡');
      expect(content).toContain('气泡总面积常规 ≤该格面积三分之一');
    }
  });

  it('画面描述模板：本格无文字的终止符统一为「文字元素：无」（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content).not.toContain('写「无文字」');
      expect(content).toContain('文字元素：无');
      // 正文与输出项必须写同一个 token
      for (const dead of ['文字气泡：无', '本格没有文字的写', '页面结构：']) {
        expect(content, `${type} 仍残留旧 token：${dead}`).not.toContain(dead);
      }
      expect(content).toContain('表现元素：');
      expect(content).toContain('表现元素与音效');
    }
  });

  // 2026-12-09：版式声明可还原 / 阅读顺序 / 文字边界 / 内容边界（精简版口径）
  it('画面描述模板：版式声明可还原、阅读顺序、文字边界与内容边界（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 版式声明必须能还原成版面，不能只写结构名
      expect(content).toContain('必须能够根据文字直接还原页面排版');
      expect(content).toContain('以本词表为**命名参照**');
      expect(content).toContain('只丢一个结构名不写布局，等于没设计');
      // 阅读顺序声明
      expect(content).toContain('阅读顺序自上而下、自左而右，必须写明');
      // 视线方向决定气泡顺序
      expect(content).toContain('位置按人物视线与阅读顺序安排');
      // 文字边界：唯一允许的文字 + 禁止编号/水印
      expect(content).toContain('画面中允许出现的文字包括');
      expect(content).toContain('编号、图注');
      expect(content).toContain('水印');
      // 内容边界：允许补背景与群众，禁止补剧情角色
      expect(content).toContain('内容边界');
      expect(content).toContain('新的剧情角色');
      expect(content).toContain('新的剧情事件');
      // 正向写法：不写抽象情绪词
      expect(content).toContain('不写「在交流」「很生气」这类画不出来的概括');
    }
  });

  // 漫画排版（不规则分栏）+ 气泡形状与放置规则 + 情绪背景
  it('画面描述模板：不规则版面、气泡形状与放置规则、情绪背景（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 版面段：输出形状
      expect(content).toContain('漫画版面：');
      expect(content).toContain('表现元素：');
      expect(content).toContain('文字元素：');
      // 结构名与分栏
      expect(content).toContain('左右分栏');
      expect(content).toContain('跨栏主格');
      expect(content).toContain('悬浮散格');
      expect(content).toContain('分栏（7:3');
      // 气泡形状承载情绪：按类型选形状
      expect(content).toContain('椭圆气泡');
      expect(content).toContain('云朵或波浪边气泡');
      expect(content).toContain('方角框');
      // 放置规则（数量 / 面积 / 避让）
      expect(content).toContain('每格常规 ≤3 个气泡');
      expect(content).toContain('气泡总面积常规 ≤该格面积三分之一');
      expect(content).toContain('不遮挡脸部');
      // 情绪背景只落在情绪焦点格
      expect(content).toContain('情绪背景只允许出现在情绪焦点格');
      expect(content).toContain('表现元素：');
      expect(content).toContain('连续气泡组');
      // 结构名必须能对到词表；相邻页避免同构
      expect(content).toContain('分格结构词表');
      expect(content).toContain('相邻两页避免完全相同的版面结构');
    }
  });

  // 2026-12-11：六项漫画语言补强——心理归内心气泡、连体气泡、版面多思路、
  // 表现性背景、网点类表现元素、语气词艺术字；每个区块都要求「示例不是菜单」。
  it('画面描述模板：心理归气泡、连体气泡、版面多思路、表现性背景、网点、语气词（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 1) 旁白不讲心理，心理用内心气泡
      expect(content, type).toContain('心理旁白是例外，不是默认');
      expect(content, type).toContain('旁白框一般不讲人物心里怎么想');
      // 2) 同格同人连续说话 → 连体气泡、一条气尾
      expect(content, type).toContain('连体气泡');
      expect(content, type).toContain('同一格、同一个人、连着说几句');
      expect(content, type).toContain('共用**一条**气尾');
      // 3) 版面：同格数至少四种思路 + 特写插入
      expect(content, type).toContain('同一格数至少要有四种思路');
      for (const idea of ['常规排布', '主从排布', '悬浮散格', '特写插入']) {
        expect(content, `${type} 缺少排版思路：${idea}`).toContain(idea);
      }
      expect(content, type).toContain('特写小格是版面的重音');
      // 4) 表现性背景（非场景）
      expect(content, type).toContain('表现性背景');
      for (const bg of ['纯色或双色平涂', '网点与半调网点', '细线网格', '几何色块分割', '回忆边框']) {
        expect(content, `${type} 缺少表现性背景：${bg}`).toContain(bg);
      }
      // 5) 网点类表现元素
      expect(content, type).toContain('网点与质感');
      expect(content, type).toContain('半调网点');
      // 6) 语气词当音效
      expect(content, type).toContain('语气词也是音效');
      expect(content, type).toContain('可以**代替一条对白或一条旁白**');
      // 每块都要有「示例不是菜单」的授权句
      expect(content, type).toContain('以上只是命名参照，不是可选菜单');
      expect(content, type).toContain('以上只是示例，不是清单');
      expect(content, type).toContain('以上只是示例，不是菜单');
    }
  });

  // 用户否决「条带连打」（等占比窄条格沿同一条页边平铺），改为悬浮散格
  it('版面模板：多格页走悬浮散格，不再排等宽窄条阵列（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, `${type} 仍残留条带式排布描述`).not.toContain('沿动作方向依次递进');
      expect(content, `${type} 未带上悬浮散格规则`).toContain('悬浮散格');
      expect(content).toContain('单格宽度可为页宽的 55%～85%');
      expect(content).toContain('满宽格与偏窄格交替');
      expect(content).toContain('每格水平起点不同');
      expect(content).toContain('POV、物件特写与反应格优先做成偏窄的悬浮格');
    }
  });

  // 用户实报：产出里出现「用一条极淡的细引导线穿过人群」——漫画里没有画在画面上的引导线
  it('版面模板：不画引导线／指示线／视线连线（两份同源，旧措辞归零）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, `${type} 缺少「不画引导线」规则`).toContain('引导线、指示线、指向箭头');
      expect(content).toContain('视线连线');
      expect(content, `${type} 仍残留旧措辞`).not.toContain('可用一条细引导线');
    }
  });

  // 用户实报三件事（画面描述层）：看手机/信件时屏幕与内容同时正面出现；无场景格留空；台词旁白被漏画
  it('画面描述模板：主观视角、背景与群众补全、文字零遗漏（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 主观视角：观看格只画背面/侧缘，内容另占 POV 格
      expect(content, `${type} 未带上主观视角规则`).toContain('主观视角（POV）');
      expect(content).toContain('观看格');
      expect(content).toContain('一格只能有一个明确的观看方向');
      expect(content).toContain('多人分别看不同物件时必须拆格');

      // 背景与群众：没有场景的格必须补，群众用群体词一笔带过
      expect(content, `${type} 未带上背景与群众规则`).toContain('场景背景与群众');
      expect(content).toContain('背景虚化');
      expect(content).toContain('一律使用群体词');
      expect(content).toContain('不给姓名');
      expect(content).toContain('不给面部特写');
      expect(content).not.toContain('不得添加分镜之外的角色、道具或场景元素');

      // 文字零遗漏：一条原文一条记录，落笔前先清点
      expect(content).toContain('每一条原文文字必须落到对应画格的文字元素中');
      expect(content).toContain('提取流程');
      expect(content).not.toContain('不要补写原文没有的细节');
      expect(content).toContain('可辨认文字');
    }
  });
});
