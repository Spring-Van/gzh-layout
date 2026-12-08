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
        expect(template!.content, `${type} 推荐模板缺少 {{${spec.name}}}`).toContain(`{{${spec.name}}}`);
      }
    }
  });
});

describe('画面描述两份模板 · 统一 JSON 输出协议', () => {
  it('十四节是唯一权威：要求 JSON 代码块，不再要求 Markdown 标题行', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('十四、最终输出格式（唯一有效输出协议）');
      expect(content, type).toContain('第一行必须是');
      expect(content, type).toContain('最后一行必须是');
      // 旧协议要求输出 `## 分镜 N` 标题行，与 JSON 冲突；现在必须明令不要
      expect(content, type).toContain('不要输出「## 分镜 N」这类标题行');
      // JSON 合法性（转义、尾随逗号、空数组）
      expect(content, type).toContain('JSON 合法性');
      expect(content, type).toContain('按 JSON 规范转义');
      expect(content, type).toContain('不得有尾随逗号');
      // 文字类型判定（叙述不能一律当旁白）
      expect(content, type).toContain('不要把叙述一股脑塞进旁白框');
      expect(content, type).toContain('转成画面内容');
      // 屏幕文字与组编号
      expect(content, type).toContain('屏幕文字与物件文字');
      expect(content, type).toContain('连续气泡组D01');
      expect(content, type).toContain('连续旁白组N01');
      // 9 格及以上也有布局依据
      expect(content, type).toContain('9 格及以上');
    }
  });

  it('整章根对象是「分镜」数组，逐镜是单镜对象', () => {
    expect(RECOMMENDED_TEMPLATES['panel-prompt-chapter']!.content).toContain('"分镜": [');
    const single = RECOMMENDED_TEMPLATES['panel-prompt']!.content;
    expect(single).toContain('"分镜序号": 1');
    expect(single).not.toContain('"分镜": [');
  });

  // 2026-12-08：旁白不能只是「把原文剩下的句子搬进框」——
  // 用户实报「旁白零散、画面看不懂」，给出的是「内容分类 → 六类旁白 → 不重复表 → 提取流程 → 比例留白」这套口径。
  it('画面描述模板：内容按五类处理，旁白按六类补齐（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 四层结构总纲：画面 + 对白 + 旁白 + 音效
      expect(content, type).toContain('画面描述 + 人物对白 + 旁白 + 音效');
      // 小说内容 → 漫画处理的对照表（动作/对话/内心/时空/画不出的信息）
      expect(content, type).toContain('小说原文的内容');
      expect(content, type).toContain('能当作人物自己的话读的 → 内心气泡');
      expect(content, type).toContain('场景／时间旁白');
      // 六类旁白齐全，每类都带例子与使用时机
      expect(content, type).toContain('旁白只有六类');
      for (const category of ['时间地点旁白', '叙事旁白', '心理旁白', '背景说明旁白', '情绪渲染旁白', '悬念伏笔旁白']) {
        expect(content, `${type} 缺少旁白类别：${category}`).toContain(category);
      }
      expect(content, type).toContain('背景不要一次倒完');
      expect(content, type).toContain('只允许写原文已有的悬念');
    }
  });

  it('画面描述模板：给出「不要用旁白重复」对照表与好坏改写例子（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('哪些内容不要再用旁白重复');
      expect(content, type).toContain('画面已经表达的');
      expect(content, type).toContain('人物正在哭');
      expect(content, type).toContain('他拔出了手中的剑');
      expect(content, type).toContain('他受了很重的伤，已经站不起来');
      expect(content, type).toContain('只差一步……我就能救下她了');
      // 旁白漏写的禁区（复述画面/抒情/拍摄说明/预告后文）
      expect(content, type).toContain('旁白不写');
      expect(content, type).toContain('不写纯抒情与作者评论');
    }
  });

  it('画面描述模板：旁白提取流程五步 + 图读／串页验收（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('旁白提取流程');
      for (const step of ['提取剧情核心', '拆成画面', '找画不出来的', '转成旁白', '检查重复']) {
        expect(content, `${type} 缺少流程步骤：${step}`).toContain(step);
      }
      expect(content, type).toContain('图读测试');
      expect(content, type).toContain('串页测试');
      // 完整例子：小说原文 → 四格转化（动作画掉、旁白只补时间/心理/悬念）
      expect(content, type).toContain('一个完整例子：同一段小说的四格转化');
      expect(content, type).toContain('四格里只有三格带文字');
    }
  });

  it('画面描述模板：旁白分量、留白与指代自足（防零散，两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 比例与数量：不是每格都要旁白
      expect(content, type).toContain('不是每格都要旁白');
      expect(content, type).toContain('60%～70%');
      expect(content, type).toContain('每格旁白 0～2 条');
      expect(content, type).toContain('有旁白的格不超过一半');
      // 该留白的地方一条都不写
      expect(content, type).toContain('该留白的地方一条都不写');
      expect(content, type).toContain('不要提前把包袱说破');
      // 自足与补写边界
      expect(content, type).toContain('不得连续三条都用代词');
      expect(content, type).toContain('时间、地点发生移动时，旁白必须给出锚点');
      expect(content, type).toContain('可以补写');
      expect(content, type).toContain('不能编');
      expect(content, type).toContain('不得新增人物、事件、冲突、结果、伏笔');
      expect(content, type).toContain('原文没写的，一个字都不许加');
      // 补写旁白在输出格式里的写法（不加「补写」标记）
      expect(content, type).toContain('补写的旁白');
    }
  });

  it('画面描述模板：原文文字按类型分账——台词逐字、叙述可压缩（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('按类型分开算账');
      expect(content, type).toContain('逐字保留');
      expect(content, type).toContain('可压缩改写');
      expect(content, type).toContain('不得删掉其中的事实、因果、人物称呼与关键信息');
    }
  });

  // 2026-12-08：用户要求「示例不是菜单」——镜头/表现元素/音效可以按场景自己构思。
  it('画面描述模板：明说示例不是菜单，镜头／表现元素／音效可自创（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('示例不是菜单');
      expect(content, type).toContain('不是候选清单');
      // 三段自创授权都要在：镜头角度、表现元素、音效
      expect(content, type).toContain('以上是**常用角度，不是全部**');
      expect(content, type).toContain('是「表现语言示例 + 判断依据」，不是可选菜单');
      expect(content, type).toContain('这是示例，不是音效库');
      // 自创的成立条件（有依据/可绘制/有叙事作用/不越权）
      expect(content, type).toContain('有依据');
      expect(content, type).toContain('可绘制');
      expect(content, type).toContain('有叙事作用');
      expect(content, type).toContain('不越权');
      // 结构名同样允许组合，但不能只丢名字
      expect(content, type).toContain('结构名以本词表为**命名参照**');
    }
  });

  // 2026-12-08：内容类「输出前自检」对单次生成基本无效（没有修订预算，模型只会盖章），
  // 删掉 7 组 60 条清单，只保留 5 条格式级硬校验。
  it('画面描述模板：自检只保留格式级硬校验，内容清单删除（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, type).toContain('输出前硬校验（只查格式，不查内容）');
      // 旧的内容自查清单必须整段下线
      expect(content, type).not.toContain('输出前内部审核清单');
      expect(content, type).not.toContain('A. 剧情与文字');
      expect(content, type).not.toContain('G. 连续性与悬念');
      expect(content, type).not.toContain('以下检查只在内部执行');
      // 5 条格式项（抽查会真正导致返工的两条）
      expect(content, type).toContain('能被标准 JSON 解析器解析');
      expect(content, type).toContain('每格五个项目齐全');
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
      expect(RECOMMENDED_TEMPLATES[type]!.content).toContain('十四、最终输出格式（唯一有效输出协议）');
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
      const format = outputFormatSpec(type);
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content).toContain('纯画面内容');
      expect(content).toContain('不要输出资产参考图清单、图号、共用属性');
      expect(RECOMMENDED_TEMPLATES[type]!.content).not.toContain('{{参考图清单}}');
      expect(RECOMMENDED_TEMPLATES[type]!.content).not.toContain('{{全章参考图清单}}');
    }
  });

  it('画面描述模板内嵌漫画规则库与气泡规范（写模板正文，用户可改）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 规则库：结构词表 / 景别占比 / 景深 / 视角轴线 / 光线 / 连续性
      expect(content).toContain('分格结构词表');
      expect(content).toContain('人物可见高度约占画格高度的 40%～60%');
      expect(content).toContain('默认采用浅景深');
      expect(content).toContain('视角轴线');
      expect(content).toContain('光源方向');
      expect(content).toContain('人物连续性');
      // 气泡规范：画外音的气尾不得指向画面内人物
      expect(content).toContain('文字元素与气泡设计');
      expect(content).toContain('气尾');
      expect(content).toContain('气尾不得指向当前格中的任何人物');
      expect(content).toContain('旁白框');
      // 人物外观交给参考图；只用剧本里的称呼指代
      expect(content).toContain('不得重复描写人物固定的外貌、发型、服装、配饰与颜色');
      expect(content).toContain('人物一律使用剧本中的姓名或称谓指代');
      // 表现元素：拟声词艺术字 / 速度线 / 情绪符号 / 网点 / 情绪背景
      expect(content).toContain('漫画表现元素与音效设计');
      expect(content).toContain('拟声词');
      expect(content).toContain('速度线');
      expect(content).toContain('情绪符号');
      expect(content).toContain('留白');
      // 拟声词属于画面艺术字，不进气泡
      expect(content).toContain('手绘艺术字');
      // 页面结构与逐格要素齐全要求
      expect(content).toContain('页面结构');
      expect(content).toContain('每格必须能独立理解');
      // 输出协议：气泡层是画面的一部分（不再禁止写台词）
      const format = outputFormatSpec(type);
      expect(content).toContain('气泡');
      expect(content).toContain('漫画版面：');
      expect(content).toContain('表现元素');
      expect(content).toContain('文字元素：');
      expect(content).not.toContain('不要写对白或旁白');
      expect(content).not.toContain('不写对白与旁白');
    }
  });

  // 2026-12-02：剧本环节从「零改写切分」改为「先改编、再切分」——
  // 允许按原文分析的改编策略改写，但必须贴合原文意思（可改怎么讲，不可改讲了什么）。
  it('剧本模板：先改编再切分，且改编边界写清「可改什么／禁改什么」', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    // 任务目标是两步：改编 + 切分
    expect(content).toContain('先按改编策略改写，再做语义划分');
    expect(content).toContain('一个语义单元 = 一个画面 = 一张图');
    expect(content).toContain('按照语义完整性划分');
    expect(content).toContain('不要机械地按照句号、逗号、问号或感叹号切分');

    // 允许的改编：六类，逐条落进模板
    for (const allowed of ['敏感词替换', '开头切入点', '叙事顺序', '措辞改写', '压缩冗余', '补充衔接']) {
      expect(content, `缺少允许项：${allowed}`).toContain(allowed);
    }
    // 禁止的改编：可改怎么讲，不可改讲了什么
    expect(content).toContain('不得改变人物关系、身份、立场、动机');
    expect(content).toContain('不得改变事件的结果与因果');
    expect(content).toContain('不得新增原文没有的人物、事件、关键道具、关键地点');
    expect(content).toContain('不得删除剧情点、对白、关键动作');
    expect(content).toContain('不得把旁白改成对白');
    expect(content).toContain('不得跨章取材');
    // 冲突时的优先级：三项不可让
    expect(content).toContain('人物关系、事件结果、对白内容');

    // 旧编剧协议必须彻底下线，否则模型会继续写场景与九模块
    for (const stale of ['九模块', '## 场景 S01', '改编备注', '开场与收尾', '章末钩子', '人物对白：角色名']) {
      expect(content, `旧编剧协议残留：${stale}`).not.toContain(stale);
    }

    // 两个输入变量都要落成占位符
    expect(content).toContain('{{章节原文}}');
    expect(content).toContain('{{原文分析}}');
  });

  it('剧本模板：同情景连续对话合并成一行，且有单章 100 行上限', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    // 三同判据 + 不一句一行 + 连续问答正例
    expect(content).toContain('同一空间');
    expect(content).toContain('同一段时间');
    expect(content).toContain('话题没有转向新事件');
    expect(content).toContain('不要一句一行');
    expect(content).toContain('你原谅你前任了吗？');
    // 拿不准时的倾向（拆错代价更大）
    expect(content).toContain('合并优于拆分');
    // 单行轮次上限
    expect(content).toContain('不超过 6 轮');

    // 100 行硬上限 + 合并优先级 + 不许为此删剧情
    expect(content).toContain('本章剧本最多 100 行');
    expect(content).toContain('按下面的顺序合并');
    expect(content).toContain('合并优先于删除');
    // 自检里也要数行数
    expect(content).toContain('总行数是否 ≤ 100');

    // 行尾续行符必须明令禁止（有些模型按 Markdown 硬换行输出反斜杠，复制粘贴才暴露）
    expect(content).toContain('行尾不写续行符');
    expect(content).toContain('换行只靠真正的回车');
    expect(outputFormatSpec('script')).toContain('行尾不得出现续行符');
  });

  it('剧本格式段：一行一个语义单元、纯文本、零装饰', () => {
    const format = outputFormatSpec('script');
    expect(format).toContain('纯文本');
    expect(format).toContain('每个语义单元独占一行');
    expect(format).toContain('不添加序号、编号、项目符号');
    expect(format).toContain('可以按【原文分析】的改编策略改写');
    expect(format).toContain('必须贴合原文意思');
    // 不能再追加任何 Markdown / 表格结构要求
    expect(format).not.toContain('## ');
    expect(format).not.toContain('### ');
    expect(format).not.toContain('| 编号 |');
  });

  it('剧本模板：正文与格式段同源，输出口径不冲突', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;
    const format = outputFormatSpec('script');
    // 两处都必须要求「一行一个语义单元」
    expect(content).toContain('每个语义单元独占一行');
    expect(format).toContain('每个语义单元独占一行');
    // 两处都必须禁止编号与解释
    expect(content).toContain('不添加序号、编号或项目符号');
    expect(content).toContain('不解释为什么这么切');
    expect(format).toContain('不添加序号、编号、项目符号');
    expect(format).toContain('不解释为什么这么切');
    // 自媒体开头/结尾在正文与格式段都要出现（少一处模型就会漏执行）
    expect(content).toContain('第一行就是钩子');
    expect(content).toContain('结尾必须留人');
    expect(format).toContain('第一行就是钩子');
  });

  // 2026-12-08：剧本模板按「小说漫画改编与语义分镜」重写——
  // 补上自媒体开头/结尾硬规则，并把「算行数」从切完再数改成先规划再压缩。
  it('剧本模板：自媒体开头钩子与结尾留人写成硬规则', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    // 开头：第一行就要钩子，且明确禁止铺垫式起手
    expect(content).toContain('第一行就是钩子');
    for (const hook of ['冲突', '异常', '悬念', '强动作', '反常信息', '炸裂的对白']) {
      expect(content, `钩子类型缺失：${hook}`).toContain(hook);
    }
    expect(content).toContain('不许**用天气');
    // 可以前置，但只能取本章内容，读者仍能还原顺序
    expect(content).toContain('只能取本章内容');
    expect(content).toContain('仍须能还原原事件顺序');
    // 结尾：留人 + 禁止总结/抒情/把话说满
    expect(content).toContain('结尾必须留人');
    expect(content).toContain('未解答的问题');
    expect(content).toContain('悬置的决定');
    expect(content).toContain('不许**总结');
    expect(content).toContain('不许抒情');
    // 节奏密度与「平章不许造爆点」
    expect(content).toContain('前 1/10 行内必须出现第一个爆点');
    expect(content).toContain('每 10~15 行至少一次小钩子');
    expect(content).toContain('不得新增事件、冲突或台词');
  });

  it('剧本模板：先通读、再规划行数、最后切分，并把 100 行拆成规划与压缩两级', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    // 三阶段顺序（先通读，不许边读边切）
    expect(content).toContain('通读全章');
    expect(content).toContain('全章规划');
    expect(content).toContain('禁止一边读第一段一边改写切分');
    // 规划目标 90~95、上限 100；规划阶段就控量
    expect(content).toContain('90~95 行');
    expect(content).toContain('本章剧本最多 100 行');
    expect(content).toContain('规划阶段就控量');
    expect(content).toContain('不要平均分配每个自然段或每个场景的行数');
    // 六级压缩优先级齐全
    expect(content).toContain('按下面的顺序合并');
    for (const priority of ['同场景连续对话', '同一个动作过程及其直接结果', '人物动作、反应与对应旁白', '连续的心理活动与情绪描写', '背景信息、环境描写与人物状态', '重新检查整个场景']) {
      expect(content, `压缩优先级缺失：${priority}`).toContain(priority);
    }
    // 压不下来照实输出、不删剧情
    expect(content).toContain('合并优先于删除');
    expect(content).toContain('可以超过 100 行');
  });

  it('剧本模板：禁止新增与改编无关的内容（时间跳/旁白解说/镜头术语/下章预告）', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    expect(content).toContain('不得新增原文没有的时间跳与转场');
    expect(content).toContain('三个月后');
    expect(content).toContain('不得写旁白式解说与作者评论');
    expect(content).toContain('不得写镜头术语');
    expect(content).toContain('下章预告');
    expect(content).toContain('不得为了压行数，把不同时间、不同地点的事件强行拼成一行');
    // 原有底线不因重写而丢
    expect(content).toContain('人物关系、事件结果、对白内容');
    expect(content).toContain('不得跨章取材');
  });

  it('剧本模板：同画面六条判据与必拆十条都落进模板', () => {
    const content = RECOMMENDED_TEMPLATES.script!.content;

    // 能否同图的六条判据
    for (const criterion of ['同一空间', '同一段时间', '画面主体是否一致', '叙事焦点是否一致', '多个对白气泡', '静态画面']) {
      expect(content, `同图判据缺失：${criterion}`).toContain(criterion);
    }
    // 必拆十条（抽查关键几条 + 标题）
    expect(content).toContain('【必须拆分】');
    expect(content).toContain('从现实切换到回忆、梦境或其他叙事时空');
    expect(content).toContain('需要独立画面停顿来呈现重要悬念、反转或情绪爆点');
    // 禁止的切分方式
    expect(content).toContain('【禁止的切分方式】');
    expect(content).toContain('原文一个自然段一行');
  });

  // 2026-11-09：用户反馈分析报告列了太多实体（含"苏梨私人物品：沙发/散放衬衣/发夹…"），
  // 提取环节照着清单填空而不再读原文。分析层收窄成纯剧情三节。
  it('原文分析模板：输出剧情三节 + 改编策略一节，不列人物、场景、道具清单', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    expect(content).toContain('本环节只看剧情，不看画面');
    expect(content).toContain('不列人物／场景／道具清单');
    expect(content).toContain('章节概述：3~5 句话');
    expect(content).toContain('事件与时间线：按发生顺序逐条列出本章事件');
    expect(content).toContain('剧情重点：按戏剧功能归纳本章');
    // 2026-12-08：开头钩子 / 结尾收束按自媒体口径给（剧本环节据此抓开头、留结尾）
    expect(content).toContain('按**自媒体口径**判断');
    expect(content).toContain('最后一屏必须留下一个未解答的问题');
    expect(content).toContain('不写总结、不写抒情、不把话说满');
    // 旧的实体与视觉小节必须全部下线，否则提取环节又会照着清单填空
    for (const stale of [
      '- 人物：', '- 场景：', '- 道具：', '- 关键对白：', '- 可入画的视觉信息：',
      '- 画面硬约束：', '- 原文未交代：', '- 原著必须保留：', '复用预期', '固定视觉形象',
    ]) {
      expect(content, `旧的实体/视觉小节残留：${stale}`).not.toContain(stale);
    }
    // 格式段必须同步成四节，并显式禁止实体清单
    const format = outputFormatSpec('analysis');
    expect(format).toContain('## 章节概述');
    expect(format).toContain('## 事件与时间线');
    expect(format).toContain('## 剧情重点');
    expect(format).toContain('## 改编策略');
    expect(format).toContain('小节只有四个');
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
    expect(content).toContain('本环节不产出剧本');
    expect(content).toContain('必须给出改编策略');
    expect(content).toContain('单标「存疑」');
    expect(content).toContain('出处标注只要求在「伏笔」与标了「存疑」的条目上');
    expect(content).toContain('全篇总长控制在原文篇幅的四成以内');
    expect(outputFormatSpec('analysis')).not.toContain('## 世界观与画面硬规则');
  });

  it('原文分析模板：正文小节与格式段清单一致（四节）', () => {
    const content = RECOMMENDED_TEMPLATES.analysis!.content;
    const format = outputFormatSpec('analysis');
    const sections = ['章节概述', '事件与时间线', '剧情重点', '改编策略'];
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

  // 2026-05 用户定调：分镜只到「页」，切格下移给画面描述层
  // 上游 novel-to-manga 对照补齐（2026-10-05）：动态版式 + 文字铁律 + 反 AI 味 + 页尾钩子
  it('画面描述模板：动态版式、文字铁律、反 AI 味与页尾钩子（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 动态版式硬性：禁整齐 2×2 / 大小差 / 错位 / 出血稀缺
      expect(content).toContain('禁止整齐的等宽等高方格阵列');
      expect(content).toContain('4%～8%');
      expect(content).toContain('满版出血');
      expect(content).toContain('单格满版和满版出血属于稀缺版式');
      // 页尾钩子（条漫「继续往下滑」）——靠构图而非改台词
      expect(content).toContain('页尾钩子');
      expect(content).toContain('不要强行制造悬念');
      expect(content).toContain('钩子必须基于原文既有剧情，不得擅自添加新事件或角色');
      // 章末页强化（本章最后一镜是追更/付费卡点，比普通页高一档）
      expect(content).toContain('章末页面');
      expect(content).toContain('章末页的最后 1～2 格必须采用全章最高一级的悬念表现');
      expect(content).toContain('严格禁止用事件完成、人物收尾、结论揭示或普通环境空镜作为章末收尾');
      expect(content).toContain('不得擅自创造原文不存在的反转');
      // 跨镜延续时首格重复定位
      expect(content).toContain('第一格必须重新交代必要的空间定位信息');
      // 文字铁律：单泡字数 / 手写感笔迹 / 可读优先
      expect(content).toContain('每个气泡尽量控制在 8～12 个汉字左右');
      expect(content).toContain('自然手写感笔迹');
      expect(content).toContain('不使用难以辨认的艺术字体');
      expect(content).toContain('保证文字清晰、完整、可读');
      // 反 AI 味：非居中构图 + 不完美细节 + 不重复描述媒介质感（那是共用属性块的职责）
      expect(content).toContain('非居中构图');
      expect(content).toContain('自然、克制');
      expect(content).toContain('不得为了凑数量强行添加');
      expect(content).toContain('肩线不对称');
      expect(content).toContain('不得重复描述全局画风、参考图信息与媒介质感');
      // 不许把内部分析写进输出：这条现在写在模板正文的十四节里
      expect(content).toContain('代码块外不得出现任何文字、解释、前言、结语或其他内容');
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
  // 2026-11-29：画面描述两份模板换成用户整理的《专业漫画分镜画面描述提示词》——
  // 连打页节奏排布与气泡字数收敛（两份同源）
  it('画面描述模板：连打页节奏排布与气泡字数收敛（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 连打页走悬浮散格：格子尺寸与水平位置逐格变化，冲击格放大
      expect(content).toContain('5 格以上的非动作连续页面，优先采用悬浮散格');
      expect(content).toContain('设置明显更大的冲击格');
      expect(content).toContain('拼成整齐的瓷砖阵列');
      expect(content).toContain('不要连续三格使用相同宽度');
      // 格数 ≥5 时逐格声明阅读顺序
      expect(content).toContain('5 格以上必须额外写明');
      expect(content).toContain('阅读顺序按第1格→第2格→第3格');
      // 气泡字数与数量收敛：单泡 8～12 字、每格最多 3 个、面积不超三分之一
      expect(content).toContain('每个气泡尽量控制在 8～12 个汉字左右');
      expect(content).toContain('每格最多 3 个气泡');
      expect(content).toContain('气泡总面积不得超过该格面积的三分之一');
    }
  });

  // 本格无文字的终止符统一为「文字元素：无」（两份同源）
  it('画面描述模板：本格无文字的终止符统一为「文字元素：无」（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      const spec = outputFormatSpec(type);
      expect(content).not.toContain('写「无文字」');
      expect(content).toContain('文字元素：无');
      // 正文与格式段必须写同一个 token
      expect(content).toContain('文字元素：无');
      // 旧 token 必须归零（两份模板都不许残留）
      for (const dead of ['文字气泡：无', '本格没有文字的写', '页面结构：']) {
        expect(content, `${type} 仍残留旧 token：${dead}`).not.toContain(dead);
      }
      // 正文与格式段必须写同一个 token（节标题 ↔ 输出行标签）
      expect(content).toContain('表现元素：');
      expect(content).toContain('漫画表现元素与音效设计');
      expect(content).toContain('表现元素：');
      // 格式段：旧 token 全清
      for (const dead of ['文字气泡：无', '页面结构：']) {
        expect(spec, `${type} 格式段仍残留旧 token：${dead}`).not.toContain(dead);
      }
    }
  });

  // 2026-10-05 二轮收敛：版式声明具体化 / 阅读顺序 / 文字边界 / 内容边界 / 正向写法（画面描述层）
  it('画面描述模板：版式声明具体化、阅读顺序、文字边界、内容边界与正向写法（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 版式声明必须能还原成版面，不能只写结构名
      expect(content).toContain('必须能够根据文字直接还原页面排版');
      // 结构名是命名参照（2026-12-08 起允许组合/微调），但必须同时写清布局
      expect(content).toContain('结构名以本词表为**命名参照**');
      expect(content).toContain('只丢一个结构名不写布局，等于没设计');
      // 阅读顺序声明（不规则布局必须写）
      expect(content).toContain('阅读顺序必须清楚');
      expect(content).toContain('阅读顺序：自上而下、自左而右');
      // 视线方向决定气泡顺序
      expect(content).toContain('人物视线方向决定气泡的摆放顺序');
      // 文字边界：唯一允许的文字 + 禁止编号/水印
      expect(content).toContain('文字元素与气泡设计');
      expect(content).toContain('画面中允许出现的文字包括');
      expect(content).toContain('格子编号、画面编号、图注');
      expect(content).toContain('水印、签名、作者名、页码');
      // 内容边界：允许补背景与群众，禁止补剧情角色
      expect(content).toContain('内容边界与禁止项');
      expect(content).toContain('新的剧情角色');
      expect(content).toContain('新的剧情事件');
      // 正向写法：少负面清单、不写抽象情绪词
      expect(content).toContain('每格最多保留一条真正必要的负面限制');
      expect(content).toContain('正向画面描述');
      expect(content).toContain('无法直接绘制的抽象描述');
      expect(content).toContain('「正在交流」「正在思考」「很生气」');
      // 格式段同步：版面 + 阅读顺序 + 文字边界
      const format = outputFormatSpec(type);
      expect(content).toContain('阅读顺序：自上而下、自左而右');
      expect(content).toContain('不得出现任何可辨认文字');
      expect(content).toContain('不得出现任何可辨认文字');
    }
  });

  // 漫画排版（不规则分栏）+ 气泡形状与放置规则 + 情绪背景；结构名必须与分镜层词表同名
  it('画面描述模板：不规则版面、气泡形状与放置规则、情绪背景（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      const format = outputFormatSpec(type);
      // 版面段：输出形状
      expect(content).toContain('漫画版面：');
      expect(content).toContain('表现元素：');
      expect(content).toContain('文字元素：');
      // 分栏分组（左栏堆叠 + 右栏一格贯通整栏）
      // 分栏关系写进「漫画版面：」字符串，不再另起栏位层级（JSON 里没有栏位字段）
      expect(content).toContain('分栏关系写进「漫画版面：」这一个字符串里');
      expect(content).toContain('不要另起「左栏分镜');
      expect(content).toContain('格号跨栏连续');
      expect(content).toContain('跨栏主格');
      expect(content).toContain('左右分栏');
      expect(content).toContain('悬浮散格');
      expect(content).not.toContain('条带连打');
      // 版面展开必须交代「哪些格不占满页宽」，且不许写成等宽窄条阵列
      expect(content).toContain('哪些格不占满页宽');
      expect(content).toContain('等宽窄条阵列');
      // 气泡形状承载情绪：按说话方式选形状
      expect(content).toContain('根据文字来源与人物说话方式选择');
      for (const shape of ['锯齿尖角', '虚线边缘', '云朵形', '方角矩形框', '小圆点']) {
        expect(content, `气泡形态缺失：${shape}`).toContain(shape);
      }
      // 放置规则（顺序 / 避让 / 溢出 / 引流）
      expect(content).toContain('从上到下、从左到右');
      expect(content).toContain('每格最多 3 个气泡');
      expect(content).toContain('气泡总面积不得超过该格面积的三分之一');
      expect(content).toContain('不遮挡人物眼睛、面部表情和关键道具');
      expect(content).toContain('气泡和旁白框的位置不固定');
      expect(content).toContain('下一格位于下方时');
      expect(content).toContain('沉默格');
      // 情绪背景
      expect(content).toContain('情绪背景');
      expect(content).toContain('情绪焦点格');
      expect(content).toContain('星形光斑');
      expect(content).toContain('放射状集中线');
      // 情绪背景只能落在情绪焦点格，且必须写进「表现元素」行
      expect(content).toContain('情绪背景只允许出现在情绪焦点格');
      expect(content).toContain('最终在每格的「表现元素」行中明确描述选用的效果');
      // 格式段同步
      expect(content).toContain('文字元素：');
      expect(content).toContain('连续气泡组');
    }
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      expect(RECOMMENDED_TEMPLATES[type]!.content, `${type} 格式段未指向结构词表`).toContain('结构词表');
    }
    // 排版要有变化，不能再通篇同样的格子（这条约束留在排版执行者身上）
    // 结构名不再「全章最多两次」（会逼模型用不合适的版式）：改为相邻页避免完全相同、允许复用
