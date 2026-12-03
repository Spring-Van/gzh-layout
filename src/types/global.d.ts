import type { ImageFile, ProjectConfig, CustomTemplate, CoverTemplate, StyleTemplate, WechatAccount } from './index';
import type { ImageStorageCleanResult, ImageStorageUsage } from './imageStorage';
import type {
  ExtractDownloadProgress,
  ExtractedImage,
  ExtractTask,
  ImageFilterOptions,
} from '../features/extract/types';
import type { PromptStudioPayload } from '../features/prompt-studio/types';
import type {
  ImageRequestLog,
  ImageRequestLogListResult,
  ImageRequestLogQuery,
} from '../modules/image-log/types';

export { };

interface CoverUploadResult {
  mediaId: string;
  url: string;
}
interface ContentImageResult {
  originalPath: string;
  url: string;
}

interface DraftCreateParams {
  title: string;
  thumbMediaId: string;
  author?: string;
  digest?: string;
  content: string;
  contentSourceUrl?: string;
  needOpenComment?: number;
  onlyFansCanComment?: number;
  picCrop2351?: string;
  picCrop11?: string;
}

interface UploadArticleParams {
  title: string;
  coverImagePath: string;
  contentImagePaths: string[];
  author?: string;
  digest?: string;
  picCrop2351?: string;
  picCrop11?: string;
}

interface BatchUploadParams {
  appId: string;
  appSecret: string;
  articles: UploadArticleParams[];
  publish?: boolean;
}

interface ArticleUploadResult {
  title: string;
  draftMediaId: string;
  coverUrl: string;
  publishId?: string;
}

interface BatchUploadResult {
  success: boolean;
  results: ArticleUploadResult[];
  error?: string;
}

interface UploadProgress {
  currentArticleIndex: number;
  totalArticles: number;
  step: 'token' | 'cover' | 'images' | 'draft' | 'publish' | 'done';
  message: string;
}

interface WechatAccountInfo {
  nickname: string;
  headImg: string;
  serviceType: number;
  verifyType: number;
  userName: string;
  alias: string;
  qrcodeUrl: string;
}

interface AuthResult {
  success: boolean;
  accessToken: string;
  expiresIn: number;
  accountInfo: WechatAccountInfo;
}

interface WechatTokenCacheInfo {
  accessToken: string;
  expiresAt: number;
}

interface ImageHistoryRecord {
  id: string;
  url: string;
  prompt: string;
  referenceImages?: string[];
  modelId: string;
  modelName: string;
  aspectRatio: string;
  /** 请求时填写的分辨率（旧记录没有） */
  resolution?: string;
  /** 请求时确定的尺寸快照（比例/预设/自定义宽高） */
  requestedSize?: {
    mode: 'auto' | 'ratio' | 'custom';
    preset?: string;
    ratio: string;
    width?: number;
    height?: number;
    label: string;
    normalized: boolean;
    note?: string;
  };
  quality: string;
  categoryIds: string[];
  /** 是否已收藏（卡片星标） */
  favorited?: boolean;
  createdAt: number;
  /** 异步生图任务 id */
  taskId?: string;
  /** 请求总耗时（毫秒） */
  durationMs?: number;
  /** 接口实际生效的参数 */
  actualParams?: {
    size?: string;
    quality?: string;
    outputFormat?: string;
    revisedPrompt?: string;
    imageCount?: number;
    status?: string;
    progress?: number;
    fileName?: string;
    taskId?: string;
  };
  /** 接口原始响应（渲染层已脱敏） */
  rawResponse?: unknown;
}

