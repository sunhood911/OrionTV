import { useSettingsStore } from '@/stores/settingsStore';

export interface ApiConfigStatus {
  isConfigured: boolean;
  isValidating: boolean;
  isValid: boolean | null;
  error: string | null;
  needsConfiguration: boolean;
}

/**
 * 服务器配置状态由 settingsStore 统一加载与维护，这里只做状态映射，
 * 不再额外请求 /api/server-config，避免启动阶段重复请求拖慢首屏。
 */
export const useApiConfig = (): ApiConfigStatus => {
  const { apiBaseUrl, serverConfig, isLoadingServerConfig, initialized } = useSettingsStore();

  const hasApiBaseUrl = Boolean(apiBaseUrl && apiBaseUrl.trim());
  const isConfigured = initialized && hasApiBaseUrl;
  const needsConfiguration = initialized && !hasApiBaseUrl;
  const isValidating = !initialized || isLoadingServerConfig;

  let isValid: boolean | null = null;
  let error: string | null = null;

  if (initialized && !isLoadingServerConfig) {
    if (!hasApiBaseUrl) {
      isValid = false;
    } else if (serverConfig) {
      isValid = true;
    } else {
      isValid = false;
      error = '无法获取服务器配置';
    }
  }

  return {
    isConfigured,
    isValidating,
    isValid,
    error,
    needsConfiguration,
  };
};

export const getApiConfigErrorMessage = (status: ApiConfigStatus): string => {
  if (status.needsConfiguration) {
    return '请点击右上角设置按钮，配置您的服务器地址';
  }

  if (status.error) {
    return status.error;
  }

  if (status.isValidating) {
    return '正在验证服务器配置...';
  }

  if (status.isValid === false) {
    return '服务器配置验证失败，请检查设置';
  }

  return '加载失败，请重试';
};
