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

describe('系统规则：样板与判据内核', () => {
  it('把「样板优于形容」写成首位原则，并给出可替换的例子', () => {
    expect(SYSTEM_PROMPT).toContain('样板优于形容');
    expect(SYSTEM_PROMPT).toContain('不要用三个形容词');
    expect(SYSTEM_PROMPT).toContain('形容词无法被核对');
  });

  it('每条禁令都要配正向替代，而不是只给禁止清单', () => {
    expect(SYSTEM_PROMPT).toContain('禁令必须配正向替代');
    expect(SYSTEM_PROMPT).toContain('知道要避开什么，却不知道要做什么');
    expect(SYSTEM_PROMPT).toContain('用主动语态，主语在前');
  });

  it('D1-D6 保留为验收编号，并明确不用于起草', () => {
    for (const label of ['D1 目标与完成', 'D2 输入与背景', 'D3 方法与执行', 'D4 取舍与边界', 'D5 表达与验收', 'D6 事实与来源']) {
      expect(SYSTEM_PROMPT).toContain(label);
    }
    expect(SYSTEM_PROMPT).toContain('起草时不要按编号写段落');
    expect(SYSTEM_PROMPT).toContain('写完之后用这套编号查漏');
  });

  it('四条铁律包含成品优先：输出即提示词正文', () => {
    expect(SYSTEM_PROMPT).toContain('单任务');
    expect(SYSTEM_PROMPT).toContain('可判违反');
    expect(SYSTEM_PROMPT).toContain('不猜、不编、不承诺');
    expect(SYSTEM_PROMPT).toContain('成品优先');
    expect(SYSTEM_PROMPT).toContain('首个字符就是正文首字符');
  });

  it('冲突裁决顺序固定，且要求写进提示词', () => {
    expect(SYSTEM_PROMPT).toContain('用户已确认的口径 > 可核对 > 可执行 > 简洁 > 完整');
    expect(SYSTEM_PROMPT).toContain('把优先关系写进提示词');
  });

  it('变量写法只在这里定义一次，其它阶段只引用', () => {
    expect(SYSTEM_PROMPT).toContain('变量写法（全文唯一口径');
    expect(SYSTEM_PROMPT).toContain('其它阶段只引用、不重新定义');
    expect(DEFAULT_GENERATE_RULE).toContain('按系统规则的变量写法');
  });
});

