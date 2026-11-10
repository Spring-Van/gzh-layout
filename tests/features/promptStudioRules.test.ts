import { describe, expect, it } from 'vitest';
import {
  ADVICE_SYSTEM_PROMPT,
  APPLY_SYSTEM_PROMPT,
  DEFAULT_GENERATE_RULE,
  buildGenerateSystemPrompt,
  FRAMEWORK_BRIEF,
  FRAMEWORK_TEMPLATE,
  FRAMEWORK_SEGMENTS,
  GUIDANCE_SYSTEM_PROMPT,
  OPTIMIZE_SYSTEM_PROMPT,
  REQUIREMENT_SYSTEM_PROMPT,
  REVIEW_SYSTEM_PROMPT,
  RULES_VERSION,
  SYSTEM_PROMPT,
  THINKING_SYSTEM_PROMPT,
} from '../../src/features/prompt-studio/rules';

/** 产物里的五个二级标题，顺序固定 */
const SECTIONS = ['## 视角', '## 任务', '## 材料', '## 要求', '## 输出'];

/** 规则正文里的口语指代，改产物结构时才需要跟着改 */
const SEGMENT_WORDS = ['视角段', '任务段', '材料段', '要求段', '输出段'];

describe('系统规则：五段结构 + Markdown 标题', () => {
  it('产物结构是一个一级标题加五个二级标题，段名不带方括号', () => {
    for (const section of SECTIONS) {
      expect(SYSTEM_PROMPT).toContain(section);
    }
    expect(SYSTEM_PROMPT).toContain('产物结构：一个一级标题 + 五个二级标题');
    expect(SYSTEM_PROMPT).toContain('第一行是「# 交付物名提示词」');
    expect(SYSTEM_PROMPT).not.toContain('【任务】');
  });

  it('标题不带序号，且标题行不写要求', () => {
    expect(SYSTEM_PROMPT).toContain('标题不带序号');
    expect(SYSTEM_PROMPT).toContain('不写「## 1. 任务」');
    expect(SYSTEM_PROMPT).toContain('不写「## 一、任务」');
    expect(SYSTEM_PROMPT).toContain('标题只负责分节，要求写进段内');
    expect(SYSTEM_PROMPT).toContain('最多到三级');
  });

  it('视角可整段消失，不写占位', () => {
    expect(SYSTEM_PROMPT).toContain('可选，用不上就连标题一起删掉');
  });

  it('不设缺料段：材料缺失默认不处理', () => {
    expect(SYSTEM_PROMPT).toContain('不设「缺料」段');
    expect(SYSTEM_PROMPT).toContain('不预设缺失、不写失败分支');
    expect(SYSTEM_PROMPT).toContain('缺的那部分不进提示词');
    expect(SYSTEM_PROMPT).not.toContain('## 缺料');
  });

  it('先给三条可测指标，并规定取舍顺序', () => {
    expect(SYSTEM_PROMPT).toContain('一次通过率');
    expect(SYSTEM_PROMPT).toContain('可核对性');
    expect(SYSTEM_PROMPT).toContain('可复用性');
    expect(SYSTEM_PROMPT).toContain('按 1 > 2 > 3 取舍');
    expect(SYSTEM_PROMPT).toContain('不按篇幅、段落数或专业感取舍');
  });

  it('动笔前先判形态，并把两种写法讲清', () => {
    expect(SYSTEM_PROMPT).toContain('先判形态，再动笔');
    expect(SYSTEM_PROMPT).toContain('每次都不一样的材料');
    expect(SYSTEM_PROMPT).toContain('全文不许出现任何 {{ }}');
    expect(SYSTEM_PROMPT).toContain('每个变量全文只出现一次');
    expect(SYSTEM_PROMPT).toContain('两种形态不能混');
    // 形态判错的具体后果要写出来，否则模型只当成一条风格建议
    expect(SYSTEM_PROMPT).toContain('执行者看到空变量只能反问');
  });

  it('规则只有四种形态，落不进四种的一律不算规则', () => {
    for (const form of ['判据（可对照判断是非）', '分支（条件 → 动作）', '顺序（先做什么、后做什么）', '配额（可统计的上限或比例）']) {
      expect(SYSTEM_PROMPT).toContain(form);
    }
    expect(SYSTEM_PROMPT).toContain('都不是规则，是愿望');
    expect(SYSTEM_PROMPT).toContain('删掉它，执行者的行为会变吗');
    expect(SYSTEM_PROMPT).toContain('能举出违反它的反例吗');
    expect(SYSTEM_PROMPT).toContain('这个动作执行者自己能完成吗');
  });

  it('五段各有合格判据，不是只给段落名', () => {
    expect(SYSTEM_PROMPT).toContain('每段合格判据');
    for (const word of SEGMENT_WORDS) {
      expect(SYSTEM_PROMPT).toContain(word);
    }
    expect(SYSTEM_PROMPT).toContain('删掉它，输出会发散吗');
    expect(SYSTEM_PROMPT).toContain('出现「并且」「同时」说明有两个目标');
    expect(SYSTEM_PROMPT).toContain('形容词不算');
  });

  it('四类禁令句齐全，且追问句给了替代写法', () => {
    for (const ban of ['身份句', '追问句', '空话', '元指令']) {
      expect(SYSTEM_PROMPT).toContain(ban);
    }
    expect(SYSTEM_PROMPT).toContain('你是一位…');
    expect(SYSTEM_PROMPT).toContain('请提供 / 请确认 / 请补充');
    expect(SYSTEM_PROMPT).toContain('默认取值 + 首行标注假设');
    expect(SYSTEM_PROMPT).toContain('加严确认条件不算改法');
  });

  it('关键约束前置：前 3 段内必须能读到要什么、什么算完成', () => {
    expect(SYSTEM_PROMPT).toContain('关键约束前置');
    expect(SYSTEM_PROMPT).toContain('前 3 段之内');
    expect(SYSTEM_PROMPT).toContain('用户是复制粘贴，不是编辑');
  });

  it('变量写法只在这里定义一次，其它阶段只引用', () => {
    expect(SYSTEM_PROMPT).toContain('变量写法（全文唯一口径');
    expect(SYSTEM_PROMPT).toContain('其它阶段只引用、不重新定义');
    expect(SYSTEM_PROMPT).toContain('变量名要自解释');
    expect(SYSTEM_PROMPT).toContain('句内嵌占位符会在替换时冲坏说明句');
    // 变量上方的名称行已随产物改成三级标题
    expect(SYSTEM_PROMPT).toContain('紧挨着的上一行是三级标题写的材料名称');
    expect(DEFAULT_GENERATE_RULE).toContain('变量名自解释');
  });

  it('样板降级为过程工具：不单独成段，只在输出段末尾带短例', () => {
    expect(SYSTEM_PROMPT).toContain('样板是过程工具，不是产物段落');
    expect(SYSTEM_PROMPT).toContain('产物里不单独设示例段');
    expect(SYSTEM_PROMPT).toContain('编一个例子比不给更糟');
  });

  it('多层输出先定决策顺序，避免顺序颠倒后互相矛盾', () => {
    expect(SYSTEM_PROMPT).toContain('多层输出先定顺序');
    expect(SYSTEM_PROMPT).toContain('页 → 格 → 字段');
    expect(SYSTEM_PROMPT).toContain('先 A → 再 B → 最后 C');
    expect(SYSTEM_PROMPT).toContain('只是目录');
  });

  it('冲突裁决顺序固定，且要求写进提示词', () => {
    expect(SYSTEM_PROMPT).toContain('用户已确认的口径 > 可核对 > 可执行 > 简洁 > 完整');
    expect(SYSTEM_PROMPT).toContain('把优先关系写进提示词');
  });
});

