import { describe, expect, it } from 'vitest';
import {
  SCRIPT_LINE_LONG,
  SCRIPT_LINE_XLONG,
  SCRIPT_MAX_LINES,
  exceedsScriptLineLimit,
  describeScriptLineWeight,
  scriptLineCharCount,
  scriptLineWeight,
} from '../../src/modules/comic/utils/scriptLineWeight';

/** 生成正好 n 个非空白字符的文本。 */
const chars = (n: number) => '字'.repeat(n);

describe('scriptLineCharCount', () => {
  it('按去空白后的字符数计（与剧本页／中栏同口径）', () => {
    expect(scriptLineCharCount('她推开门。')).toBe(5);
    expect(scriptLineCharCount('  她 推开\n门。  ')).toBe(5);
    expect(scriptLineCharCount('')).toBe(0);
    expect(scriptLineCharCount(undefined)).toBe(0);
    expect(scriptLineCharCount(null)).toBe(0);
  });
});

describe('scriptLineWeight · 阈值边界', () => {
  it('刚好到偏长线算偏长，差一个字算正常', () => {
    expect(scriptLineWeight(chars(SCRIPT_LINE_LONG - 1))).toBe('ok');
    expect(scriptLineWeight(chars(SCRIPT_LINE_LONG))).toBe('long');
  });

  it('刚好到过长短线算过长', () => {
    expect(scriptLineWeight(chars(SCRIPT_LINE_XLONG - 1))).toBe('long');
    expect(scriptLineWeight(chars(SCRIPT_LINE_XLONG))).toBe('xlong');
  });

  it('空白不计入，所以「看起来很长但多是空格」不会被误判', () => {
    const padded = `${chars(SCRIPT_LINE_LONG - 1)}${' '.repeat(200)}`;
    expect(scriptLineWeight(padded)).toBe('ok');
  });

  it('空行算正常（空行有独立占位提示，不该再报字数）', () => {
    expect(scriptLineWeight('')).toBe('ok');
    expect(scriptLineWeight('   ')).toBe('ok');
    expect(scriptLineWeight(undefined)).toBe('ok');
  });

  it('短镜不预警：短是合法写法，页数多只是成本高', () => {
    expect(scriptLineWeight('他点头。')).toBe('ok');
    expect(scriptLineWeight('嗯。')).toBe('ok');
  });
});

describe('describeScriptLineWeight', () => {
  it('ok 不给文案（列表上就不该有 title）', () => {
    expect(describeScriptLineWeight('ok', 10)).toBe('');
  });

  it('偏长 / 过长各自说明原因，并带上实际字数', () => {
    const long = describeScriptLineWeight('long', 96);
    expect(long).toContain('96 字');
    expect(long).toContain('多个画面变化');
    expect(long).toContain('拆分');

    const xlong = describeScriptLineWeight('xlong', 200);
    expect(xlong).toContain('200 字');
    expect(xlong).toContain('一段剧情');
    // 两档文案要能区分开，否则提示没有分级意义
    expect(xlong).not.toBe(long);
  });
});

describe('单章行数上限', () => {
  it('刚好到上限不算超，多一行才算超', () => {
    expect(SCRIPT_MAX_LINES).toBe(100);
    expect(exceedsScriptLineLimit(SCRIPT_MAX_LINES)).toBe(false);
    expect(exceedsScriptLineLimit(SCRIPT_MAX_LINES + 1)).toBe(true);
    expect(exceedsScriptLineLimit(0)).toBe(false);
  });
});
