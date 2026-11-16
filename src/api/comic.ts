/**
 * Comic 模块前端 API 封装
 * 统一封装 window.electronAPI.comic 调用，提供类型安全
 * 供 comic 模块的 services / stores / views 使用
 */

import type {
  ComicProject,
  ModelConfig,
  PromptTemplate,
  ProjectAsset,
  MaterialItem,
  GenerationTask,
} from '../modules/comic/types';
import type { ImageStorageCleanResult, ImageStorageUsage } from '../types/imageStorage';

export interface ComicAppSettings {
  exportDir?: string;
  picgoApiKey?: string;
}

/** 获取 electronAPI 的 comic 命名空间 */
function getComicApi() {
  const api = (window as any).electronAPI?.comic;
  if (!api) {
    throw new Error('electronAPI.comic 未注入，请检查 preload 脚本');
  }
  return api;
}

/** 获取磁盘图片统计命名空间（挂在 electronAPI 顶层，不在 comic 下） */
function getImageStorageApi() {
  const api = (window as any).electronAPI?.imageStorage;
  if (!api) {
    throw new Error('electronAPI.imageStorage 未注入，请检查 preload 脚本');
  }
  return api;
}

/** 数据库操作封装 */
export const comicDb = {
  // Projects
  getAllProjects: (): Promise<ComicProject[]> => getComicApi().db.getAllProjects(),
  getProject: (id: string): Promise<ComicProject | null> => getComicApi().db.getProject(id),
  saveProject: (project: ComicProject): Promise<{ success: boolean; project: ComicProject }> =>
    getComicApi().db.saveProject(project),
  deleteProject: (id: string): Promise<{ success: boolean }> => getComicApi().db.deleteProject(id),

  // ModelConfigs
  getAllModelConfigs: (): Promise<ModelConfig[]> => getComicApi().db.getAllModelConfigs(),
  saveModelConfig: (config: ModelConfig): Promise<{ success: boolean }> => getComicApi().db.saveModelConfig(config),
  deleteModelConfig: (id: string): Promise<{ success: boolean }> => getComicApi().db.deleteModelConfig(id),

  // PromptTemplates
  getAllPromptTemplates: (): Promise<PromptTemplate[]> => getComicApi().db.getAllPromptTemplates(),
  savePromptTemplate: (template: PromptTemplate): Promise<{ success: boolean }> => getComicApi().db.savePromptTemplate(template),
  deletePromptTemplate: (id: string): Promise<{ success: boolean }> => getComicApi().db.deletePromptTemplate(id),

  // ProjectAssets
  getProjectAssetsByProjectId: (projectId: string): Promise<ProjectAsset[]> => getComicApi().db.getProjectAssetsByProjectId(projectId),
  getAllProjectAssets: (): Promise<ProjectAsset[]> => getComicApi().db.getAllProjectAssets(),
  saveProjectAsset: (asset: ProjectAsset): Promise<{ success: boolean }> => getComicApi().db.saveProjectAsset(asset),
  deleteProjectAsset: (id: string): Promise<{ success: boolean }> => getComicApi().db.deleteProjectAsset(id),
  deleteProjectAssetsByProjectId: (projectId: string): Promise<{ success: boolean }> => getComicApi().db.deleteProjectAssetsByProjectId(projectId),

  // Materials
  getAllMaterials: (): Promise<MaterialItem[]> => getComicApi().db.getAllMaterials(),
  getMaterialsByProjectId: (projectId: string): Promise<MaterialItem[]> => getComicApi().db.getMaterialsByProjectId(projectId),
  saveMaterial: (material: MaterialItem): Promise<{ success: boolean }> => getComicApi().db.saveMaterial(material),
  deleteMaterial: (id: string): Promise<{ success: boolean }> => getComicApi().db.deleteMaterial(id),

  // GenerationTasks
  getGenerationTasksByProjectId: (projectId: string): Promise<GenerationTask[]> => getComicApi().db.getGenerationTasksByProjectId(projectId),
  saveGenerationTask: (task: GenerationTask): Promise<{ success: boolean }> => getComicApi().db.saveGenerationTask(task),
  deleteGenerationTask: (id: string): Promise<{ success: boolean }> => getComicApi().db.deleteGenerationTask(id),
  deleteGenerationTasksByProjectId: (projectId: string): Promise<{ success: boolean }> => getComicApi().db.deleteGenerationTasksByProjectId(projectId),

  // AppSettings
  getAppSettings: (): Promise<ComicAppSettings> => getComicApi().db.getAppSettings(),
  saveAppSettings: (settings: ComicAppSettings): Promise<{ success: boolean }> => getComicApi().db.saveAppSettings(settings),
};