describe('生成规则：定形态 → 立样板 → 倒推装配 → 过闸', () => {
  it('开工前先定三件事，形态排第一', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('开工前先定三件事');
    expect(DEFAULT_GENERATE_RULE).toContain('形态：需求卡给了 reuseMode 就照用');
    expect(DEFAULT_GENERATE_RULE).toContain('样板：在内部写出 5-15 行理想输出');
    expect(DEFAULT_GENERATE_RULE).toContain('层级：产物有没有嵌套');
  });

  it('形态分两支，且都给了可判定的废稿标准', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('once（一次性）');
    expect(DEFAULT_GENERATE_RULE).toContain('template（可复用）');
    expect(DEFAULT_GENERATE_RULE).toContain('产物里搜到花括号即为废稿');
    expect(DEFAULT_GENERATE_RULE).toContain('变量缺名称行、出现两次、嵌在句子里');
    expect(DEFAULT_GENERATE_RULE).toContain('形态拿不准时选 once');
  });

  it('倒推装配要求每条约束都指向样板的一处', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('要让它稳定长成这样');
    expect(DEFAULT_GENERATE_RULE).toContain('等于靠运气');
    expect(DEFAULT_GENERATE_RULE).toContain('要么补约束，要么把样板改简单');
  });

  it('六道闸齐全，且含遮挡测试', () => {
    for (const gate of ['形态闸', '判据闸', '纯净闸', '前置闸', '单任务闸', '标题闸']) {
      expect(DEFAULT_GENERATE_RULE).toContain(gate);
    }
    expect(DEFAULT_GENERATE_RULE).toContain('遮挡测试');
    expect(DEFAULT_GENERATE_RULE).toContain('把输出段里的示例整段遮住');
  });

  it('标题闸给出可判定的三条：无序号、无冒号、不写要求', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('不带序号（不写「## 1. 任务」）');
    expect(DEFAULT_GENERATE_RULE).toContain('不加冒号、不加粗');
    expect(DEFAULT_GENERATE_RULE).toContain('标题写成「## 任务：把资料整理成简报」即为不合格');
  });

  it('形态闸与判据闸的判据可执行，不是口号', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('once 产物零花括号');
    expect(DEFAULT_GENERATE_RULE).toContain('每个变量有三级标题名称行、独占一行、只出现一次');
    expect(DEFAULT_GENERATE_RULE).toContain('每一条都能举出一个反例');
    expect(DEFAULT_GENERATE_RULE).toContain('都是可数的值');
  });

  it('用「删掉这段会多做哪个决定」代替按骨架填满', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('删掉它，执行者会多做哪个决定');
    expect(DEFAULT_GENERATE_RULE).toContain('连标题一起删');
    expect(DEFAULT_GENERATE_RULE).toContain('篇幅不是交付标准');
    expect(DEFAULT_GENERATE_RULE).not.toContain('每段都必须写，不许留空');
  });

  it('三段容易写成空壳的地方各自给了换法', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('要求段写成判据，不写成愿望');
    expect(DEFAULT_GENERATE_RULE).toContain('输出段写成契约，不写成风格描述');
    expect(DEFAULT_GENERATE_RULE).toContain('材料段写成清单，不写成提示语');
    expect(DEFAULT_GENERATE_RULE).toContain('能力清单不算要求');
  });

  it('不写失败兜底，材料默认齐备', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('不写失败兜底');
    expect(DEFAULT_GENERATE_RULE).toContain('材料默认齐备');
    expect(DEFAULT_GENERATE_RULE).not.toContain('缺料段');
  });

  it('写法纪律：写视角不写身份，例外不许问用户', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('写视角，不写身份');
    expect(DEFAULT_GENERATE_RULE).toContain('禁止把「请用户确认」「请用户补充」写成兜底动作');
    expect(DEFAULT_GENERATE_RULE).toContain('只有 template 形态才做变量');
  });

  it('排版纪律：〔装配〕整行删除，首字符是一级标题的井号', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('以〔装配〕开头的行是施工说明');
    expect(DEFAULT_GENERATE_RULE).toContain('没有〔装配〕残留');
    expect(DEFAULT_GENERATE_RULE).toContain('不要用代码块包裹');
    expect(DEFAULT_GENERATE_RULE).toContain('输出的第一个字符是「#」');
    expect(DEFAULT_GENERATE_RULE).toContain('段内需要分小节时用三级标题，最多到三级');
  });

  it('三套主骨架都是五段，段名与顺序一致', () => {
    for (const key of ['structured', 'generic', 'code'] as const) {
      expect(FRAMEWORK_SEGMENTS[key].length).toBe(5);
      for (const section of SECTIONS) {
        expect(FRAMEWORK_SEGMENTS[key]).toContain(section);
        expect(FRAMEWORK_TEMPLATE[key]).toContain(section);
      }
      // 段名就是产物里的标题行原文，不能带序号
      for (const section of FRAMEWORK_SEGMENTS[key]) {
        expect(section).not.toMatch(/^##\s*\d/);
      }
    }
    // 顺序必须固定，否则「关键约束前置」无从谈起
    expect(FRAMEWORK_SEGMENTS.structured[0]).toBe('## 视角');
    expect(FRAMEWORK_SEGMENTS.structured[1]).toBe('## 任务');
    expect(FRAMEWORK_SEGMENTS.structured[2]).toBe('## 材料');
  });

  it('三套主骨架都以一级标题开头，且标题不放序号', () => {
    for (const key of ['structured', 'generic', 'code'] as const) {
      const template = FRAMEWORK_TEMPLATE[key];
      expect(template).toContain('第一行是一级标题');
      expect(template).toMatch(/\n# [^\n]+/);
      expect(template).not.toMatch(/\n# \d/);
    }
    expect(FRAMEWORK_TEMPLATE.structured).toContain('# 交付物名提示词');
  });

  it('材料小节降为三级标题，变量独占一行', () => {
    expect(FRAMEWORK_TEMPLATE.structured).toContain('### 材料一（形式与量级）');
    expect(FRAMEWORK_TEMPLATE.structured).toContain('{{材料一}}');
    expect(FRAMEWORK_TEMPLATE.structured).not.toMatch(/\n## 材料一/);
    expect(FRAMEWORK_BRIEF.structured).toContain('三级标题「### 名称（形式与量级）」');
  });

  it('画面 / 角色 / 代理保留专用结构，不套五段', () => {
    for (const key of ['visual', 'persona', 'agent'] as const) {
      expect(FRAMEWORK_SEGMENTS[key]).not.toContain('## 任务');
    }
    expect(FRAMEWORK_SEGMENTS.visual).toContain('光线');
    expect(FRAMEWORK_SEGMENTS.persona).toContain('Speaking Style');
    expect(FRAMEWORK_SEGMENTS.agent).toContain('Tools');
  });

  it('角色与代理骨架保留 Example 段，画面骨架不硬塞示例', () => {
    for (const key of ['persona', 'agent'] as const) {
      expect(FRAMEWORK_SEGMENTS[key]).toContain('Example');
      expect(FRAMEWORK_TEMPLATE[key]).toContain('# Example');
    }
    expect(FRAMEWORK_SEGMENTS.visual).not.toContain('Example');
    expect(FRAMEWORK_TEMPLATE.visual).not.toContain('# Example');
  });

  it('每个骨架都说明样板怎么选、篇幅与常见错误', () => {
    const frames = Object.keys(FRAMEWORK_BRIEF) as Array<keyof typeof FRAMEWORK_BRIEF>;
    expect(frames.length).toBe(6);
    for (const key of frames) {
      expect(FRAMEWORK_BRIEF[key]).toContain('样板怎么选');
      expect(FRAMEWORK_BRIEF[key]).toContain('篇幅');
      expect(FRAMEWORK_BRIEF[key]).toContain('最常犯的错');
    }
    expect(FRAMEWORK_BRIEF.structured).toContain('800 字');
    expect(FRAMEWORK_BRIEF.structured).toContain('once 产物里留着 {{变量}}');
    expect(FRAMEWORK_BRIEF.structured).toContain('标题带序号或写成「# 提示词模板」');
    expect(FRAMEWORK_BRIEF.visual).toContain('不写示例段');
  });

  it('三个占位符在所有骨架里都会被替换干净', () => {
    for (const key of Object.keys(FRAMEWORK_TEMPLATE) as Array<keyof typeof FRAMEWORK_TEMPLATE>) {
      const prompt = buildGenerateSystemPrompt(DEFAULT_GENERATE_RULE, key);
      expect(prompt).not.toContain('{{TEMPLATE}}');
      expect(prompt).not.toContain('{{BRIEF}}');
      expect(prompt).not.toContain('{{SEGMENTS}}');
    }
    expect(buildGenerateSystemPrompt(DEFAULT_GENERATE_RULE, 'structured')).toContain('## 要求');
  });

  it('自定义规则只写一个占位符时，另一个仍会补齐', () => {
    const onlyTemplate = buildGenerateSystemPrompt('只保留 {{TEMPLATE}} 的规则', 'visual');
    expect(onlyTemplate).toContain('光线：');
    expect(onlyTemplate).toContain('不写示例段');
    expect(onlyTemplate).not.toContain('{{BRIEF}}');

    // 段落清单不能带序号，否则模型会照抄成「## 1. 任务」
    const onlySegments = buildGenerateSystemPrompt('{{SEGMENTS}}', 'structured');
    expect(onlySegments).toContain('- ## 视角');
    expect(onlySegments).not.toContain('1. ## 视角');
    expect(onlySegments).toContain('本类型要点');

    const none = buildGenerateSystemPrompt('完全没有占位符的规则', 'structured');
    expect(none).toContain('## 任务');
    expect(none).toContain('本类型要点');
  });
});

describe('需求报告：形态、标题与五段字段', () => {
  it('reuseMode 是第二必答项，且给出拿不准时的默认', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('reuseMode');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('唯一一个填错就必然废稿的字段');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('拿不准时选 once');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('reuseMode 为空，或与对话内容矛盾');
  });

  it('title 是第三必答项，因为它会成为成品第一行', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('交出 title，它会成为成品第一行的一级标题');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('4-15 字的名词短语');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不带序号、不加冒号');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('「分析竞品」不合格，「竞品对比简报」合格');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('title 为空，或写成带序号的标题');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('"title": "交付物名，4-15 字名词短语，不带序号"');
  });

  it('字段按五段分组，每组说明填不出会怎样', () => {
    for (const section of SECTIONS) {
      expect(REQUIREMENT_SYSTEM_PROMPT).toContain(`服务 ${section}`);
    }
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('填不出会怎样');
  });

  it('没有内容的条件段允许为空，不再靠套话填满', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不要为了填满而编流程');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('没有就写空数组');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不需要就写 null，不要为结构完整编一个人设');
  });

  it('把第一条验收样例定义为真实成品片段', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('第一条必须是样板');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('5-15 行的真实成品片段');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不要写「示例：略」');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('两者冲突时改样板');
  });

  it('不再要求填写失败处理：产物没有缺料段', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不填 failurePolicy');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('材料默认齐备');
    expect(REQUIREMENT_SYSTEM_PROMPT).not.toContain('"failurePolicy"');
  });

  it('unknowns 必须带可执行默认值，且不得回流进产物', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('禁止「视情况而定」「需要向用户确认」');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不得出现「待确认」「请补充」「请先确认」');
  });

  it('输出格式锁定：首字符是 {，且包含 reuseMode 与 title', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('首个字符必须是 {');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('"reuseMode": "once | template"');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不要在 JSON 之后补总结');
  });
});

