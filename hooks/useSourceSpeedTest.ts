import { useCallback, useRef, useState } from "react";

import type { SearchResult } from "@/services/api";
import { SourceSpeedResult, testSourceSpeed } from "@/services/m3u8";

export type SourceTestState = SourceSpeedResult & { testing?: boolean };

export const getSourceSpeedKey = (source: SearchResult): string =>
  `${source.source}-${source.id}`;

export const formatSourceTestResult = (
  result?: SourceTestState,
  includeResolution = true
): string => {
  if (!result) return "";
  if (result.testing) return "测速中...";
  if (!result.success) {
    return result.error ? `连接失败(${result.error})` : "连接失败";
  }
  const parts: string[] = [];
  if (includeResolution && result.resolution) parts.push(result.resolution);
  if (result.loadSpeed) parts.push(result.loadSpeed);
  if (result.pingTime !== undefined) parts.push(`${result.pingTime}ms`);
  return parts.join(" · ") || "已连接";
};

export const useSourceSpeedTest = () => {
  const [speedResults, setSpeedResults] = useState<Record<string, SourceTestState>>({});
  const [isTesting, setIsTesting] = useState(false);
  const testRunRef = useRef(0);

  const testSources = useCallback(
    async (sources: SearchResult[]) => {
      if (isTesting || sources.length === 0) return;

      const runId = ++testRunRef.current;
      setIsTesting(true);

      setSpeedResults((prev) => {
        const next = { ...prev };
        sources.forEach((source) => {
          next[getSourceSpeedKey(source)] = {
            success: false,
            testing: true,
          };
        });
        return next;
      });

      try {
        // 分批测试，避免同时下载过多分片
        const batchSize = 4;
        for (let start = 0; start < sources.length; start += batchSize) {
          const batch = sources.slice(start, start + batchSize);
          await Promise.all(
            batch.map(async (source) => {
              const key = getSourceSpeedKey(source);
              const episodes = source.episodes;
              const episodeUrl =
                episodes && episodes.length > 0
                  ? episodes.length > 1
                    ? episodes[1]
                    : episodes[0]
                  : "";
              const result: SourceSpeedResult = episodeUrl
                ? await testSourceSpeed(episodeUrl)
                : { success: false, error: "无播放地址" };
              if (runId !== testRunRef.current) return;
              setSpeedResults((prev) => ({ ...prev, [key]: result }));
            })
          );
          if (runId !== testRunRef.current) return;
        }
      } finally {
        if (runId === testRunRef.current) {
          setIsTesting(false);
        }
      }
    },
    [isTesting]
  );

  return { speedResults, isTesting, testSources };
};