describe('生成规则：样板先行 → 倒推装配 → 过闸', () => {
  it('三道工序按顺序给出', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('工序 1 · 立样板');
    expect(DEFAULT_GENERATE_RULE).toContain('工序 2 · 倒推装配');
    expect(DEFAULT_GENERATE_RULE).toContain('工序 3 · 过六道闸');
  });

  it('样板必须是真实内容，禁止占位式示例', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('5-15 行的理想输出');
    expect(DEFAULT_GENERATE_RULE).toContain('不许写「（示例内容）」「示例略」');
    expect(DEFAULT_GENERATE_RULE).toContain('定死五件事：结构层级、字段名、长度、语气、第一句怎么写');
  });

  it('倒推装配要求每条约束都指向样板的一处', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('要让它稳定长成这样，提示词必须约束什么');
    expect(DEFAULT_GENERATE_RULE).toContain('等于靠运气');
  });

  it('六道闸齐全，且含遮挡测试', () => {
    for (const gate of ['样板闸', '判据闸', '分支闸', '事实闸', '替换闸', '纯净闸']) {
      expect(DEFAULT_GENERATE_RULE).toContain(gate);
    }
    expect(DEFAULT_GENERATE_RULE).toContain('遮挡测试');
    expect(DEFAULT_GENERATE_RULE).toContain('把 Example 整段遮住');
  });

  it('用「删掉这段会多做哪个决定」代替按骨架填满', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('删掉它，执行者会多做哪个决定');
    expect(DEFAULT_GENERATE_RULE).toContain('六段能说清的事不要写成十段');
    expect(DEFAULT_GENERATE_RULE).not.toContain('每段都必须写，不许留空');
  });

  it('施工说明改为〔装配〕行，并要求输出前整行删除', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('以〔装配〕开头的行是施工说明');
    expect(DEFAULT_GENERATE_RULE).toContain('没有「〔装配〕」残留');
    // 旧口径不应再出现，否则模型会去删已经不存在的东西
    expect(DEFAULT_GENERATE_RULE).not.toContain('以 D1-D6 开头的说明行');
    expect(FRAMEWORK_TEMPLATE.structured).not.toContain('D1 ·');
  });

  it('契约类骨架都有 Example 段，画面骨架不硬塞示例', () => {
    for (const key of ['structured', 'code', 'agent', 'persona', 'generic'] as const) {
      expect(FRAMEWORK_SEGMENTS[key]).toContain('Example');
      expect(FRAMEWORK_TEMPLATE[key]).toContain('# Example');
    }
    expect(FRAMEWORK_SEGMENTS.visual).not.toContain('Example');
    expect(FRAMEWORK_TEMPLATE.visual).not.toContain('# Example');
  });

  it('Example 排在 Output 之后、Check 之前', () => {
    const segments = FRAMEWORK_SEGMENTS.structured;
    expect(segments.indexOf('Example')).toBe(segments.indexOf('Output') + 1);
    expect(segments.indexOf('Check')).toBe(segments.indexOf('Example') + 1);
  });

  it('每个骨架都说明样板怎么选、篇幅与常见错误', () => {
    const frames = Object.keys(FRAMEWORK_BRIEF) as Array<keyof typeof FRAMEWORK_BRIEF>;
    expect(frames.length).toBe(6);
    for (const key of frames) {
      expect(FRAMEWORK_BRIEF[key]).toContain('样板怎么选');
      expect(FRAMEWORK_BRIEF[key]).toContain('篇幅');
      expect(FRAMEWORK_BRIEF[key]).toContain('最常犯的错');
    }
    expect(FRAMEWORK_BRIEF.structured).toContain('1200 字');
    expect(FRAMEWORK_BRIEF.visual).toContain('不写示例段');
  });

  it('三个占位符在所有骨架里都会被替换干净', () => {
    for (const key of Object.keys(FRAMEWORK_TEMPLATE) as Array<keyof typeof FRAMEWORK_TEMPLATE>) {
      const prompt = buildGenerateSystemPrompt(DEFAULT_GENERATE_RULE, key);
      expect(prompt).not.toContain('{{TEMPLATE}}');
      expect(prompt).not.toContain('{{BRIEF}}');
      expect(prompt).not.toContain('{{SEGMENTS}}');
    }
    expect(buildGenerateSystemPrompt(DEFAULT_GENERATE_RULE, 'structured')).toContain('# Example');
  });

  it('自定义规则只写一个占位符时，另一个仍会补齐', () => {
    const onlyTemplate = buildGenerateSystemPrompt('只保留 {{TEMPLATE}} 的规则', 'visual');
    expect(onlyTemplate).toContain('光线：');
    expect(onlyTemplate).toContain('不写示例段');
    expect(onlyTemplate).not.toContain('{{BRIEF}}');

    const onlySegments = buildGenerateSystemPrompt('{{SEGMENTS}}', 'structured');
    expect(onlySegments).toContain('# Goal');
    expect(onlySegments).toContain('本类型要点');

    const none = buildGenerateSystemPrompt('完全没有占位符的规则', 'structured');
    expect(none).toContain('# Goal');
    expect(none).toContain('本类型要点');
  });
});

describe('需求报告：验收样例即样板', () => {
  it('把第一条验收样例定义为真实成品片段', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('第一条必须是样板');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('5-15 行的真实成品片段');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不要写「示例：略」');
  });

  it('要求样板与输出格式逐项一致，冲突时改样板', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('样板必须与 outputContract 完全一致');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('两者冲突时改样板');
  });

  it('未确认字段写 null 或空数组，不用默认值假装已确定', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不要用默认值假装已确定');
  });

  it('unknowns 必须带可执行默认值，且不得回流进产物', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('禁止「视情况而定」「需要向用户确认」');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不得把「待确认清单」');
  });

  it('输出格式锁定：首字符是 {，不加前言与代码块', () => {
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('首个字符必须是 {');
    expect(REQUIREMENT_SYSTEM_PROMPT).toContain('不要在 JSON 之后补总结');
  });
});