describe('关键指令：按五段分配', () => {
  it('每条指令必须能原句抄进提示词，且能指向样板', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('必须能原句抄进提示词');
    expect(THINKING_SYSTEM_PROMPT).toContain('说明这条没写完');
    expect(THINKING_SYSTEM_PROMPT).toContain('每条要能指向样板的一部分');
    expect(THINKING_SYSTEM_PROMPT).toContain('指不出来的删掉');
  });

  it('按五段分配，每段至少一条或说明整段删掉', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('按五段分配');
    expect(THINKING_SYSTEM_PROMPT).toContain('用不到要说明为什么整段删掉');
    for (const word of SEGMENT_WORDS) {
      expect(THINKING_SYSTEM_PROMPT).toContain(word);
    }
    expect(THINKING_SYSTEM_PROMPT).toContain('无视角段');
    expect(THINKING_SYSTEM_PROMPT).toContain('不出缺料指令');
  });

  it('清单里不写 Markdown 标题，避免被照抄进指令', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('不要在这里写 Markdown 标题');
    expect(THINKING_SYSTEM_PROMPT).not.toContain('## 视角');
  });

  it('标题单独一条指令，因为它直接成为成品第一行', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('标题单独一条');
    expect(THINKING_SYSTEM_PROMPT).toContain('一级标题用需求卡的 title 加「提示词」');
    expect(THINKING_SYSTEM_PROMPT).toContain('二级标题只有段名，不带序号');
  });

  it('材料段按形态给不同指令', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('once：一条指令要求材料内联');
    expect(THINKING_SYSTEM_PROMPT).toContain('template：一条指令给出变量清单');
  });

  it('每条指令要落进四形态之一，变量写法改为引用', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('四种形态之一');
    expect(THINKING_SYSTEM_PROMPT).toContain('是愿望');
    expect(THINKING_SYSTEM_PROMPT).toContain('按系统规则的变量一节');
  });

  it('多层产物单独加一条层间顺序', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('多层产物单独加一条');
    expect(THINKING_SYSTEM_PROMPT).toContain('先 A → 再 B → 最后 C');
  });

  it('格式锁定为单个 JSON 对象', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('首个字符是 {');
  });
});

