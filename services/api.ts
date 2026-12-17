// region: --- Interface Definitions ---
export interface DoubanItem {
  title: string;
  poster: string;
  rate?: string;
  year?: string;
}

export interface DoubanResponse {
  code: number;
  message: string;
  list: DoubanItem[];
}

interface DirectDoubanItem {
  title?: string;
  year?: string | number;
  type?: string;
  pic?: {
    large?: string;
    normal?: string;
  };
  rating?: {
    value?: number | string;
  };
}

export interface VideoDetail {
  id: string;
  title: string;
  poster: string;
  source: string;
  source_name: string;
  desc?: string;
  type?: string;
  year?: string;
  area?: string;
  director?: string;
  actor?: string;
  remarks?: string;
}

export interface SearchResult {
  id: number;
  title: string;
  poster: string;
  episodes: string[];
  source: string;
  source_name: string;
  class?: string;
  year: string;
  desc?: string;
  type_name?: string;
}

export interface Favorite {
  cover: string;
  title: string;
  source_name: string;
  total_episodes: number;
  search_title: string;
  year: string;
  save_time?: number;
}

export interface PlayRecord {
  title: string;
  source_name: string;
  cover: string;
  index: number;
  total_episodes: number;
  play_time: number;
  total_time: number;
  save_time: number;
  year: string;
}

export interface ApiSite {
  key: string;
  api: string;
  name: string;
  detail?: string;
}

export interface ServerConfig {
  SiteName: string;
  StorageType: "localstorage" | "redis" | string;
}

export class API {
  public baseURL: string = "";

  constructor(baseURL?: string) {
    if (baseURL) {
      this.baseURL = baseURL;
    }
  }

  public setBaseUrl(url: string) {
    this.baseURL = url;
  }

