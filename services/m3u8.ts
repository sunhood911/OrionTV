import Logger from '@/utils/Logger';

const logger = Logger.withTag('M3U8');

interface CacheEntry {
  resolution: string | null;
  timestamp: number;
}

const resolutionCache: { [url: string]: CacheEntry } = {};
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

export interface SourceSpeedResult {
  success: boolean;
  resolution?: string | null;
  loadSpeed?: string;
  pingTime?: number;
  error?: string;
}

const SPEED_TEST_TIMEOUT = 12000;
const SPEED_TEST_MAX_BYTES = 256 * 1024;

const formatSpeed = (bytesPerSecond: number): string => {
  const kbps = bytesPerSecond / 1024;
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
  if (kbps > 0) return `${kbps.toFixed(0)} KB/s`;
  return '未知';
};

const resolveRelativeUrl = (baseUrl: string, relative: string): string => {
  const rel = relative.trim();
  if (/^https?:\/\//i.test(rel)) return rel;
  const base = baseUrl.split('#')[0];
  const basePath = base.split('?')[0];
  const protocol = base.match(/^[a-z]+:/i)?.[0] || 'https:';
  const originMatch = base.match(/^[a-z]+:\/\/[^/]+/i);
  const origin = originMatch ? originMatch[0] : '';
  if (rel.startsWith('//')) return `${protocol}${rel}`;
  if (rel.startsWith('/')) return `${origin}${rel}`;
  const dir = basePath.substring(0, basePath.lastIndexOf('/') + 1);
  return `${dir}${rel}`;
};

const parseHighestVariant = (
  playlist: string,
  baseUrl: string
): { url: string | null; resolution: string | null } => {
  const lines = playlist.split(/\r?\n/);
  let bestHeight = 0;
  let bestUrl: string | null = null;
  let bestResolution: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const match = line.match(/RESOLUTION=(\d+)x(\d+)/);
    const width = match ? parseInt(match[1], 10) : 0;
    const height = match ? parseInt(match[2], 10) : 0;
    const nextLine = lines
      .slice(i + 1)
      .find((l) => l.trim() && !l.trim().startsWith('#'));
    if (!nextLine) continue;
    if (height >= bestHeight) {
      bestHeight = height;
      bestUrl = resolveRelativeUrl(baseUrl, nextLine);
      bestResolution = height > 0 ? `${height}p` : width > 0 ? `${width}p` : null;
    }
  }

  return { url: bestUrl, resolution: bestResolution };
};

const findFirstSegmentUrl = (playlist: string, baseUrl: string): string | null => {
  const lines = playlist.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    return resolveRelativeUrl(baseUrl, trimmed);
  }
  return null;
};

const getResponseSize = async (response: Response): Promise<number> => {
  const contentLength = parseInt(response.headers.get('content-length') || '', 10);
  try {
    // 必须实际读取响应体，测速时间才包含下载耗时
    const blob = await response.blob();
    if (blob && blob.size > 0) return blob.size;
  } catch {
    // 某些环境下 blob 不可用时退回到 content-length
  }
  return Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;
};

/**
 * 测试播放源连通性与下载速度：
 * - 获取 m3u8 播放列表（测延迟与解析清晰度）
 * - 获取首个分片（Range 限制最多 256KB）计算下载速度
 * 非 m3u8 地址则直接测首段数据下载速度。
 */