describe('优化建议：先查形态，再查标题，再查五段', () => {
  it('形态是第一优先级，因为错了就报废', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('先查形态');
    expect(ADVICE_SYSTEM_PROMPT).toContain('这一条错了，其余建议都没意义');
    expect(ADVICE_SYSTEM_PROMPT).toContain('once 产物里出现 {{ }}');
    expect(ADVICE_SYSTEM_PROMPT).toContain('这是废稿');
  });

  it('标题单独一道，且给出五类可判定的缺陷', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('查标题');
    expect(ADVICE_SYSTEM_PROMPT).toContain('缺一级标题');
    expect(ADVICE_SYSTEM_PROMPT).toContain('二级标题带序号');
    expect(ADVICE_SYSTEM_PROMPT).toContain('标题带冒号或写了要求');
    expect(ADVICE_SYSTEM_PROMPT).toContain('用了四级以上标题');
  });

  it('自造段单独检查：缺料 / 注意事项 / 失败处理一律建议删', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('多出来的段');
    expect(ADVICE_SYSTEM_PROMPT).toContain('失败处理');
    expect(ADVICE_SYSTEM_PROMPT).toContain('材料缺失不归提示词管');
  });

  it('建议指到段名，不再报 D 编号', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('五段巡检');
    expect(ADVICE_SYSTEM_PROMPT).toContain('不要写 D1-D6');
    for (const word of SEGMENT_WORDS) {
      expect(ADVICE_SYSTEM_PROMPT).toContain(word);
    }
  });

  it('优先级排序明确，标题排在段之前', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('形态 > 标题 > 任务段 > 要求段 / 输出段 > 其余');
    expect(ADVICE_SYSTEM_PROMPT).toContain('宁少勿滥');
  });

  it('四类禁令句各给命中后的改法', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('身份句 → 换成视角句');
    expect(ADVICE_SYSTEM_PROMPT).toContain('追问句 → 换成「默认取值 + 首行标注假设」');
    expect(ADVICE_SYSTEM_PROMPT).toContain('元指令 → 删掉');
  });

  it('改法必须能直接粘贴，且落进四形态', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('改法必须是一句能直接粘进提示词的正文');
    expect(ADVICE_SYSTEM_PROMPT).toContain('补一条判据');
    expect(ADVICE_SYSTEM_PROMPT).toContain('改完之后看到什么算改对了');
  });
});

