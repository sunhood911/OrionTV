import { create } from "zustand";
import { SettingsManager } from "@/services/storage";
import { api, ServerConfig } from "@/services/api";
import { storageConfig } from "@/services/storageConfig";
import Logger from "@/utils/Logger";

const logger = Logger.withTag('SettingsStore');

// 初始化/配置请求去重，避免多个页面同时触发重复请求
let loadSettingsPromise: Promise<void> | null = null;
let serverConfigPromise: Promise<void> | null = null;

interface SettingsState {
  apiBaseUrl: string;
  m3uUrl: string;
  remoteInputEnabled: boolean;
  videoSource: {
    enabledAll: boolean;
    sources: {
      [key: string]: boolean;
    };
  };
  isModalVisible: boolean;
  serverConfig: ServerConfig | null;
  isLoadingServerConfig: boolean;
  initialized: boolean;
  loadSettings: () => Promise<void>;
  fetchServerConfig: () => Promise<void>;
  setApiBaseUrl: (url: string) => void;
  setM3uUrl: (url: string) => void;
  setRemoteInputEnabled: (enabled: boolean) => void;
  saveSettings: () => Promise<void>;
  setVideoSource: (config: { enabledAll: boolean; sources: { [key: string]: boolean } }) => void;
  showModal: () => void;
  hideModal: () => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  apiBaseUrl: "",
  m3uUrl: "",
  liveStreamSources: [],
  remoteInputEnabled: false,
  isModalVisible: false,
  serverConfig: null,
  isLoadingServerConfig: false,
  initialized: false,
  videoSource: {
    enabledAll: true,
    sources: {},
  },
  loadSettings: () => {
    if (get().initialized) return Promise.resolve();
    if (loadSettingsPromise) return loadSettingsPromise;

    const task = (async () => {
      try {
        const settings = await SettingsManager.get();
        const hasApiBaseUrl = Boolean(settings.apiBaseUrl);
        set({
          apiBaseUrl: settings.apiBaseUrl,
          m3uUrl: settings.m3uUrl,
          remoteInputEnabled: settings.remoteInputEnabled || false,
          videoSource: settings.videoSource || {
            enabledAll: true,
            sources: {},
          },
          ...(hasApiBaseUrl ? { isLoadingServerConfig: true } : {}),
        });
        if (hasApiBaseUrl) {
          api.setBaseUrl(settings.apiBaseUrl);
          await get().fetchServerConfig();
        }
      } finally {
        set({ initialized: true });
      }
    })();

    const promise = task.finally(() => {
      loadSettingsPromise = null;
    });
    loadSettingsPromise = promise;
    return promise;
  },
  fetchServerConfig: () => {
    if (serverConfigPromise) return serverConfigPromise;

    set({ isLoadingServerConfig: true });
    const task = (async () => {
      try {
        const config = await api.getServerConfig();
        if (config) {
          storageConfig.setStorageType(config.StorageType);
          set({ serverConfig: config, isLoadingServerConfig: false });
        } else {
          set({ serverConfig: null, isLoadingServerConfig: false });
        }
      } catch (error) {
        set({ serverConfig: null, isLoadingServerConfig: false });
        logger.error("Failed to fetch server config:", error);
      }
    })();

    const promise = task.finally(() => {
      serverConfigPromise = null;
    });
    serverConfigPromise = promise;
    return promise;
  },
  setApiBaseUrl: (url) => set({ apiBaseUrl: url }),
  setM3uUrl: (url) => set({ m3uUrl: url }),
  setRemoteInputEnabled: (enabled) => set({ remoteInputEnabled: enabled }),
  setVideoSource: (config) => set({ videoSource: config }),
  saveSettings: async () => {
    const { apiBaseUrl, m3uUrl, remoteInputEnabled, videoSource } = get();

    let processedApiBaseUrl = apiBaseUrl.trim();
    if (processedApiBaseUrl.endsWith("/")) {
      processedApiBaseUrl = processedApiBaseUrl.slice(0, -1);
    }

    if (!/^https?:\/\//i.test(processedApiBaseUrl)) {
      const hostPart = processedApiBaseUrl.split("/")[0];
      // Simple check for IP address format.
      const isIpAddress = /^((\d{1,3}\.){3}\d{1,3})(:\d+)?$/.test(hostPart);
      // Check if the domain includes a port.
      const hasPort = /:\d+/.test(hostPart);

      if (isIpAddress || hasPort) {
        processedApiBaseUrl = "http://" + processedApiBaseUrl;
      } else {
        processedApiBaseUrl = "https://" + processedApiBaseUrl;
      }
    }

    await SettingsManager.save({
      apiBaseUrl: processedApiBaseUrl,
      m3uUrl,
      remoteInputEnabled,
      videoSource,
    });
    api.setBaseUrl(processedApiBaseUrl);
    // Also update the URL in the state so the input field shows the processed URL
    set({
      isModalVisible: false,
      apiBaseUrl: processedApiBaseUrl,
      serverConfig: null,
    });
    await get().fetchServerConfig();
  },
  showModal: () => set({ isModalVisible: true }),
  hideModal: () => set({ isModalVisible: false }),
}));
