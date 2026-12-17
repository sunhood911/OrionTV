import { create } from "zustand";
import { api, DoubanItem, SearchResult, PlayRecord } from "@/services/api";
import { PlayRecordManager } from "@/services/storage";
import useAuthStore from "./authStore";
import { useSettingsStore } from "./settingsStore";

export type RowItem = (SearchResult | PlayRecord) & {
  id: string;
  source: string;
  title: string;
  poster: string;
  progress?: number;
  play_time?: number;
  lastPlayed?: number;
  episodeIndex?: number;
  sourceName?: string;
  totalEpisodes?: number;
  year?: string;
  rate?: string;
};

export interface Category {
  title: string;
  type?: "movie" | "tv" | "anime" | "record";
  tag?: string;
  tags?: string[];
  /** 电影 / 电视剧 / 动漫 使用 类型 + 地区 + 年代 过滤 */
  filterable?: boolean;
}

export interface HomeFilters {
  type: string;
  region: string;
  year: string;
}

const PAGE_SIZE = 20;

const DEFAULT_FILTERS: HomeFilters = {
  type: "全部",
  region: "全部",
  year: "全部",
};

const initialCategories: Category[] = [
  { title: "最近播放", type: "record" },
  { title: "热门剧集", type: "tv", tag: "热门" },
  { title: "电视剧", type: "tv", filterable: true },
  { title: "电影", type: "movie", filterable: true },
  { title: "动漫", type: "anime", filterable: true },
  { title: "综艺", type: "tv", tag: "综艺" },
  { title: "豆瓣 Top250", type: "movie", tag: "top250" },
];

interface HomeState {
  categories: Category[];
  selectedCategory: Category;
  contentData: RowItem[];
  filters: HomeFilters;
  setFilter: (key: keyof HomeFilters, value: string) => void;
  /** “最近播放”独立缓存，播放器保存记录时实时更新，无需等回到首页再请求 */
  recentRecords: RowItem[];
  recentRecordsLoaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  pageStart: number;
  hasMore: boolean;
  error: string | null;
  fetchInitialData: (options?: { showLoading?: boolean }) => Promise<void>;
  loadMoreData: () => Promise<void>;
  selectCategory: (category: Category) => void;
  refreshPlayRecords: (options?: { force?: boolean }) => Promise<void>;
  loadRecentRecords: () => Promise<void>;
  upsertPlayRecord: (source: string, id: string, record: RecentPlayRecordInput) => void;
  removePlayRecord: (source: string, id: string) => void;
  clearError: () => void;
}

export interface RecentPlayRecordInput {
  title: string;
  cover: string;
  index: number;
  total_episodes: number;
  play_time: number;
  total_time: number;
  source_name: string;
  year: string;
  save_time?: number;
  introEndTime?: number;
  outroStartTime?: number;
}

interface CacheEntry {
  items: RowItem[];
  hasMore: boolean;
}

// 内存缓存，应用生命周期内有效
const dataCache = new Map<string, CacheEntry>();

// 请求版本号：切换分类或重新加载后，旧请求的结果一律丢弃
let requestVersion = 0;

// 同一分类的初始化请求去重，避免首屏/切分类时重复请求
let initialRequest: {
  key: string;
  version: number;
  promise: Promise<void>;
} | null = null;

// 在途请求取消器：快速连续切换筛选条件时取消旧请求，减少无效网络请求与超时
let activeInitialAbort: AbortController | null = null;
let activeLoadMoreAbort: AbortController | null = null;

// 最近播放加载请求去重
let recentRecordsRequest: Promise<void> | null = null;

const getCategoryKey = (category: Category) =>
  `${category.type || ""}-${category.title}-${category.tag || ""}-${(category.tags || []).join(",")}`;

const getDataKey = (category: Category, filters: HomeFilters) =>
  category.filterable
    ? `${getCategoryKey(category)}|${filters.type}|${filters.region}|${filters.year}`
    : getCategoryKey(category);

const isAllValue = (value: string) => value === "全部" || !value;