describe('增量优化：形态型 / 标题型分诊 + 段名定位', () => {
  it('分诊齐全，形态型排第一', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('形态型');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('症状型');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('案例型');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('诉求型');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('AI 反问我材料在哪');
  });

  it('标题型反馈单独分诊，并给出三个排查点', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('标题型');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('找不到哪段是哪段');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('有没有一级标题');
  });

  it('症状不照删字，而是回到缺失的判据', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不要照着症状删字');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('输出段缺字数上限');
  });

  it('诉求型反馈要求翻译成可观察行为', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('翻译成可观察行为');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不要靠形容词改形容词');
  });

  it('案例型不许因一个坏例子推翻结构', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('反推现场');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不能证明「整段都要重写」');
  });

  it('区分 patch 与 rebuild，且 rebuild 不重写一切', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('rebuild（补结构）');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('patch（修病灶）');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('rebuild 不是重写一切');
  });

  it('有改动预算，超过就应换 rebuild', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('改动预算：一次不超过 5 条');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('改用 rebuild');
  });

  it('「优化 ≠ 执行」用成对样例讲', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('优化 ≠ 执行');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('❌ 反馈「输出总是超过 300 字」');
    expect((OPTIMIZE_SYSTEM_PROMPT.match(/✅/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });

  it('承认改动为 0 是合法结果', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('敢于不改');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('改动为 0 条是合法结果');
  });

  it('单调性不许把可判定改成模糊', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('单调性（可判定性只能升不能降）');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('「3 段以内」改成「尽量简短」');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不许删掉已有的硬约束与字数上限');
  });

  it('before 片段有规范，变量保全要逐个核对', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('连续、唯一、无省略号、无首尾空白');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('匹配不到就不要产出这一条');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('少一个都算失败');
  });

  it('问题类型只能写段名、形态或标题，不自造分类', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('问题类型只能从下面选');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('形态 一次性产物残留变量');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('标题 二级标题带序号');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不要自造分类');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('diagnosisId');
  });

  it('segment 取值锁定，不含 Markdown 标记', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('segment 只能取：形态 / 标题 / 视角段');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不要写 Markdown 标记');
  });

  it('改动只能落进四形态', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('## 顺序（不要跳）');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('改动只能落进四形态');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('补一段顺序');
  });
});