describe('关键指令：先列清单再动笔', () => {
  it('每条指令必须能原句抄进提示词', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('必须能原句抄进提示词');
    expect(THINKING_SYSTEM_PROMPT).toContain('说明这条没写完');
  });

  it('每条指令必须指向样板的一处，指不出来就删', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('每条要能指向样板的一部分');
    expect(THINKING_SYSTEM_PROMPT).toContain('指不出来的，删掉');
  });

  it('必须覆盖成品形状、判据、失败分支、事实边界', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('成品形状');
    expect(THINKING_SYSTEM_PROMPT).toContain('失败分支');
    expect(THINKING_SYSTEM_PROMPT).toContain('事实边界');
    expect(THINKING_SYSTEM_PROMPT).toContain('条件 → 动作');
  });

  it('格式锁定为单个 JSON 对象', () => {
    expect(THINKING_SYSTEM_PROMPT).toContain('首个字符是 {');
  });
});

describe('优化规则：先翻译反馈，再动手', () => {
  it('三类反馈分诊齐全', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('症状型');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('案例型');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('诉求型');
  });

  it('症状不照删字，而是回到缺失的判据', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不要照着症状删字');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('D5 缺长度上限和超长时的取舍顺序');
  });

  it('案例型反馈要求反推现场，且不许因一个坏例子推翻结构', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('反推现场');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不能证明「整段都要重写」');
  });

  it('诉求型反馈要求翻译成可观察行为，翻不出来就承认越界', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('翻译成可观察行为');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('写进 outOfScope，不要靠形容词改形容词');
  });

  it('允许改到真正的位置，并说明为何没动用户指的地方', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('改真正的位置');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不要为了顺着反馈而修一个不重要的地方');
  });

  it('区分 patch 与 rebuild，并规定 rebuild 不重写一切', () => {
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
    expect((OPTIMIZE_SYSTEM_PROMPT.match(/✅/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('承认改动为 0 是合法结果', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('敢于不改');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('改动为 0 条是合法结果');
  });

  it('单调性不许把可判定改成模糊，也不许删硬约束与验收项', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('单调性（可判定性只能升不能降）');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('「3 段以内」改成「尽量简短」');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不许删掉已有的硬约束、验收项与示例');
  });

  it('before 片段有规范，匹配不到就不产出', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('连续、唯一、无省略号、无首尾空白');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('匹配不到就不要产出这一条');
  });

  it('变量保全要求逐个核对，少一个都算失败', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('少一个都算失败');
  });

  it('诊断类型只能落回 D1-D6', () => {
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('问题类型只能从决策点里选');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('不要自造分类');
    expect(OPTIMIZE_SYSTEM_PROMPT).toContain('diagnosisId');
  });
});

describe('评分与建议：先查样板，再查六项', () => {
  it('评分六维与决策点一一对应，权重合计 100', () => {
    const dims = [
      ['D1 目标与完成', 20],
      ['D2 输入与背景', 15],
      ['D3 方法与执行', 20],
      ['D4 取舍与边界', 15],
      ['D5 表达与验收', 20],
      ['D6 事实与来源', 10],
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
  });

  it('建议规则先查样板，再查六项', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('先查样板，再查其余');
    expect(ADVICE_SYSTEM_PROMPT).toContain('这是第一条建议，先补样板');
    expect(ADVICE_SYSTEM_PROMPT).toContain('样板缺失 > D1 > D5 > 其余');
  });

  it('建议的改法必须能直接粘贴，且验收可核对', () => {
    expect(ADVICE_SYSTEM_PROMPT).toContain('改法必须是一句能直接粘进提示词的正文');
    expect(ADVICE_SYSTEM_PROMPT).toContain('改完之后看到什么算改对了');
    expect(ADVICE_SYSTEM_PROMPT).toContain('宁少勿滥');
  });

  it('定稿补齐 Example 时要求真实内容，可选段不强行补回', () => {
    expect(APPLY_SYSTEM_PROMPT).toContain('建议要求补 Example 时，写 3-15 行真实输出');
    expect(APPLY_SYSTEM_PROMPT).toContain('初稿删掉了就不要补回来');
  });
});

describe('引导对话：少问、问准、会收尾', () => {
  it('只问四类问题，不主动问人设', () => {
    for (const topic of ['做成什么', '给谁用', '手上有什么料', '交付的硬约束']) {
      expect(GUIDANCE_SYSTEM_PROMPT).toContain(topic);
    }
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('要不要写角色');
  });

  it('轮次上限收紧：4 轮问完、6 轮必须收尾', () => {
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
});

describe('规则版本', () => {
  it('生成侧换成样板先行后版本号为 15', () => {
    expect(RULES_VERSION).toBe(15);
  });
});