// 网页端/豆标签里的“中国”映射到豆瓣支持的“中国大陆”
const normalizeRegion = (region: string) =>
  region === "中国" ? "中国大陆" : region;

// 自定义年代区间：豆瓣 recommend 只支持单一年份/年代标签，这里按标签流扫描后按年份精确过滤
const YEAR_RANGE_CONFIG: Record<
  string,
  { min: number; max: number; tags: string[] }
> = {
  "1995-1999": { min: 1995, max: 1999, tags: ["90年代"] },
  "1985-1994": { min: 1985, max: 1994, tags: ["90年代", "80年代"] },
  "1993以前": {
    min: 0,
    max: 1993,
    tags: ["90年代", "80年代", "70年代", "60年代", "更早"],
  },
};

const MAX_RANGE_STREAM_PAGES = 50;
// 区间筛选每次用更大的上游页大小，并限制单次请求的扫描预算，避免首屏长时间等待
const RANGE_FETCH_PAGE_SIZE = 50;
const MAX_RANGE_FETCHES_PER_REQUEST = 4;
// 尚未匹配到任何结果时允许的兜底扫描次数，避免窄条件触发无上限扫描/超时
const MAX_RANGE_FETCHES_WITHOUT_RESULTS = 10;

interface RangeScanState {
  key: string;
  streamIndex: number;
  streamStart: number;
  streamFetched: number;
  buffer: RowItem[];
  done: boolean;
}

let rangeScanState: RangeScanState | null = null;

const mapDoubanItems = (list: DoubanItem[]): RowItem[] =>
  list.map((item) => ({
    ...item,
    id: item.title,
    source: "douban",
  })) as RowItem[];

const parseItemYear = (year?: string): number | null => {
  const match = String(year ?? "").match(/\d{4}/);
  return match ? parseInt(match[0], 10) : null;
};

const fetchCategoryPage = (
  category: Category,
  filters: HomeFilters,
  pageStart: number,
  yearOverride?: string,
  pageSize = PAGE_SIZE,
  signal?: AbortSignal
) => {
  if (category.filterable) {
    const region = isAllValue(filters.region) ? "" : normalizeRegion(filters.region);
    const yearTag =
      yearOverride !== undefined
        ? yearOverride
        : isAllValue(filters.year) || filters.year === "最新"
        ? ""
        : filters.year;
    const sort =
      yearOverride === undefined && filters.year === "最新" ? "R" : "T";

    if (category.type === "anime") {
      return api.getDoubanRecommends({
        kind: "tv",
        category: "动画",
        format: "电视剧",
        region,
        year: yearTag,
        label: isAllValue(filters.type) ? "" : filters.type,
        sort,
        pageLimit: pageSize,
        pageStart,
      }, signal);
    }
    if (category.type === "movie" || category.type === "tv") {
      // 电影在“全部/全部/全部”时豆瓣 recommend 空标签只会返回少量数据，
      // 回退到原有的“热门电影”列表，保证默认页有完整内容。
      if (
        category.type === "movie" &&
        isAllValue(filters.type) &&
        isAllValue(filters.region) &&
        isAllValue(filters.year)
      ) {
        return api.getDoubanData("movie", "热门", pageSize, pageStart, signal);
      }
      return api.getDoubanRecommends({
        kind: category.type,
        category: isAllValue(filters.type) ? "" : filters.type,
        format: category.type === "tv" ? "电视剧" : "",
        region,
        year: yearTag,
        sort,
        pageLimit: pageSize,
        pageStart,
      }, signal);
    }
    return Promise.reject(new Error("INVALID_CATEGORY"));
  }

  if (category.type !== "movie" && category.type !== "tv") {
    return Promise.reject(new Error("INVALID_CATEGORY"));
  }
  if (!category.tag) {
    return Promise.reject(new Error("INVALID_CATEGORY"));
  }
  return api.getDoubanData(category.type, category.tag, pageSize, pageStart, signal);
};

