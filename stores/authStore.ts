import { create } from "zustand";
import Cookies from "@react-native-cookies/cookies";
import { api } from "@/services/api";
import { useSettingsStore } from "./settingsStore";
import Toast from "react-native-toast-message";
import Logger from "@/utils/Logger";

const logger = Logger.withTag('AuthStore');

// 并发调用去重，避免启动阶段多个位置同时校验登录态
let loginCheckPromise: Promise<void> | null = null;

interface AuthState {
  isLoggedIn: boolean;
  isLoginModalVisible: boolean;
  showLoginModal: () => void;
  hideLoginModal: () => void;
  checkLoginStatus: (apiBaseUrl?: string) => Promise<void>;
  logout: () => Promise<void>;
}

const useAuthStore = create<AuthState>((set) => ({
  isLoggedIn: false,
  isLoginModalVisible: false,
  showLoginModal: () => set({ isLoginModalVisible: true }),
  hideLoginModal: () => set({ isLoginModalVisible: false }),
  checkLoginStatus: (apiBaseUrl?: string) => {
    if (loginCheckPromise) return loginCheckPromise;

    const task = (async () => {
      try {
        // 先等待设置与服务器配置加载完成，避免 apiBaseUrl/storageType 尚未就绪
        if (!useSettingsStore.getState().initialized) {
          await useSettingsStore.getState().loadSettings();
        }

        const settingsState = useSettingsStore.getState();
        const baseUrl = api.baseURL || settingsState.apiBaseUrl || apiBaseUrl || "";
        if (!baseUrl) {
          set({ isLoggedIn: false, isLoginModalVisible: false });
          return;
        }

        const serverConfig = settingsState.serverConfig;
        if (!serverConfig?.StorageType) {
          set({ isLoggedIn: false });
          Toast.show({ type: "error", text1: "请检查网络或者服务器地址是否可用" });
          return;
        }

        const cookies = await Cookies.get(baseUrl);
        if (serverConfig.StorageType === "localstorage" && !cookies.auth) {
          try {
            const loginResult = await api.login();
            if (loginResult && loginResult.ok) {
              set({ isLoggedIn: true, isLoginModalVisible: false });
            } else {
              set({ isLoggedIn: false, isLoginModalVisible: true });
            }
          } catch {
            set({ isLoggedIn: false, isLoginModalVisible: true });
          }
        } else {
          const isLoggedIn = !!cookies?.auth;
          set({ isLoggedIn });
          if (!isLoggedIn) {
            set({ isLoginModalVisible: true });
          } else {
            set({ isLoginModalVisible: false });
          }
        }
      } catch (error) {
        logger.error("Failed to check login status:", error);
        if (error instanceof Error && error.message === "UNAUTHORIZED") {
          set({ isLoggedIn: false, isLoginModalVisible: true });
        } else {
          set({ isLoggedIn: false });
        }
      }
    })();

    const promise = task.finally(() => {
      loginCheckPromise = null;
    });
    loginCheckPromise = promise;
    return promise;
  },
  logout: async () => {
    try {
      await Cookies.clearAll();
      set({ isLoggedIn: false, isLoginModalVisible: true });
    } catch (error) {
      logger.error("Failed to logout:", error);
    }
  },
}));

export default useAuthStore;
