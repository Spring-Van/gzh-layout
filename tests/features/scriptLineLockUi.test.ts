import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 回归守卫：**已出图的行，合并 / 拆分 / 删除只能在「分镜」页签做**。
 *
 * 为什么必须挡在剧本页签：分镜=剧本行的投影，这三类操作本质是改剧本行。
 * 在剧本里直接改，被吃掉的那一页的成图会变成孤儿（`panelArtworks` 还在，但画面上再也看不到），
 * 而分镜页签那边会把图并集迁移到保留页、把过期描述标 stale、还给了 8 秒撤销 —— 只有它能安全做这些事。
 *
 * 判据与接线都在纯逻辑侧单测（`storyboardSync.test.ts`），这里用静态扫描兜住「接线被删」，
 * 因为模板里的 disabled 绑定没有组件测试环境可跑（项目未引入 @vue/test-utils）。
 */
const COMIC_ROOT = path.resolve(process.cwd(), 'src/modules/comic');
const read = (relative: string) => readFileSync(path.resolve(COMIC_ROOT, relative), 'utf8');

describe('剧本页签：已出图行的结构操作锁定（接线守卫）', () => {
  it('主页面把「已出图行号」传进剧本页签，口径来自 storyboardSync', () => {
    const view = read('views/LongProject.vue');
    expect(view).toContain('collectImageLines');
    expect(view).toContain(':image-lines="scriptImageLines"');
  });

  it('剧本页签接收行号、算出每行的锁定状态，并在处理函数里二次拦截', () => {
    const tab = read('components/LongProjectScriptTab.vue');
    expect(tab).toContain('imageLines?: number[]');
    expect(tab).toContain('resolveScriptLineLock');
    // 卡片拿到两个锁定标记
    expect(tab).toContain(':locked="locks[index]?.locked ?? false"');
    expect(tab).toContain(':merge-locked="locks[index]?.mergeLocked ?? false"');
    // 三个处理函数都必须先看锁（按钮置灰只是第一道闸）
    expect(tab).toMatch(/function mergeUp\(index: number\) \{\s*\r?\n\s*if \(locks\.value\[index\]\?\.mergeLocked\) return/);
    expect(tab).toMatch(/function splitAt\(index: number, offset: number\) \{\s*\r?\n\s*if \(locks\.value\[index\]\?\.locked\) return/);
    expect(tab).toMatch(/function removeAt\(index: number\) \{\s*\r?\n\s*if \(locks\.value\[index\]\?\.locked\) return/);
    // 纯文本整篇编辑会绕过逐行锁 → 有出图行时禁止切过去
    expect(tab).toContain(':disabled="textModeBlocked"');
  });

  it('行卡片：合并/拆分/删除按锁定置灰，清空文本也不允许', () => {
    const card = read('components/long-script/ScriptParagraphCard.vue');
    expect(card).toContain('locked?: boolean');
    expect(card).toContain('mergeLocked?: boolean');
    expect(card).toContain(':disabled="!canMerge || mergeLocked"');
    // 拆分与删除各有一处 locked 绑定
    expect(card.match(/:disabled="locked"/g)?.length).toBe(2);
    // 清空已出图的行 = 删除这一页，同样要挡
    expect(card).toContain('if (props.locked && !next.trim())');
  });
});