describe('评分：六维按废稿风险排权重', () => {
  it('六维权重合计 100，且与 reviewRules 逐字一致', () => {
    const dims = [
      ['任务与完成', 25],
      ['材料与形态', 20],
      ['要求与边界', 25],
      ['输出契约', 20],
      ['视角与取舍', 5],
      ['事实与来源', 5],
    ] as const;
    let sum = 0;
    for (const [label, max] of dims) {
      expect(REVIEW_SYSTEM_PROMPT).toContain(`"label": "${label}"`);
      expect(REVIEW_SYSTEM_PROMPT).toContain(`"max": ${max}`);
      sum += max;
    }
    expect(sum).toBe(100);
  });

  it('每一维都有满分判据，避免凭观感给分', () => {
    expect((REVIEW_SYSTEM_PROMPT.match(/满分判据/g) ?? []).length).toBeGreaterThanOrEqual(6);
    expect(REVIEW_SYSTEM_PROMPT).toContain('先找证据');
    expect(REVIEW_SYSTEM_PROMPT).toContain('不要写「整体较好，仍有提升空间」');
  });

  it('标题并入输出契约维度，带序号时该维封顶', () => {
    expect(REVIEW_SYSTEM_PROMPT).toContain('标题一并计入本维');
    expect(REVIEW_SYSTEM_PROMPT).toContain('标题带序号或段名被改，本维最多给 60%');
    expect(REVIEW_SYSTEM_PROMPT).toContain('标题是产物骨架');
  });

  it('形态双向判定：once 留变量废稿，template 留变量正确', () => {
    expect(REVIEW_SYSTEM_PROMPT).toContain('once 产物里出现 {{ }} 是废稿');
    expect(REVIEW_SYSTEM_PROMPT).toContain('保留原样就是正确形态');
    expect(REVIEW_SYSTEM_PROMPT).toContain('不要因为它还没被填上而扣分');
  });

  it('非五段骨架按等效段落评，不因缺段扣分', () => {
    expect(REVIEW_SYSTEM_PROMPT).toContain('画面 / 角色 / 代理三套骨架不是五段结构');
    expect(REVIEW_SYSTEM_PROMPT).toContain('缺视角段不扣分');
  });

  it('blockers 覆盖形态、身份句、追问句、空话', () => {
    expect(REVIEW_SYSTEM_PROMPT).toContain('once 产物里出现 {{ }}');
    expect(REVIEW_SYSTEM_PROMPT).toContain('身份句');
    expect(REVIEW_SYSTEM_PROMPT).toContain('追问句');
    expect(REVIEW_SYSTEM_PROMPT).toContain('「视情况」');
  });

  it('自洽要求：blockers 非空时 level 不得高于合格', () => {
    expect(REVIEW_SYSTEM_PROMPT).toContain('blockers 非空时 level 不得高于「合格」');
    expect(REVIEW_SYSTEM_PROMPT).toContain('## 顺序（不要跳）');
  });
});