expect(RECOMMENDED_TEMPLATES['panel-prompt']!.content).toContain('相邻两页原则上避免完全相同的版面结构');
expect(RECOMMENDED_TEMPLATES['panel-prompt']!.content).toContain('不得为了追求结构多样性而牺牲视觉叙事');
    expect(RECOMMENDED_TEMPLATES['panel-prompt-chapter']!.content).toContain('相邻两页原则上避免完全相同的版面结构');
  });

  // 用户否决「条带连打」（等占比窄条格沿同一条页边平铺），改为悬浮散格
  it('版面模板：多格页走悬浮散格，不再排等宽窄条阵列（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content, `${type} 仍残留条带式排布描述`).not.toContain('沿动作方向依次递进');
      // 悬浮散格专项规则写进模板正文（不再插入常量）
      expect(content, `${type} 未带上悬浮散格规则`).toContain('各格作为独立画框浮在页面上');
      expect(content).toContain('单格宽度可以为页面宽度的 55%～85%');
      expect(content).toContain('满宽格与偏窄格交替出现');
      expect(content).toContain('每格水平起点不同');
      expect(content).toContain('POV、物件特写和反应格优先设计成偏窄的悬浮格');
    }
  });

  // 用户实报：产出里出现「用一条极淡的细引导线穿过人群」——漫画里没有画在画面上的引导线
  it('版面模板：不画引导线／指示线／视线连线（两份同源，旧措辞归零）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 禁止项里的硬约束 + 正面替代口径
      expect(content, `${type} 缺少「不画引导线」规则`).toContain('不得出现画在画面上的引导线、指示线、视线连线、指向箭头或路径标记');
      expect(content).toContain('阅读引导必须依靠构图、人物视线、动作方向和气泡位置自然形成');
      // 旧措辞归零
      expect(content, `${type} 仍残留旧措辞`).not.toContain('可用一条细引导线');
    }
  });

  // 用户实报三件事（画面描述层）：看手机/信件时屏幕与内容同时正面出现；无场景格留空；台词旁白被漏画
  it('画面描述模板：主观视角、背景与群众补全、文字零遗漏（两份同源）', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      // 主观视角：观看格只画背面/侧缘，内容另占 POV 格
      expect(content, `${type} 未带上主观视角规则`).toContain('主观视角与 POV 规则');
      expect(content).toContain('手机只画后盖与侧边');
      expect(content).toContain('该格不得出现观看者的脸和上半身');
      expect(content).toContain('一格只能存在一个明确的观看方向');
      expect(content).toContain('多人分别看不同物件时必须拆格');

      // 背景与群众：没有场景的格必须补，群众用群体词一笔带过
      expect(content, `${type} 未带上背景与群众规则`).toContain('场景背景与群众规则');
      expect(content).toContain('禁止使用「背景虚化」「纯色背景」「无背景」「留白」替代背景描述');
      expect(content).toContain('群众用于增加真实环境感，不属于剧情角色');
      expect(content).toContain('一律使用群体词，不给姓名、名号或角色身份');
      expect(content).toContain('不给面部特写');
      // 内容边界同步放开背景与群众；旧口径「不得添加分镜之外的角色」必须归零
      expect(content).not.toContain('不得添加分镜之外的角色、道具或场景元素');

      // 文字零遗漏：一条原文一条记录，落笔前先清点
      expect(content).toContain('每一条原文文字必须落到对应画格的文字元素中');
      expect(content).toContain('规划文字与气泡');
      expect(content).toContain('不得输出以上内部分析和审核过程');
      // 允许按情境补背景之后，「不要补写原文没有的细节」不再成立
      expect(content).not.toContain('不要补写原文没有的细节');
      expect(content).toContain('禁止补充');
    }


    // 画面描述格式段（硬约束层）：文字边界
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const content = RECOMMENDED_TEMPLATES[type]!.content;
      expect(content).toContain('文字元素：');
      expect(content).toContain('不得出现任何可辨认文字');
    }
  });
});