const fetchRangePage = async (
  category: Category,
  filters: HomeFilters,
  key: string,
  limit: number,
  signal?: AbortSignal
): Promise<{ items: RowItem[]; hasMore: boolean }> => {
  const config = YEAR_RANGE_CONFIG[filters.year];
  if (!config) throw new Error("INVALID_YEAR_FILTER");

  let cursor: RangeScanState;
  if (rangeScanState && rangeScanState.key === key) {
    cursor = rangeScanState;
  } else {
    cursor = {
      key,
      streamIndex: 0,
      streamStart: 0,
      streamFetched: 0,
      buffer: [],
      done: false,
    };
    rangeScanState = cursor;
  }

  const items: RowItem[] = [];
  let fetchedThisRequest = 0;

  while (items.length < limit && !cursor.done) {
    while (items.length < limit && cursor.buffer.length > 0) {
      items.push(cursor.buffer.shift()!);
    }
    if (items.length >= limit) break;
    // 已经有可用结果且本次扫描预算用完时先返回，剩余内容由滚动加载继续获取
    if (items.length > 0 && fetchedThisRequest >= MAX_RANGE_FETCHES_PER_REQUEST) {
      break;
    }
    // 尚未找到结果时也要有兜底上限，避免窄条件或异常响应导致无限扫描
    if (
      items.length === 0 &&
      fetchedThisRequest >= MAX_RANGE_FETCHES_WITHOUT_RESULTS
    ) {
      break;
    }

    const streamTag = config.tags[cursor.streamIndex];
    if (!streamTag || cursor.streamFetched >= MAX_RANGE_STREAM_PAGES) {
      cursor.streamIndex++;
      cursor.streamStart = 0;
      cursor.streamFetched = 0;
      if (cursor.streamIndex >= config.tags.length) {
        cursor.done = true;
        break;
      }
      continue;
    }

    const result = await fetchCategoryPage(
      category,
      filters,
      cursor.streamStart,
      streamTag,
      RANGE_FETCH_PAGE_SIZE,
      signal
    );
    if (!result || !Array.isArray(result.list)) {
      throw new Error("INVALID_RESPONSE");
    }

    fetchedThisRequest++;
    cursor.streamFetched++;
    if (result.list.length === 0) {
      cursor.streamIndex++;
      cursor.streamStart = 0;
      cursor.streamFetched = 0;
      if (cursor.streamIndex >= config.tags.length) {
        cursor.done = true;
        break;
      }
      continue;
    }

    cursor.streamStart += result.list.length;
    for (const item of result.list) {
      const year = parseItemYear(item.year);
      if (year !== null && year >= config.min && year <= config.max) {
        cursor.buffer.push({
          ...item,
          id: item.title,
          source: "douban",
        } as RowItem);
      }
    }

    while (items.length < limit && cursor.buffer.length > 0) {
      items.push(cursor.buffer.shift()!);
    }
  }

  const hasMore = !(cursor.done && cursor.buffer.length === 0);
  return { items, hasMore };
};

const getErrorMessage = (err: unknown): string => {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";

  if (message === "API_URL_NOT_SET") {
    return "请点击右上角设置按钮，配置您的服务器地址";
  }
  if (message === "UNAUTHORIZED") {
    return "认证失败，请重新登录";
  }
  if (message.includes("Network")) {
    return "网络连接失败，请检查网络连接";
  }
  if (message.toLowerCase().includes("timeout")) {
    return "请求超时，请检查网络或服务器状态";
  }
  if (message.includes("404")) {
    return "服务器API路径不正确，请检查服务器配置";
  }
  if (message.includes("500")) {
    return "服务器内部错误，请联系管理员";
  }
  if (message.includes("403")) {
    return "访问被拒绝，请检查权限设置";
  }
  return "加载失败，请重试";
};

const clampProgress = (playTime: number, totalTime: number): number => {
  if (!totalTime || totalTime <= 0) return 0;
  return Math.min(1, Math.max(0, playTime / totalTime));
};

