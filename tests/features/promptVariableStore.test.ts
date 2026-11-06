import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadVariableValues,
  persistVariableValues,
  pickVariableValues,
} from '../../src/features/prompt-studio/services/promptVariableStore';

/** 最小 localStorage 替身：Node 环境没有 Web Storage */
class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

describe('变量值的本地暂存', () => {
  it('存了就能读回来，空值不入库', () => {
    persistVariableValues('p1', { 章节原文: '正文', 画风: '   ' }, ['章节原文', '画风']);
    expect(loadVariableValues('p1')).toEqual({ 章节原文: '正文' });
  });

  it('清空某个变量等于删掉它的暂存', () => {
    persistVariableValues('p1', { 章节原文: '正文', 画风: '写实' }, ['章节原文', '画风']);
    persistVariableValues('p1', { 章节原文: '', 画风: '写实' }, ['章节原文', '画风']);
    expect(loadVariableValues('p1')).toEqual({ 画风: '写实' });
  });

  it('保存只覆盖当前正文的变量，别的模板的值继续留着', () => {
    persistVariableValues('p1', { 章节原文: '正文' }, ['章节原文']);
    // 切到另一个模板，只填了画风
    persistVariableValues('p1', { 画风: '写实' }, ['画风']);
    expect(loadVariableValues('p1')).toEqual({ 章节原文: '正文', 画风: '写实' });
  });

  it('不同项目互不影响', () => {
    persistVariableValues('p1', { 章节原文: 'A' }, ['章节原文']);
    persistVariableValues('p2', { 章节原文: 'B' }, ['章节原文']);
    expect(loadVariableValues('p1')).toEqual({ 章节原文: 'A' });
    expect(loadVariableValues('p2')).toEqual({ 章节原文: 'B' });
  });

  it('读取时只带出当前正文里存在的变量', () => {
    const saved = { 章节原文: '正文', 画风: '写实' };
    expect(pickVariableValues(saved, ['章节原文', ''])).toEqual({ 章节原文: '正文' });
  });

  it('存储内容损坏时当作没有暂存', () => {
    localStorage.setItem('prompt-studio:vars:p1', '{不是 JSON');
    expect(loadVariableValues('p1')).toEqual({});
  });
});
