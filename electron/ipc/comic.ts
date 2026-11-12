/**
 * Comic 模块 IPC 注册
 * 对接 ComicDatabaseService / ComicUploadService / ComicDownloadService / ComicOpenaiProxyService
 */
import { ipcMain, shell } from 'electron';
import { comicDbService } from '../services/comic-database.service';
import { comicUploadService } from '../services/comic-upload.service';
import { comicDownloadService } from '../services/comic-download.service';
import { comicOpenaiProxyService } from '../services/comic-openai-proxy.service';
import { imageFetchService } from '../services/image-fetch.service';
import { llmProxyService } from '../services/llm-proxy.service';
import type { LlmProxyRequest } from '../services/llm-proxy.service';
import { exportLongBatch, previewLongExportImage } from '../services/comic-long-export.service';
import { listSystemFonts } from '../services/system-font.service';

export function registerComicIpc(): void {
  // ========== 数据库：AppSettings ==========

  ipcMain.handle('comic:db:getAppSettings', () => {
    return comicDbService.getAppSettings();
  });

  ipcMain.handle('comic:db:saveAppSettings', (_e, settings: any) => {
    comicDbService.saveAppSettings(settings);
    return { success: true };
  });

  // ========== 数据库：Projects ==========

  ipcMain.handle('comic:db:getAllProjects', () => {
    return comicDbService.getAllProjects();
  });

  ipcMain.handle('comic:db:getProject', (_e, id: string) => {
    return comicDbService.getProject(id);
  });

  ipcMain.handle('comic:db:saveProject', async (_e, project: any) => {
    // 主进程写盘时会把内联图片外置，返回外置后的 project 供渲染层整体替换
    const saved = await comicDbService.saveProject(project);
    return { success: true, project: saved };
  });

  ipcMain.handle('comic:db:deleteProject', async (_e, id: string) => {
    await comicDbService.deleteProjectCascade(id);
    return { success: true };
  });

  // ========== 数据库：ModelConfigs ==========

  ipcMain.handle('comic:db:getAllModelConfigs', () => {
    return comicDbService.getAllModelConfigs();
  });

  ipcMain.handle('comic:db:saveModelConfig', (_e, config: any) => {
    comicDbService.saveModelConfig(config);
    return { success: true };
  });

  ipcMain.handle('comic:db:deleteModelConfig', (_e, id: string) => {
    comicDbService.deleteModelConfig(id);
    return { success: true };
  });

  // ========== 数据库：PromptTemplates ==========

  ipcMain.handle('comic:db:getAllPromptTemplates', () => {
    return comicDbService.getAllPromptTemplates();
  });

  ipcMain.handle('comic:db:savePromptTemplate', (_e, template: any) => {
    comicDbService.savePromptTemplate(template);
    return { success: true };
  });

  ipcMain.handle('comic:db:deletePromptTemplate', (_e, id: string) => {
    comicDbService.deletePromptTemplate(id);
    return { success: true };
  });

  // ========== 数据库：ProjectAssets ==========

  ipcMain.handle('comic:db:getProjectAssetsByProjectId', (_e, projectId: string) => {
    return comicDbService.getProjectAssetsByProjectId(projectId);
  });

  ipcMain.handle('comic:db:getAllProjectAssets', () => {
    return comicDbService.getAllProjectAssets();
  });

  ipcMain.handle('comic:db:saveProjectAsset', async (_e, asset: any) => {
    await comicDbService.saveProjectAsset(asset);
    return { success: true };
  });

  ipcMain.handle('comic:db:deleteProjectAsset', async (_e, id: string) => {
    await comicDbService.deleteProjectAsset(id);
    return { success: true };
  });

  ipcMain.handle('comic:db:deleteProjectAssetsByProjectId', async (_e, projectId: string) => {
    await comicDbService.deleteProjectAssetsByProjectId(projectId);
    return { success: true };
  });

  // ========== 数据库：Materials ==========

  ipcMain.handle('comic:db:getAllMaterials', () => {
    return comicDbService.getAllMaterials();
  });

  ipcMain.handle('comic:db:getMaterialsByProjectId', (_e, projectId: string) => {
    return comicDbService.getMaterialsByProjectId(projectId);
  });

  ipcMain.handle('comic:db:saveMaterial', async (_e, material: any) => {
    await comicDbService.saveMaterial(material);
    return { success: true };
  });

  ipcMain.handle('comic:db:deleteMaterial', async (_e, id: string) => {
    await comicDbService.deleteMaterial(id);
    return { success: true };
  });

  // ========== 数据库：GenerationTasks ==========

  ipcMain.handle('comic:db:getGenerationTasksByProjectId', (_e, projectId: string) => {
    return comicDbService.getGenerationTasksByProjectId(projectId);
  });

  ipcMain.handle('comic:db:saveGenerationTask', (_e, task: any) => {
    comicDbService.saveGenerationTask(task);
    return { success: true };
  });

  ipcMain.handle('comic:db:deleteGenerationTask', (_e, id: string) => {
    comicDbService.deleteGenerationTask(id);
    return { success: true };
  });

  ipcMain.handle('comic:db:deleteGenerationTasksByProjectId', (_e, projectId: string) => {
    comicDbService.deleteGenerationTasksByProjectId(projectId);
    return { success: true };
  });

  // ========== 图片上传 ==========

  ipcMain.handle('comic:upload', (_e, request: any) => {
    return comicUploadService.uploadImage(request);
  });

  ipcMain.handle('comic:uploadFromUrl', (_e, imageUrl: string, options?: any) => {
    return comicUploadService.uploadImageFromUrl(imageUrl, options);
  });

  // ========== 图片下载 ==========

  ipcMain.handle('comic:downloadSingle', (_e, url: string, filename?: string, showInFolder?: boolean) => {
    return comicDownloadService.downloadSingle(url, filename, showInFolder);
  });

  ipcMain.handle('comic:downloadBatch', (_e, request: any) => {
    return comicDownloadService.downloadBatch(request);
  });

  // ========== 长篇导出发布（水印 / 页码 / 纹理 / 物理清洗） ==========

  ipcMain.handle('comic:db:getExportSettings', (_e, projectId: string, chapterId?: string) => {
    return comicDbService.getProjectExportSettings(projectId, chapterId);
  });

  ipcMain.handle('comic:db:saveExportSettings', (_e, projectId: string, settings: any, chapterId?: string) => {
    const success = comicDbService.saveProjectExportSettings(projectId, settings, chapterId);
    return { success };
  });

  // 导出方案：项目级、跨章节复用
  ipcMain.handle('comic:db:getExportPresets', (_e, projectId: string) => {
    return comicDbService.getProjectExportPresets(projectId);
  });

  ipcMain.handle('comic:db:saveExportPresets', (_e, projectId: string, presets: any[]) => {
    const success = comicDbService.saveProjectExportPresets(projectId, presets);
    return { success };
  });

  // 预览：只渲染不落盘（拖水印时高频调用）
  ipcMain.handle('comic:longExportPreview', (_e, request: any) => {
    return previewLongExportImage(request);
  });

  // 本机已安装字体族名（水印 / 页码字体下拉）
  ipcMain.handle('comic:listFonts', () => listSystemFonts());

  // 批量导出：进度按事件推回发起窗口（不阻塞 invoke 返回值）
  ipcMain.handle('comic:longExportStart', (event, request: any) => {
    const sender = event.sender;
    return exportLongBatch(request, (progress) => {
      if (!sender.isDestroyed()) sender.send('comic:longExportProgress', progress);
    });
  });

  // ========== 远端图片取字节（渲染进程 fetch 会被 CORS 拦掉） ==========

  ipcMain.handle('comic:fetchImageBase64', (_e, url: string) => {
    return imageFetchService.fetchAsBase64(url);
  });

  // ========== OpenAI 代理 ==========

  ipcMain.handle('comic:openaiProxy', (_e, request: any) => {
    return comicOpenaiProxyService.proxy(request);
  });

  // ========== LLM 转发（绕过渲染进程 CORS 限制） ==========

  ipcMain.handle('comic:llmFetchStart', (event, request: LlmProxyRequest) => {
    const sender = event.sender;
    return llmProxyService.start(request, (chunkEvent) => {
      if (!sender.isDestroyed()) {
        sender.send('comic:llmFetchEvent', chunkEvent);
      }
    });
  });

  ipcMain.on('comic:llmFetchAbort', (_e, requestId: string) => {
    llmProxyService.abort(requestId);
  });

  // ========== 文件管理 ==========

  ipcMain.handle('comic:showInFolder', (_e, filePath: string) => {
    shell.showItemInFolder(filePath);
    return { success: true };
  });
}