const buildRecordItems = (records: Record<string, PlayRecord>): RowItem[] =>
  Object.entries(records)
    .map(([key, record]) => {
      const plusIndex = key.indexOf("+");
      const source = plusIndex >= 0 ? key.slice(0, plusIndex) : key;
      const id = plusIndex >= 0 ? key.slice(plusIndex + 1) : "";
      return {
        ...record,
        id,
        source,
        progress: clampProgress(record.play_time, record.total_time),
        poster: record.cover,
        sourceName: record.source_name,
        episodeIndex: record.index,
        totalEpisodes: record.total_episodes,
        lastPlayed: record.save_time,
        play_time: record.play_time,
      } as RowItem;
    })
    .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));

// 合并两份最近播放数据：优先保留较新的记录，避免后台刷新覆盖刚写入的播放进度
const mergeRecordItems = (fetched: RowItem[], current: RowItem[]): RowItem[] => {
  const map = new Map<string, RowItem>();
  const keyOf = (item: RowItem) => `${item.source}+${item.id}`;
  fetched.forEach((item) => map.set(keyOf(item), item));
  current.forEach((item) => {
    const key = keyOf(item);
    const existing = map.get(key);
    if (!existing || (item.lastPlayed || 0) > (existing.lastPlayed || 0)) {
      map.set(key, item);
    }
  });
  return Array.from(map.values()).sort(
    (a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0)
  );
};