declare global {
  interface Window {
    electronAPI: {
      /** 同步原生 UI 主题（Windows 菜单栏 / 标题栏 / 右键菜单） */
      setNativeTheme: (theme: 'light' | 'dark') => void;
      selectFolder: () => Promise<string | null>;
      scanFolder: (folderPath: string) => Promise<ImageFile[]>;
      backupFolder: (sourcePath: string) => Promise<string>;
      calculateMD5: (filePath: string) => Promise<string>;
      splitIntoFolders: (sourcePath: string, images: Array<{ path: string; name: string }>, splitCount: number, folderDate: string) => Promise<string[]>;
      saveBase64Image: (base64Data: string, filename: string) => Promise<string>;
      createCoverFolder: (basePath: string) => Promise<string>;
      saveCoverImage: (coverFolder: string, base64Data: string, filename: string) => Promise<string>;
      deleteCoverFolder: (coverFolder: string) => Promise<void>;
      deleteCoverImage: (filePath: string) => Promise<void>;
      convertWebpImages: (sourcePath: string, webpImages: Array<{ path: string; name: string }>, backupEnabled: boolean) => Promise<Record<string, string>>;
      renameFolderToTitle: (oldFolderPath: string, newFolderName: string) => Promise<string>;
      imageHistory: {
        load: () => Promise<ImageHistoryRecord[]>;
        save: (history: ImageHistoryRecord[]) => Promise<ImageHistoryRecord[]>;
      };
      imageStorage: {
        usage: () => Promise<ImageStorageUsage>;
        clean: () => Promise<ImageStorageCleanResult>;
      };
      promptStudio: {
        load: () => Promise<PromptStudioPayload | null>;
        save: (data: PromptStudioPayload) => Promise<{ success: boolean }>;
      };
      imageRequestLog: {
        append: (record: ImageRequestLog) => Promise<void>;
        update: (record: ImageRequestLog) => Promise<void>;
        list: (query: ImageRequestLogQuery) => Promise<ImageRequestLogListResult>;
        get: (id: string) => Promise<ImageRequestLog | null>;
        remove: (id: string) => Promise<void>;
        clear: () => Promise<void>;
      };
      db: {
        init: () => Promise<{ success: boolean }>;
        getAllProjects: () => Promise<ProjectConfig[]>;
        getProject: (projectId: string) => Promise<ProjectConfig | null>;
        saveProject: (project: ProjectConfig) => Promise<{ success: boolean }>;
        deleteProject: (projectId: string) => Promise<{ success: boolean }>;
        getAllTemplates: () => Promise<CustomTemplate[]>;
        saveTemplate: (template: CustomTemplate) => Promise<{ success: boolean }>;
        deleteTemplate: (templateId: string) => Promise<{ success: boolean }>;
        getAllCoverTemplates: () => Promise<CoverTemplate[]>;
        saveCoverTemplate: (template: CoverTemplate) => Promise<{ success: boolean }>;
        deleteCoverTemplate: (templateId: string) => Promise<{ success: boolean }>;
        getAllStyleTemplates: () => Promise<StyleTemplate[]>;
        saveStyleTemplate: (template: StyleTemplate) => Promise<{ success: boolean }>;
        deleteStyleTemplate: (templateId: string) => Promise<{ success: boolean }>;
        getAllWechatAccounts: () => Promise<WechatAccount[]>;
        getWechatAccount: (accountId: string) => Promise<WechatAccount | null>;
        getActiveWechatAccount: () => Promise<WechatAccount | null>;
        getDefaultSyncWechatAccount: () => Promise<WechatAccount | null>;
        saveWechatAccount: (account: WechatAccount) => Promise<{ success: boolean }>;
        setActiveWechatAccount: (accountId: string) => Promise<{ success: boolean }>;
        setDefaultSyncWechatAccount: (accountId: string) => Promise<{ success: boolean }>;
        deleteWechatAccount: (accountId: string) => Promise<{ success: boolean }>;
      };
      wechat: {
        getAccessToken: (appId: string, appSecret: string) => Promise<string>;
        clearTokenCache: () => Promise<void>;
        getAccountInfo: (accessToken: string) => Promise<WechatAccountInfo>;
        authenticate: (appId: string, appSecret: string) => Promise<AuthResult>;
        verifyToken: (accessToken: string) => Promise<boolean>;
        getTokenCacheInfo: () => Promise<WechatTokenCacheInfo | null>;
        uploadCoverImage: (accessToken: string, imagePath: string) => Promise<CoverUploadResult>;
        uploadContentImage: (accessToken: string, imagePath: string) => Promise<ContentImageResult>;
        batchUploadContentImages: (accessToken: string, imagePaths: string[]) => Promise<ContentImageResult[]>;
        createDraft: (accessToken: string, params: DraftCreateParams) => Promise<string>;
        publishDraft: (accessToken: string, draftMediaId: string) => Promise<string>;
        buildArticleHtml: (title: string, imageUrls: string[]) => Promise<string>;
        calculateCropParams: (originalRatio?: number) => Promise<{ pic_crop_235_1: string; pic_crop_1_1: string }>;
        batchUpload: (params: BatchUploadParams) => Promise<BatchUploadResult>;
        onUploadProgress: (callback: (progress: UploadProgress) => void) => () => void;
      };
      extract: {
        parseUrl: (url: string) => Promise<ExtractTask>;
        parseUrls: (urls: string[]) => Promise<ExtractTask[]>;
        downloadImages: (images: ExtractedImage[], savePath: string) => Promise<ExtractedImage[]>;
        filterAndDownloadImages: (
          images: ExtractedImage[],
          savePath: string,
          filterOptions: ImageFilterOptions,
        ) => Promise<ExtractedImage[]>;
        detectPlatform: (url: string) => Promise<string>;
        proxyImage: (url: string) => Promise<string>;
        onDownloadProgress: (callback: (progress: ExtractDownloadProgress) => void) => () => void;
        onLog: (callback: (message: string) => void) => () => void;
      };
    };
  }
}
