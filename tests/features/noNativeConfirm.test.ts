import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 回归守卫：**全项目**不许再直接调用原生 `window.confirm` / `alert` / `prompt`。
 *
 * 原因（用户实报过两次）：Electron 里它们是渲染进程的**同步阻塞原生对话框**，
 * 点完之后窗口会丢掉键盘焦点，表现为「弹窗关掉了，但页面上所有输入框都点得进去、打不了字」，
 * 必须切到别的窗口再切回来才恢复。系统设置里删除模型 / 提示词 / 账号就是这个现象。
 *
 * 这类 bug 只在真实 Electron 窗口里复现，单测跑不出来，所以用静态扫描兜住漏网。
 * 破坏性/覆盖类确认一律走 `@/hooks/useConfirm` 的 askConfirm / showAlert
 * （弹窗本体是挂在 App.vue 上的 AppConfirmDialog）。
 */
const SRC_ROOT = path.resolve(process.cwd(), 'src');
const COMIC_ROOT = path.resolve(SRC_ROOT, 'modules/comic');

/** 组件里自己起的 `function confirm()` 是按钮处理函数，不是原生对话框调用 */
function stripLocalConfirmDefinitions(source: string): string {
  return source
    .replace(/function\s+confirm\s*\(/g, 'function __localConfirm(')
    .replace(/(?:const|let|var)\s+confirm\s*=/g, 'const __localConfirm =');
}

/** 注释里会提到 window.confirm 解释原因，不能算违规 */
function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

function collectSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return collectSourceFiles(full);
    return /\.(ts|vue)$/.test(entry.name) ? [full] : [];
  });
}

const NATIVE_DIALOG = /(?<![.\w$])(?:window\.)?(?:confirm|alert|prompt)\s*\(/;

function findNativeDialogOffenders(dir: string): string[] {
  return collectSourceFiles(dir)
    .filter((file) => {
      const code = stripLocalConfirmDefinitions(stripComments(readFileSync(file, 'utf8')));
      return NATIVE_DIALOG.test(code);
    })
    .map((file) => path.relative(process.cwd(), file));
}

describe('原生确认框：全项目禁用', () => {
  it('src 里没有 window.confirm / alert / prompt 调用', () => {
    expect(findNativeDialogOffenders(SRC_ROOT)).toEqual([]);
  });

  it('全局确认框挂在 App.vue 上，业务侧统一走 useConfirm', () => {
    const app = readFileSync(path.resolve(SRC_ROOT, 'App.vue'), 'utf8');
    expect(app).toContain('<AppConfirmDialog />');

    const hook = readFileSync(path.resolve(SRC_ROOT, 'hooks/useConfirm.ts'), 'utf8');
    expect(hook).toContain('export function askConfirm');
    expect(hook).toContain('export function showAlert');
  });

  it('系统设置的「删除配置」「放弃未保存修改」走应用内确认框', () => {
    const settings = readFileSync(path.resolve(SRC_ROOT, 'pages/SettingsView.vue'), 'utf8');
    // 删除模型 / 提示词模板 / 账号
    expect(settings).toContain('askConfirm({ title: `删除${noun}`');
    // 切页签 / 切条目 / 排序前的未保存提醒
    expect(settings).toContain('async function confirmLeave(): Promise<boolean>');
    expect(settings).toContain('return askConfirm({');
  });
});

describe('漫画模块：确认弹窗不使用原生 window.confirm', () => {
  it('源码里没有任何原生确认框调用', () => {
    expect(findNativeDialogOffenders(COMIC_ROOT)).toEqual([]);
  });

  it('分镜页的破坏性确认挂在 ConfirmDialog 上，且层级高于导入弹窗', () => {
    const storyboard = readFileSync(path.resolve(COMIC_ROOT, 'components/LongProjectStoryboardTab.vue'), 'utf8');
    // 删除一页 = 删掉剧本那一行，是最需要确认的动作
    expect(storyboard).toContain('v-model="deleteDialogVisible"');
    // z-[150] 必须高于手动导入弹窗的 z-[140]，否则确认框被遮罩盖住点不到
    expect(storyboard).toContain('z-index-class="z-[150]"');
    // 分镜不再生成 / 不再导入分镜（剧本行即分镜），覆盖类确认整体下线
    expect(storyboard).not.toContain('askCoverConfirm(');
  });

  it('资产导入覆盖确认同样走 ConfirmDialog', () => {
    const assetTab = readFileSync(path.resolve(COMIC_ROOT, 'components/LongProjectAssetTab.vue'), 'utf8');
    expect(assetTab).toContain('v-model="importConfirmVisible"');
    expect(assetTab).toContain('handleExtractionImportConfirm');
    expect(assetTab).toContain('applyExtractionImport(content)');
  });
});