const useHomeStore = create<HomeState>((set, get) => ({
  categories: initialCategories,
  selectedCategory: initialCategories[0],
  contentData: [],
  filters: { ...DEFAULT_FILTERS },
  recentRecords: [],
  recentRecordsLoaded: false,
  loading: true,
  loadingMore: false,
  pageStart: 0,
  hasMore: true,
  error: null,

  fetchInitialData: (options) => {
    const category = get().selectedCategory;
    if (!category) {
      set({ loading: false });
      return Promise.resolve();
    }

    const filters = { ...get().filters };
    const key = getDataKey(category, filters);
    // 同一分类/筛选条件已有初始化请求在途，直接复用，避免重复请求
    if (initialRequest && initialRequest.key === key) {
      return initialRequest.promise;
    }

    const version = ++requestVersion;
    activeInitialAbort?.abort();
    activeLoadMoreAbort?.abort();
    activeLoadMoreAbort = null;
    const initialAbort = new AbortController();
    activeInitialAbort = initialAbort;
    const showLoading = options?.showLoading !== false;
    if (showLoading) {
      set({
        loading: true,
        loadingMore: false,
        contentData: [],
        pageStart: 0,
        hasMore: true,
        error: null,
      });
    } else {
      set({ loadingMore: false, error: null });
    }

    const task = (async () => {
      try {
        // 等待本地设置与服务器配置加载完成，避免 storageType/apiBaseUrl 尚未就绪
        if (!useSettingsStore.getState().initialized) {
          await useSettingsStore.getState().loadSettings();
          if (version !== requestVersion) return;
        }

        if (category.type === "record") {
          const { apiBaseUrl, serverConfig } = useSettingsStore.getState();
          if (!apiBaseUrl || !serverConfig) {
            set({ contentData: [], pageStart: 0, hasMore: false });
            return;
          }
          await useAuthStore.getState().checkLoginStatus(apiBaseUrl);
          if (version !== requestVersion) return;
          if (!useAuthStore.getState().isLoggedIn) {
            set({
              contentData: [],
              recentRecords: [],
              recentRecordsLoaded: false,
              pageStart: 0,
              hasMore: false,
            });
            return;
          }
          await get().loadRecentRecords();
          return;
        }

        if (category.filterable) {
          const isRange = Boolean(YEAR_RANGE_CONFIG[filters.year]);
          if (!isRange) {
            const cached = dataCache.get(key);
            if (cached && cached.items.length > 0) {
              set({
                contentData: cached.items,
                pageStart: cached.items.length,
                hasMore: cached.hasMore,
                error: null,
              });
              return;
            }
          }

          let newItems: RowItem[];
          let hasMore = true;
          if (isRange) {
            // 区间年份需要从多种年代标签扫描并过滤，每次初始加载都重新扫描
            rangeScanState = null;
            const page = await fetchRangePage(
              category,
              filters,
              key,
              PAGE_SIZE,
              initialAbort.signal
            );
            if (version !== requestVersion) return;
            newItems = page.items;
            hasMore = page.hasMore;
          } else {
            const result = await fetchCategoryPage(
              category,
              filters,
              0,
              undefined,
              PAGE_SIZE,
              initialAbort.signal
            );
            if (version !== requestVersion) return;
            if (!result || !Array.isArray(result.list)) {
              throw new Error("INVALID_RESPONSE");
            }
            newItems = mapDoubanItems(result.list);
            hasMore = newItems.length > 0;
          }

          if (newItems.length === 0) {
            set({ contentData: [], pageStart: 0, hasMore: false, error: null });
            return;
          }
          if (!isRange) {
            dataCache.set(key, { items: newItems, hasMore: true });
          }
          set({
            contentData: newItems,
            pageStart: newItems.length,
            hasMore,
            error: null,
          });
          return;
        }

        // 容器分类需要先选择子标签
        if (category.tags && !category.tag) {
          set({ contentData: [], pageStart: 0, hasMore: false });
          return;
        }
        if (!category.type || !category.tag) {
          set({ contentData: [], pageStart: 0, hasMore: false });
          return;
        }

        const cached = dataCache.get(key);
        if (cached && cached.items.length > 0) {
          set({
            contentData: cached.items,
            pageStart: cached.items.length,
            hasMore: cached.hasMore,
            error: null,
          });
          return;
        }

        const result = await fetchCategoryPage(
          category,
          filters,
          0,
          undefined,
          PAGE_SIZE,
          initialAbort.signal
        );
        if (version !== requestVersion) return;
        if (!result || !Array.isArray(result.list)) {
          throw new Error("INVALID_RESPONSE");
        }
        if (result.list.length === 0) {
          set({ contentData: [], pageStart: 0, hasMore: false, error: null });
          return;
        }

        const newItems = result.list.map((item) => ({
          ...item,
          id: item.title,
          source: "douban",
        })) as RowItem[];
        dataCache.set(key, { items: newItems, hasMore: true });
        set({
          contentData: newItems,
          pageStart: newItems.length,
          hasMore: true,
          error: null,
        });
      } catch (err) {
        if (version !== requestVersion) return;
        set({ error: getErrorMessage(err) });
      } finally {
        if (activeInitialAbort === initialAbort) {
          activeInitialAbort = null;
        }
        if (version === requestVersion) {
          set({ loading: false, loadingMore: false });
        }
      }
    })();

    initialRequest = { key, version, promise: task };
    task.finally(() => {
      if (initialRequest && initialRequest.promise === task) {
        initialRequest = null;
      }
    });
    return task;
  },

  loadMoreData: async () => {
    const { selectedCategory, pageStart, loadingMore, hasMore, loading, filters } = get();
    if (loading || loadingMore || !hasMore || !selectedCategory) return;
    if (selectedCategory.type === "record") return;
    if (!selectedCategory.filterable && (!selectedCategory.type || !selectedCategory.tag)) return;
    if (pageStart <= 0) return;

    const requestFilters = { ...filters };
    const categoryKey = getDataKey(selectedCategory, requestFilters);
    const version = requestVersion;
    const loadMoreAbort = new AbortController();
    activeLoadMoreAbort?.abort();
    activeLoadMoreAbort = loadMoreAbort;
    set({ loadingMore: true, error: null });

    try {
      const isRange =
        selectedCategory.filterable &&
        Boolean(YEAR_RANGE_CONFIG[requestFilters.year]);

      let newItems: RowItem[];
      let nextPageStart = pageStart;
      let hasMoreAfter = true;

      if (isRange) {
        const page = await fetchRangePage(
          selectedCategory,
          requestFilters,
          categoryKey,
          PAGE_SIZE,
          loadMoreAbort.signal
        );
        if (version !== requestVersion) return;
        newItems = page.items;
        hasMoreAfter = page.hasMore;
      } else {
        const result = await fetchCategoryPage(
          selectedCategory,
          requestFilters,
          pageStart,
          undefined,
          PAGE_SIZE,
          loadMoreAbort.signal
        );
        if (version !== requestVersion) return;

        const current = get();
        if (getDataKey(current.selectedCategory, current.filters) !== categoryKey) {
          return;
        }
        if (!result || !Array.isArray(result.list)) {
          throw new Error("INVALID_RESPONSE");
        }
        if (result.list.length === 0) {
          set({ hasMore: false });
          dataCache.set(categoryKey, {
            items: current.contentData,
            hasMore: false,
          });
          return;
        }
        newItems = mapDoubanItems(result.list);
        nextPageStart = pageStart + result.list.length;
      }

      if (version !== requestVersion) return;
      const current = get();
      if (getDataKey(current.selectedCategory, current.filters) !== categoryKey) {
        return;
      }

      if (isRange && newItems.length === 0) {
        set({ hasMore: hasMoreAfter });
        return;
      }

      const existing = new Set(
        current.contentData.map((item) => `${item.id}|${item.poster}`)
      );
      const uniqueNewItems = newItems.filter(
        (item) => !existing.has(`${item.id}|${item.poster}`)
      );
      const nextData = [...current.contentData, ...uniqueNewItems];
      if (isRange) {
        nextPageStart = nextData.length;
      } else {
        dataCache.set(categoryKey, { items: nextData, hasMore: true });
      }
      set({
        contentData: nextData,
        pageStart: nextPageStart,
        hasMore: isRange ? hasMoreAfter : true,
        error: null,
      });
    } catch (err) {
      if (version !== requestVersion) return;
      // 加载更多失败时保留已有列表，错误信息由列表底部展示，继续滚动可重试
      set({ error: getErrorMessage(err) });
    } finally {
      if (activeLoadMoreAbort === loadMoreAbort) {
        activeLoadMoreAbort = null;
      }
      if (version === requestVersion) {
        set({ loadingMore: false });
      }
    }
  },

  selectCategory: (category: Category) => {
    if (!category) return;
    const currentCategory = get().selectedCategory;
    if (
      currentCategory &&
      currentCategory.title === category.title &&
      currentCategory.tag === category.tag &&
      currentCategory.type === category.type &&
      currentCategory.filterable === category.filterable
    ) {
      return;
    }

    // 让在途的旧分类请求失效，避免旧数据覆盖新分类
    requestVersion++;
    initialRequest = null;
    activeInitialAbort?.abort();
    activeInitialAbort = null;
    activeLoadMoreAbort?.abort();
    activeLoadMoreAbort = null;

    // 最近播放已经预加载在内存中，直接展示，无需等待网络
    if (category.type === "record" && get().recentRecordsLoaded) {
      const recentRecords = get().recentRecords;
      set({
        selectedCategory: category,
        contentData: recentRecords,
        filters: { ...DEFAULT_FILTERS },
        pageStart: recentRecords.length,
        hasMore: false,
        error: null,
        loadingMore: false,
        loading: false,
      });
      return;
    }

    set({
      selectedCategory: category,
      contentData: [],
      filters: { ...DEFAULT_FILTERS },
      pageStart: 0,
      hasMore: true,
      error: null,
      loadingMore: false,
      loading: true,
    });
  },

  setFilter: (key, value) => {
    const category = get().selectedCategory;
    if (!category?.filterable) return;
    if (get().filters[key] === value) return;
    const filters = { ...get().filters, [key]: value };
    set({
      filters,
      contentData: [],
      pageStart: 0,
      hasMore: true,
      error: null,
      loadingMore: false,
      loading: true,
    });
    get().fetchInitialData();
  },

  loadRecentRecords: () => {
    if (recentRecordsRequest) return recentRecordsRequest;

    const task = (async () => {
      const records = await PlayRecordManager.getAll();
      const fetched = buildRecordItems(records);
      const merged = mergeRecordItems(fetched, get().recentRecords);
      const isRecordSelected = get().selectedCategory?.type === "record";
      set({
        recentRecords: merged,
        recentRecordsLoaded: true,
        ...(isRecordSelected
          ? {
              contentData: merged,
              pageStart: merged.length,
              hasMore: false,
              error: null,
              loadingMore: false,
              loading: false,
            }
          : {}),
      });
    })();

    const promise = task.finally(() => {
      recentRecordsRequest = null;
    });
    recentRecordsRequest = promise;
    return promise;
  },

  upsertPlayRecord: (source, id, record) => {
    const saveTime = record.save_time ?? Date.now();
    const item = {
      ...record,
      save_time: saveTime,
      id,
      source,
      progress: clampProgress(record.play_time, record.total_time),
      poster: record.cover,
      sourceName: record.source_name,
      episodeIndex: record.index,
      totalEpisodes: record.total_episodes,
      lastPlayed: saveTime,
      play_time: record.play_time,
    } as RowItem;

    set((state) => {
      const others = state.recentRecords.filter(
        (recordItem) => !(recordItem.source === source && recordItem.id === id)
      );
      const nextRecords = [item, ...others];
      const isRecordSelected = state.selectedCategory?.type === "record";
      return {
        recentRecords: nextRecords,
        // 正在观看时当前分类可能就是最近播放，同步更新当前列表
        ...(isRecordSelected
          ? {
              contentData: nextRecords,
              pageStart: nextRecords.length,
              hasMore: false,
              error: null,
              loading: false,
              loadingMore: false,
            }
          : {}),
      };
    });
  },

  removePlayRecord: (source, id) => {
    set((state) => {
      const nextRecords = state.recentRecords.filter(
        (recordItem) => !(recordItem.source === source && recordItem.id === id)
      );
      const isRecordSelected = state.selectedCategory?.type === "record";
      return {
        recentRecords: nextRecords,
        ...(isRecordSelected
          ? {
              contentData: nextRecords,
              pageStart: nextRecords.length,
              hasMore: false,
            }
          : {}),
      };
    });
  },

  refreshPlayRecords: async (options) => {
    if (!useSettingsStore.getState().initialized) {
      await useSettingsStore.getState().loadSettings();
    }
    const { apiBaseUrl, serverConfig } = useSettingsStore.getState();
    // 配置尚未就绪时不修改分类，避免启动时误删"最近播放"
    if (!apiBaseUrl || !serverConfig) return;

    await useAuthStore.getState().checkLoginStatus(apiBaseUrl);
    const force = options?.force === true;

    if (!useAuthStore.getState().isLoggedIn) {
      set({ recentRecords: [], recentRecordsLoaded: false });
      const state = get();
      if (state.categories.some((c) => c.type === "record")) {
        const newCategories = state.categories.filter((c) => c.type !== "record");
        if (newCategories.length === 0) return;
        set({ categories: newCategories });
        if (state.selectedCategory?.type === "record") {
          get().selectCategory(newCategories[0]);
        }
      }
      return;
    }

    const state = get();
    if (!state.categories.some((c) => c.type === "record")) {
      set({ categories: [initialCategories[0], ...state.categories] });
    }

    if (get().selectedCategory?.type === "record") {
      const current = get();
      if (current.recentRecordsLoaded && !force) {
        // 已经有预加载好的数据：直接同步展示，不再重新请求
        if (current.contentData !== current.recentRecords) {
          set({
            contentData: current.recentRecords,
            pageStart: current.recentRecords.length,
            hasMore: false,
            error: null,
            loading: false,
            loadingMore: false,
          });
        }
        return;
      }
      await get().fetchInitialData({
        showLoading: current.recentRecords.length === 0,
      });
      return;
    }

    // 当前不在“最近播放”分类时，后台预加载最近播放，方便之后秒开
    if (force || !state.recentRecordsLoaded) {
      await get()
        .loadRecentRecords()
        .catch(() => {
          // 后台预加载失败不影响当前分类
        });
    }
  },

  clearError: () => {
    set({ error: null });
  },
}));

export default useHomeStore;