describe('定稿：五条红线优先于逐字保留', () => {
  it('先落实建议、再修红线', () => {
    expect(APPLY_SYSTEM_PROMPT).toContain('## 顺序');
    expect(APPLY_SYSTEM_PROMPT).toContain('修红线');
    expect(APPLY_SYSTEM_PROMPT).toContain('这条优先于「没提到的段落逐字保留」');
  });

  it('标题是其中一条红线：二级标题只写段名', () => {
    expect(APPLY_SYSTEM_PROMPT).toContain('二级标题只写段名');
    expect(APPLY_SYSTEM_PROMPT).toContain('不带序号（不写「## 1. 任务」）');
    expect(APPLY_SYSTEM_PROMPT).toContain('拆成「## 任务」标题加段内正文');
  });

  it('红线包括形态缺陷：once 产物必须清掉变量', () => {
    expect(APPLY_SYSTEM_PROMPT).toContain('形态缺陷必须修');
    expect(APPLY_SYSTEM_PROMPT).toContain('once 产物里出现 {{ }}');
    expect(APPLY_SYSTEM_PROMPT).toContain('不要留下空占位');
  });

  it('段名与顺序锁定，初稿删掉的可选段不补回', () => {
    expect(APPLY_SYSTEM_PROMPT).toContain('不改名、不合并、不调序');
    expect(APPLY_SYSTEM_PROMPT).toContain('初稿删掉的视角段，不要补回来');
  });

  it('补示例只在输出段末尾，且行数对得上契约', () => {
    expect(APPLY_SYSTEM_PROMPT).toContain('只在输出段末尾用「例：」带 3-5 行');
    expect(APPLY_SYSTEM_PROMPT).toContain('不要写「（示例内容）」「示例略」');
    expect(APPLY_SYSTEM_PROMPT).toContain('第一个字符是一级标题的「#」');
  });
});