/** 图片上传封装 */
export const comicUpload = {
  uploadImage: (request: {
    base64: string;
    filename: string;
    mimetype: string;
    options?: any;
  }) => getComicApi().upload(request),
  uploadImageFromUrl: (imageUrl: string, options?: any) => getComicApi().uploadFromUrl(imageUrl, options),
};

/** 图片下载封装 */
export const comicDownload = {
  downloadSingle: (url: string, filename?: string, showInFolder?: boolean) =>
    getComicApi().downloadSingle(url, filename, showInFolder),
  downloadBatch: (request: any) => getComicApi().downloadBatch(request),
};

/**
 * 长篇「导出发布」封装。
 *
 * 预览与真导出都跑在**主进程**（sharp + 文件系统），这里只负责转发。
 * 预览刻意不落盘：拖水印会高频触发，落盘会留一堆临时文件。
 */
export const comicLongExport = {
  /** 读某章节存的导出设置（没有该章节记录时回落项目级默认值，仍没有返回 null） */
  getSettings: (projectId: string, chapterId?: string): Promise<import('../modules/comic/types').LongExportSettings | null> =>
    getComicApi().db.getExportSettings(projectId, chapterId),
  saveSettings: (projectId: string, settings: unknown, chapterId?: string): Promise<{ success: boolean; coverImage?: string }> =>
    getComicApi().db.saveExportSettings(projectId, settings, chapterId),
  /** 项目级「导出方案」列表（跨章节复用） */
  getPresets: (projectId: string): Promise<import('../modules/comic/types').LongExportPreset[]> =>
    getComicApi().db.getExportPresets(projectId),
  savePresets: (projectId: string, presets: unknown[]): Promise<{ success: boolean }> =>
    getComicApi().db.saveExportPresets(projectId, presets),
  preview: (request: {
    url: string
    settings: unknown
    pageText: string
    stage?: 'base' | 'final'
    maxSize?: number
  }): Promise<{
    success: boolean
    dataUrl?: string
    width?: number
    height?: number
    error?: string
  }> => getComicApi().longExportPreview(request),
  run: (request: {
    items: Array<{ url: string; pageNumber: number; skipOverlays?: boolean }>
    folderName: string
    settings: unknown
    seed?: number
  }): Promise<{
    success: boolean
    outputDir?: string
    folderPath?: string
    zipPath?: string
    count: number
    failed: Array<{ url: string; error: string }>
    error?: string
  }> => getComicApi().longExportStart(request),
  /** 导出进度（渲染 / 打包 / 完成），返回取消订阅函数 */
  onProgress: (callback: (progress: {
    phase: 'rendering' | 'packing' | 'done'
    done: number
    total: number
    current?: string
    error?: string
  }) => void): (() => void) => getComicApi().onLongExportProgress(callback),
  /** 本机已安装字体族名（水印 / 页码字体下拉） */
  listFonts: (): Promise<string[]> => getComicApi().listFonts(),
};

/** 远端图片取字节（主进程下载，绕开渲染进程的 CORS 限制） */
export const comicImage = {  fetchBase64: (
    url: string,
  ): Promise<{ success: boolean; base64?: string; mimetype?: string; error?: string }> =>
    getComicApi().fetchImageBase64(url),
};

/** OpenAI 代理封装 */
export const comicProxy = {
  proxy: (request: any) => getComicApi().openaiProxy(request),
};

/** 文件管理封装 */
export const comicFile = {
  showInFolder: (filePath: string) => getComicApi().showInFolder(filePath),
};

/** 磁盘图片占用与孤儿清理（系统设置 · 存储与上传） */
export const comicImageStorage = {
  /** 统计两套图片目录的占用（不删文件） */
  getUsage: (): Promise<ImageStorageUsage> => getImageStorageApi().usage(),
  /** 真删两套目录里的孤儿图片，返回清理后的占用与本次回收量 */
  cleanOrphans: (): Promise<ImageStorageCleanResult> => getImageStorageApi().clean(),
};
