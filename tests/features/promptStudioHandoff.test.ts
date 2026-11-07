import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readTemplateHandoff,
  writeTemplateHandoff,
} from '../../src/features/prompt-studio/services/promptStudioHandoff';

/**
 * 交接走 sessionStorage，而测试跑在 node 环境（没有 sessionStorage）。
 * 这里顶一个最小实现，只为验证「写入 → 读走即清」的契约。
 */
function installSessionStorage(): Map<string, string> {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
      clear: () => void store.clear(),
    },
  });
  return store;
}

describe('prompt-studio · 设置页模板交接', () => {
  let storage: Map<string, string>;

  beforeEach(() => {
    storage = installSessionStorage();
  });

  afterEach(() => {
    delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  });

  it('写入后能读回完整数据，且只消费一次', () => {
    writeTemplateHandoff({
      action: 'optimize',
      title: '长篇章节原文分析',
      content: '你是一名专业的小说解读者。{{章节原文}}',
    });

    expect(readTemplateHandoff()).toEqual({
      action: 'optimize',
      title: '长篇章节原文分析',
      content: '你是一名专业的小说解读者。{{章节原文}}',
    });
    // 读走即清：第二次读到 null，否则 onMounted 与 onActivated 会重复开新会话
    expect(readTemplateHandoff()).toBeNull();
    expect(storage.size).toBe(0);
  });

  it('去生成与代入优化两种动作都能原样带回', () => {
    for (const action of ['generate', 'optimize'] as const) {
      writeTemplateHandoff({ action, title: '模板', content: '正文' });
      expect(readTemplateHandoff()?.action).toBe(action);
    }
  });

  it('内容为空或全空白视为无效，返回 null', () => {
    writeTemplateHandoff({ action: 'optimize', title: '模板', content: '   ' });
    expect(readTemplateHandoff()).toBeNull();
  });

  it('坏 JSON 不抛错，按无交接处理', () => {
    storage.set('prompt-studio:template-handoff', '{不是合法 json');
    expect(readTemplateHandoff()).toBeNull();
    // 坏数据也要清掉，避免每次都白读一遍
    expect(storage.size).toBe(0);
  });

  it('未知动作或缺失正文返回 null', () => {
    storage.set(
      'prompt-studio:template-handoff',
      JSON.stringify({ action: 'summarize', title: '模板', content: '正文' }),
    );
    expect(readTemplateHandoff()).toBeNull();

    storage.set('prompt-studio:template-handoff', JSON.stringify({ action: 'optimize' }));
    expect(readTemplateHandoff()).toBeNull();
  });

  it('标题缺失时回落为「未命名模板」，不留空标题', () => {
    storage.set(
      'prompt-studio:template-handoff',
      JSON.stringify({ action: 'generate', content: '正文' }),
    );
    expect(readTemplateHandoff()?.title).toBe('未命名模板');
  });

  it('没有交接数据时返回 null，工作台按正常入口进入', () => {
    expect(readTemplateHandoff()).toBeNull();
  });
});