describe('引导对话：少问、问准、会收尾', () => {
  it('只问四个槽位，不主动问人设', () => {
    for (const topic of ['做成什么', '给谁用', '手上有什么料', '交付的硬约束']) {
      expect(GUIDANCE_SYSTEM_PROMPT).toContain(topic);
    }
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('要不要写角色');
  });

  it('槽位 3 必须问出复用形态，但不许用术语问', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('这批材料是每次都要换一份');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('reuseMode = template');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('reuseMode = once');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('用户不懂变量是什么');
  });

  it('轮次上限：4 轮问完、6 轮必须收尾', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('已经问了 4 轮');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('硬上限 6 轮');
  });

  it('连续两次模糊回答直接收尾，不再让用户确认方案', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('连续两次给出模糊回答');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('不要再让他确认方案');
  });

  it('每轮只允许一个编号一个问号，并给出选项', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('一个编号里只允许一个问号');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('每个问题给 2-3 个具体选项');
  });

  it('收尾用 [[READY]]，且不把缺失项留在末尾', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('[[READY]]');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('不要把「还缺 XX，请补充」留在末尾');
  });

  it('轮次按槽位顺序推进，第 4 轮只补缺口', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('按顺序推进（不跳、不回退）');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('第 4 轮：只补还缺的槽位');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('不要回头补问');
  });

  it('明确禁止四类提问', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('推销式提问');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('方法论提问');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('术语提问');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('一次性抛出');
  });
});

describe('规则版本', () => {
  it('五段结构落地后版本号为 20', () => {
    expect(RULES_VERSION).toBe(20);
  });
});
