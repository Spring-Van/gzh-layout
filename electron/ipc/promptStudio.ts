import { ipcMain } from 'electron';
import { loadPromptStudio, savePromptStudio, type PromptStudioFile } from '../services/prompt-studio.service';

/** 提示词工作台：项目 / 版本 / 试跑记录的读写 */
export function registerPromptStudioIpc() {
  ipcMain.handle('prompt-studio:load', () => loadPromptStudio());
  ipcMain.handle('prompt-studio:save', (_event, data: PromptStudioFile) => {
    savePromptStudio(data);
    return { success: true };
  });
}