  private async _fetch(
    url: string,
    options: RequestInit = {},
    timeoutMs = 20000
  ): Promise<Response> {
    if (!this.baseURL) {
      throw new Error("API_URL_NOT_SET");
    }

    // 统一超时控制，避免服务器无响应时请求永久挂起
    const controller = new AbortController();
    const externalSignal = options.signal;
    const onExternalAbort = () => controller.abort();
    let timedOut = false;

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort);
      }
    }

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(`${this.baseURL}${url}`, {
        ...options,
        signal: controller.signal,
      });

      if (response.status === 401) {
        throw new Error("UNAUTHORIZED");
      }

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return response;
    } catch (error) {
      if (timedOut && !(externalSignal && externalSignal.aborted)) {
        throw new Error("Request timeout");
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }
  }

  // 直连/镜像获取豆瓣筛选数据（服务端接口失败时的兜底）
  private async _fetchDoubanJson(
    url: string,
    signal: AbortSignal | undefined,
    timeoutMs = 8000
  ): Promise<any> {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", onExternalAbort);
      }
    }

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
          Referer: "https://movie.douban.com/",
          Accept: "application/json, text/plain, */*",
        },
      });
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      if (timedOut && !(signal && signal.aborted)) {
        throw new Error("Request timeout");
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      if (signal) {
        signal.removeEventListener("abort", onExternalAbort);
      }
    }
  }

  private async _fetchDoubanRecommendsDirect(
    params: {
      kind: "movie" | "tv";
      pageLimit?: number;
      pageStart?: number;
      category?: string;
      format?: string;
      region?: string;
      year?: string;
      platform?: string;
      sort?: string;
      label?: string;
    },
    signal?: AbortSignal
  ): Promise<DoubanResponse> {
    const {
      kind,
      pageLimit = 20,
      pageStart = 0,
      category = "",
      format = "",
      region = "",
      year = "",
      platform = "",
      sort = "",
      label = "",
    } = params;

    const selectedCategories: Record<string, string> = { 类型: category };
    if (format) selectedCategories["形式"] = format;
    if (region) selectedCategories["地区"] = region;

    const tags: string[] = [];
    if (category) tags.push(category);
    if (!category && format) tags.push(format);
    if (label) tags.push(label);
    if (region) tags.push(region);
    if (year) tags.push(year);
    if (platform) tags.push(platform);

    const queryParts: Array<[string, string]> = [
      ["refresh", "0"],
      ["start", String(pageStart)],
      ["count", String(pageLimit)],
      ["selected_categories", JSON.stringify(selectedCategories)],
      ["uncollect", "false"],
      ["score_range", "0,10"],
      ["tags", tags.join(",")],
    ];
    if (sort && sort !== "T") {
      queryParts.push(["sort", sort]);
    }
    const query = queryParts
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("&");

    const hosts = [
      "https://m.douban.com",
      "https://m.douban.cmliussss.net",
      "https://m.douban.cmliussss.com",
    ];

    let lastError: unknown = null;
    for (const host of hosts) {
      if (signal?.aborted) {
        throw new Error("Request aborted");
      }
      try {
        const data = await this._fetchDoubanJson(
          `${host}/rexxar/api/v2/${kind}/recommend?${query}`,
          signal
        );
        if (data && Array.isArray(data.items)) {
          const list = (data.items as DirectDoubanItem[])
            .filter(
              (item) => item && (item.type === "movie" || item.type === "tv")
            )
            .map((item) => {
              const rating = Number(item.rating?.value);
              return {
                title: String(item.title ?? ""),
                poster: item.pic?.normal || item.pic?.large || "",
                rate:
                  Number.isFinite(rating) && rating > 0
                    ? rating.toFixed(1)
                    : "",
                year: String(item.year ?? ""),
              };
            });
          return {
            code: 200,
            message: "获取成功",
            list,
          };
        }
        lastError = new Error("INVALID_RESPONSE");
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("获取豆瓣数据失败");
  }

  // 对筛选接口做一次容错重试，降低偶发超时/上游 5xx 导致的“加载报错”
  private async _fetchWithRetry(
    url: string,
    options: RequestInit = {},
    timeoutMs = 20000,
    retries = 1
  ): Promise<Response> {
    try {
      return await this._fetch(url, options, timeoutMs);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const aborted = options.signal?.aborted;
      const noRetry =
        retries <= 0 ||
        aborted ||
        message === "API_URL_NOT_SET" ||
        message === "UNAUTHORIZED" ||
        message === "Request timeout" ||
        /^HTTP error! status: 4\d\d/.test(message);
      if (noRetry) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      return this._fetchWithRetry(url, options, timeoutMs, retries - 1);
    }
  }

  async getServerConfig(): Promise<ServerConfig> {
    const response = await this._fetch("/api/server-config", {}, 8000);
    return response.json();
  }

  async login(username?: string | undefined, password?: string): Promise<{ ok: boolean }> {
    const response = await this._fetch(
      "/api/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      },
      15000
    );
    return response.json();
  }

  async getFavorites(key?: string): Promise<Record<string, Favorite> | Favorite | null> {
    const url = key ? `/api/favorites?key=${encodeURIComponent(key)}` : "/api/favorites";
    const response = await this._fetch(url);
    return response.json();
  }

  async addFavorite(key: string, favorite: Omit<Favorite, "save_time">): Promise<{ success: boolean }> {
    const response = await this._fetch("/api/favorites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, favorite }),
    });
    return response.json();
  }

  async deleteFavorite(key?: string): Promise<{ success: boolean }> {
    const url = key ? `/api/favorites?key=${encodeURIComponent(key)}` : "/api/favorites";
    const response = await this._fetch(url, { method: "DELETE" });
    return response.json();
  }

  async getPlayRecords(): Promise<Record<string, PlayRecord>> {
    const response = await this._fetch("/api/playrecords");
    return response.json();
  }

  async savePlayRecord(key: string, record: Omit<PlayRecord, "save_time">): Promise<{ success: boolean }> {
    const response = await this._fetch("/api/playrecords", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, record }),
    });
    return response.json();
  }

  async deletePlayRecord(key?: string): Promise<{ success: boolean }> {
    const url = key ? `/api/playrecords?key=${encodeURIComponent(key)}` : "/api/playrecords";
    const response = await this._fetch(url, { method: "DELETE" });
    return response.json();
  }

  async getSearchHistory(): Promise<string[]> {
    const response = await this._fetch("/api/searchhistory");
    return response.json();
  }

  async addSearchHistory(keyword: string): Promise<string[]> {
    const response = await this._fetch("/api/searchhistory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyword }),
    });
    return response.json();
  }

  async deleteSearchHistory(keyword?: string): Promise<{ success: boolean }> {
    const url = keyword ? `/api/searchhistory?keyword=${keyword}` : "/api/searchhistory";
    const response = await this._fetch(url, { method: "DELETE" });
    return response.json();
  }

  getImageProxyUrl(imageUrl: string): string {
    return `${this.baseURL}/api/image-proxy?url=${encodeURIComponent(imageUrl)}`;
  }

  async getDoubanData(
    type: "movie" | "tv",
    tag: string,
    pageSize: number = 16,
    pageStart: number = 0,
    signal?: AbortSignal
  ): Promise<DoubanResponse> {
    const url = `/api/douban?type=${type}&tag=${encodeURIComponent(tag)}&pageSize=${pageSize}&pageStart=${pageStart}`;
    const response = await this._fetchWithRetry(url, { signal }, 15000);
    return response.json();
  }

  async getDoubanRecommends(params: {
    kind: "movie" | "tv";
    pageLimit?: number;
    pageStart?: number;
    category?: string;
    format?: string;
    region?: string;
    year?: string;
    platform?: string;
    sort?: string;
    label?: string;
  }, signal?: AbortSignal): Promise<DoubanResponse> {
    const {
      kind,
      pageLimit = 20,
      pageStart = 0,
      category = "",
      format = "",
      region = "",
      year = "",
      platform = "",
      sort = "",
      label = "",
    } = params;
    const url =
      `/api/douban/recommends?kind=${encodeURIComponent(kind)}` +
      `&limit=${pageLimit}&start=${pageStart}` +
      `&category=${encodeURIComponent(category)}` +
      `&format=${encodeURIComponent(format)}` +
      `&region=${encodeURIComponent(region)}` +
      `&year=${encodeURIComponent(year)}` +
      `&platform=${encodeURIComponent(platform)}` +
      `&sort=${encodeURIComponent(sort)}` +
      `&label=${encodeURIComponent(label)}`;

    // 优先走 MoonTV 服务端；服务端无法访问豆瓣时退回直连/镜像，避免“服务内部错误”
    try {
      const response = await this._fetch(url, { signal }, 12000);
      const data = (await response.json()) as DoubanResponse;
      if (data && Array.isArray(data.list)) {
        return data;
      }
      throw new Error("INVALID_RESPONSE");
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      return this._fetchDoubanRecommendsDirect(params, signal);
    }
  }

  async searchVideos(query: string): Promise<{ results: SearchResult[] }> {
    const url = `/api/search?q=${encodeURIComponent(query)}`;
    const response = await this._fetch(url, {}, 30000);
    return response.json();
  }

  async searchVideo(query: string, resourceId: string, signal?: AbortSignal): Promise<{ results: SearchResult[] }> {
    const url = `/api/search/one?q=${encodeURIComponent(query)}&resourceId=${encodeURIComponent(resourceId)}`;
    const response = await this._fetch(url, { signal }, 30000);
    const { results } = await response.json();
    return { results: results.filter((item: any) => item.title === query )};
  }

  async getResources(signal?: AbortSignal): Promise<ApiSite[]> {
    const url = `/api/search/resources`;
    const response = await this._fetch(url, { signal }, 20000);
    return response.json();
  }

  async getVideoDetail(source: string, id: string): Promise<VideoDetail> {
    const url = `/api/detail?source=${source}&id=${id}`;
    const response = await this._fetch(url);
    return response.json();
  }
}

// 默认实例
export let api = new API();