export const testSourceSpeed = async (
  url: string,
  signal?: AbortSignal
): Promise<SourceSpeedResult> => {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SPEED_TEST_TIMEOUT);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort);
  }

  try {
    const isM3u8 = /\.m3u8(\?|$)/i.test(url) || url.toLowerCase().includes('m3u8');
    const start = Date.now();
    const response = await fetch(url, {
      signal: controller.signal,
      headers: isM3u8
        ? undefined
        : { Range: `bytes=0-${SPEED_TEST_MAX_BYTES - 1}` },
    });
    const pingTime = Math.max(0, Date.now() - start);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const looksLikePlaylist = isM3u8 || contentType.includes('mpegurl');

    if (!looksLikePlaylist) {
      const bytes = await getResponseSize(response);
      // 从发起请求开始计时，兼容 React Native fetch 在响应完整体下载后才 resolve 的行为
      const elapsed = Math.max(1, Date.now() - start);
      return {
        success: true,
        resolution: null,
        loadSpeed: formatSpeed(bytes / (elapsed / 1000)),
        pingTime,
      };
    }

    const playlist = await response.text();
    let mediaPlaylist = playlist;
    let baseUrl = url;
    let resolution: string | null = null;

    if (playlist.includes('#EXT-X-STREAM-INF')) {
      const variant = parseHighestVariant(playlist, url);
      resolution = variant.resolution;
      if (variant.url) {
        const variantResponse = await fetch(variant.url, {
          signal: controller.signal,
        });
        if (!variantResponse.ok) {
          throw new Error(`HTTP ${variantResponse.status}`);
        }
        mediaPlaylist = await variantResponse.text();
        baseUrl = variant.url;
      }
    }

    const segmentUrl = findFirstSegmentUrl(mediaPlaylist, baseUrl);
    if (segmentUrl) {
      const segmentStart = Date.now();
      const segmentResponse = await fetch(segmentUrl, {
        signal: controller.signal,
        headers: { Range: `bytes=0-${SPEED_TEST_MAX_BYTES - 1}` },
      });
      if (!segmentResponse.ok) {
        throw new Error(`HTTP ${segmentResponse.status}`);
      }
      const bytes = await getResponseSize(segmentResponse);
      const elapsed = Math.max(1, Date.now() - segmentStart);
      return {
        success: true,
        resolution,
        loadSpeed: formatSpeed(bytes / (elapsed / 1000)),
        pingTime,
      };
    }

    // 没有找到分片时，用播放列表本身的下载速度兜底
    const elapsed = Math.max(1, Date.now() - start);
    return {
      success: true,
      resolution,
      loadSpeed: formatSpeed(playlist.length / (elapsed / 1000)),
      pingTime,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: timedOut ? '请求超时' : message || '连接失败',
    };
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
};

export const getResolutionFromM3U8 = async (
  url: string,
  signal?: AbortSignal
): Promise<string | null> => {
  const perfStart = performance.now();
  logger.info(`[PERF] M3U8 resolution detection START - url: ${url.substring(0, 100)}...`);
  
  // 1. Check cache first
  const cachedEntry = resolutionCache[url];
  if (cachedEntry && Date.now() - cachedEntry.timestamp < CACHE_DURATION) {
    const perfEnd = performance.now();
    logger.info(`[PERF] M3U8 resolution detection CACHED - took ${(perfEnd - perfStart).toFixed(2)}ms, resolution: ${cachedEntry.resolution}`);
    return cachedEntry.resolution;
  }

  if (!url.toLowerCase().endsWith(".m3u8")) {
    logger.info(`[PERF] M3U8 resolution detection SKIPPED - not M3U8 file`);
    return null;
  }

  try {
    const fetchStart = performance.now();
    const response = await fetch(url, { signal });
    const fetchEnd = performance.now();
    logger.info(`[PERF] M3U8 fetch took ${(fetchEnd - fetchStart).toFixed(2)}ms, status: ${response.status}`);
    
    if (!response.ok) {
      return null;
    }
    
    const parseStart = performance.now();
    const playlist = await response.text();
    const lines = playlist.split("\n");
    let highestResolution = 0;
    let resolutionString: string | null = null;

    for (const line of lines) {
      if (line.startsWith("#EXT-X-STREAM-INF")) {
        const resolutionMatch = line.match(/RESOLUTION=(\d+)x(\d+)/);
        if (resolutionMatch) {
          const height = parseInt(resolutionMatch[2], 10);
          if (height > highestResolution) {
            highestResolution = height;
            resolutionString = `${height}p`;
          }
        }
      }
    }
    
    const parseEnd = performance.now();
    logger.info(`[PERF] M3U8 parsing took ${(parseEnd - parseStart).toFixed(2)}ms, lines: ${lines.length}`);

    // 2. Store result in cache
    resolutionCache[url] = {
      resolution: resolutionString,
      timestamp: Date.now(),
    };

    const perfEnd = performance.now();
    logger.info(`[PERF] M3U8 resolution detection COMPLETE - took ${(perfEnd - perfStart).toFixed(2)}ms, resolution: ${resolutionString}`);
    
    return resolutionString;
  } catch (error) {
    const perfEnd = performance.now();
    logger.info(`[PERF] M3U8 resolution detection ERROR - took ${(perfEnd - perfStart).toFixed(2)}ms, error: ${error}`);
    return null;
  }
};
