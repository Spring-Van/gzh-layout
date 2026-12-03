/**
 * 剧本行字数判级：**粗预警**，只为「这一镜可能塞了多个画面」提个醒。
 *
 * 背景：长篇的主干是「剧本一行 = 一个分镜页 = 一张图」。切分是 AI 做的，
 * 而切坏了（一段情节压成一行）不会在剧本页报错，要等到画面描述写不下、
 * 或生图把多个动作挤进一格时才暴露 —— 那时返工成本已经很高。
 * 这里在分镜列表/编辑器上按字数给一个便宜的先兆提示。
 *
 * 阈值依据（中文原文，去空白计字）：
 * - 一个漫画分镜页通常表现 **一个瞬间或一个短动作**，对应原文约一到两句，20~60 字；
 * - **80 字以上**大概率已经包含多个画面变化（场景/主体/动作/情绪切换），该考虑拆成两镜；
 * - **150 字以上**基本是「一段剧情」而不是「一个画面」，几乎一定要拆。
 *
 * 刻意**不预警过短**：短镜（「他点头。」）是合法写法，页数多只是成本高、不会画错；
 * 而过长会让画面必然取舍，等于必然丢信息。只提示代价大的那一侧。
 */

/** 判级：正常不打扰，只区分偏长 / 过长两档。 */
export type ScriptLineWeight = 'ok' | 'long' | 'xlong';

/** 偏长起点（含）：超过它开始提示。 */
export const SCRIPT_LINE_LONG = 80;
/** 明显过长起点（含）：应拆成多镜。 */
export const SCRIPT_LINE_XLONG = 150;

/**
 * 单章剧本行数上限：一行 = 一页 = 一张图，100 行 = 100 页。
 *
 * 与剧本推荐模板的「五、行数上限」同步（那边要求模型超出时按合并优先级压到 100 行内）。
 * 代码这边不拦截，只在超出时提示——模型可能压不下来，硬拦会让用户没法保存正常的长章节。
 */
export const SCRIPT_MAX_LINES = 100;

/** 行数是否超出单章容量（用于界面提示「建议拆章」）。 */
export function exceedsScriptLineLimit(count: number): boolean {
  return count > SCRIPT_MAX_LINES;
}

/**
 * 去空白后的字数。
 * 与 ScriptTab / ContentEditor 的 `replace(/\s/g, '').length` 同一口径，
 * 否则同一行在两处显示的字数会不一样。
 */
export function scriptLineCharCount(content: string | undefined | null): number {
  return String(content ?? '').replace(/\s/g, '').length;
}

/** 判级：正常 / 偏长 / 过长。空内容算正常（空行有独立的占位提示，不该再报字数）。 */
export function scriptLineWeight(content: string | undefined | null): ScriptLineWeight {
  const count = scriptLineCharCount(content);
  if (count >= SCRIPT_LINE_XLONG) return 'xlong';
  if (count >= SCRIPT_LINE_LONG) return 'long';
  return 'ok';
}

/** 判级 → 一句给用户看的原因（`title` 提示用）。ok 返回空串。 */
export function describeScriptLineWeight(weight: ScriptLineWeight, count: number): string {
  if (weight === 'xlong') {
    return `这一行 ${count} 字（≥${SCRIPT_LINE_XLONG}）：基本是「一段剧情」而不是「一个画面」，几乎一定要拆成多镜，否则画面必然取舍、丢信息。可在左栏右键拆分。`;
  }
  if (weight === 'long') {
    return `这一行 ${count} 字（≥${SCRIPT_LINE_LONG}）：可能已经包含多个画面变化（场景／主体／动作／情绪切换），建议确认是否拆成两镜。可在左栏右键拆分。`;
  }
  return '';
}
