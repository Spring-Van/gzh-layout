import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 回归守卫：Electron 里 `window.confirm` 是渲染进程的**同步阻塞原生对话框**，
 * 关闭后窗口会丢掉键盘焦点，表现为「右侧输入框点得进去但打不了字」——
 * 用户实报于「分镜导入外部 AI 结果」之后（分镜输入框、绘图输入框同时失效）。
 *
 * 破坏性/覆盖类确认一律走封装组件 ConfirmDialog。这里用静态扫描兜住漏网，
 * 因为这类 bug 只在真实 Electron 里复现，单测跑不出来。
 */
const COMIC_ROOT = path.resolve(process.cwd(), 'src/modules/comic');
const NATIVE_CONFIRM = /window\.confirm\s*\(/;

function collectSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return collectSourceFiles(full);
    return /\.(ts|vue)$/.test(entry.name) ? [full] : [];
  });
}

describe('漫画模块：确认弹窗不使用原生 window.confirm', () => {
  it('源码里没有任何 window.confirm 调用', () => {
    const offenders = collectSourceFiles(COMIC_ROOT)
      .filter((file) => NATIVE_CONFIRM.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(process.cwd(), file));
    expect(offenders).toEqual([]);
  });

  it('分镜导入/重新生成的覆盖确认挂在 ConfirmDialog 上，且层级高于导入弹窗', () => {
    const storyboard = readFileSync(path.resolve(COMIC_ROOT, 'components/LongProjectStoryboardTab.vue'), 'utf8');
    // 覆盖确认状态 + 封装弹窗
    expect(storyboard).toContain('v-model="coverConfirmVisible"');
    // z-[150] 必须高于手动导入弹窗的 z-[140]，否则确认框被遮罩盖住点不到
    expect(storyboard).toContain('z-index-class="z-[150]"');
    // 两条覆盖链路都要走确认：导入分镜、资产变更后重新生成
    expect(storyboard).toContain('askCoverConfirm(');
    expect(storyboard).toContain('applyStoryboardImport(content)');
  });

  it('资产导入覆盖确认同样走 ConfirmDialog', () => {
    const assetTab = readFileSync(path.resolve(COMIC_ROOT, 'components/LongProjectAssetTab.vue'), 'utf8');
    expect(assetTab).toContain('v-model="importConfirmVisible"');
    expect(assetTab).toContain('handleExtractionImportConfirm');
    expect(assetTab).toContain('applyExtractionImport(content)');
  });
});
