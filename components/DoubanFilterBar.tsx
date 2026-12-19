import React, { useMemo, useState } from "react";
import { ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";

import { ThemedText } from "@/components/ThemedText";
import { Colors } from "@/constants/Colors";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import type { HomeFilters } from "@/stores/homeStore";

export type FilterCategoryType = "movie" | "tv" | "anime";

const ALL = "全部";

// 与网页端 MultiLevelSelector 保持一致的筛选项（值使用中文标签提交给服务端）
const TYPE_OPTIONS: Record<FilterCategoryType, string[]> = {
  movie: [
    ALL,
    "剧情",
    "喜剧",
    "爱情",
    "动作",
    "动画",
    "科幻",
    "悬疑",
    "犯罪",
    "惊悚",
    "冒险",
    "音乐",
    "历史",
    "奇幻",
    "恐怖",
    "战争",
    "传记",
    "歌舞",
    "武侠",
    "情色",
    "灾难",
    "西部",
    "纪录片",
    "短片",
    "同性",
  ],
  tv: [
    ALL,
    "剧情",
    "喜剧",
    "爱情",
    "动作",
    "动画",
    "悬疑",
    "武侠",
    "古装",
    "家庭",
    "犯罪",
    "科幻",
    "恐怖",
    "历史",
    "战争",
    "冒险",
    "传记",
    "奇幻",
    "惊悚",
    "灾难",
    "歌舞",
    "音乐",
    "同性",
    "情色",
    "纪录片",
  ],
  anime: [
    ALL,
    "喜剧",
    "爱情",
    "动作",
    "冒险",
    "奇幻",
    "科幻",
    "悬疑",
    "治愈",
    "运动",
    "后宫",
    "校园",
    "日常",
    "热血",
    "恋爱",
    "国漫",
    "黑色幽默",
    "历史",
    "歌舞",
    "励志",
    "恶搞",
    "人性",
    "魔幻",
    "情色",
    "定格动画",
    "传记",
    "美国动画",
    "儿童",
    "二次元",
    "动物",
    "青春",
  ],
};

const MOVIE_REGIONS = [
  ALL,
  "华语",
  "欧美",
  "美国",
  "中国",
  "中国大陆",
  "英国",
  "日本",
  "韩国",
  "法国",
  "德国",
  "意大利",
  "西班牙",
  "印度",
  "泰国",
  "俄罗斯",
  "加拿大",
  "澳大利亚",
  "爱尔兰",
  "瑞典",
  "巴西",
  "丹麦",
  "中国香港",
  "中国台湾",
];

const TV_REGIONS = [
  ALL,
  "华语",
  "欧美",
  "国外",
  "美国",
  "中国",
  "中国大陆",
  "英国",
  "日本",
  "韩国",
  "泰国",
  "中国香港",
  "中国台湾",
  "意大利",
  "法国",
  "德国",
  "西班牙",
  "俄罗斯",
  "瑞典",
  "巴西",
  "丹麦",
  "印度",
  "加拿大",
  "爱尔兰",
  "澳大利亚",
];

const REGION_OPTIONS: Record<FilterCategoryType, string[]> = {
  movie: MOVIE_REGIONS,
  tv: TV_REGIONS,
  anime: TV_REGIONS,
};

const YEAR_OPTIONS = [
  ALL,
  "最新",
  ...Array.from({ length: 28 }, (_, index) => String(2027 - index)),
  "1995-1999",
  "1985-1994",
  "1993以前",
  // 豆瓣官网筛选词表补充的年代标签
  "2020年代",
  "2010年代",
  "2000年代",
  "90年代",
  "80年代",
  "70年代",
  "60年代",
  "更早",
];

interface DoubanFilterBarProps {
  categoryType: FilterCategoryType;
  filters: HomeFilters;
  onChange: (key: keyof HomeFilters, value: string) => void;
}

interface FilterChipProps {
  label: string;
  selected: boolean;
  compact: boolean;
  onPress: () => void;
}

const FilterChip: React.FC<FilterChipProps> = ({
  label,
  selected,
  compact,
  onPress,
}) => {
  const [focused, setFocused] = useState(false);
  const styles = useMemo(
    () => createChipStyles(compact, focused, selected),
    [compact, focused, selected]
  );

  return (
    <TouchableOpacity
      activeOpacity={1}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={styles.chip}
    >
      <ThemedText style={styles.chipText}>{label}</ThemedText>
    </TouchableOpacity>
  );
};

const DoubanFilterBar: React.FC<DoubanFilterBarProps> = ({
  categoryType,
  filters,
  onChange,
}) => {
  const { spacing, deviceType } = useResponsiveLayout();
  const compact = deviceType === "mobile";

  const rows: Array<{
    key: keyof HomeFilters;
    label: string;
    options: string[];
  }> = [
    { key: "type", label: "类型", options: TYPE_OPTIONS[categoryType] },
    { key: "region", label: "地区", options: REGION_OPTIONS[categoryType] },
    { key: "year", label: "年代", options: YEAR_OPTIONS },
  ];

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          paddingBottom: spacing / 4,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: spacing,
          marginBottom: spacing / 3,
        },
        rowLabel: {
          width: compact ? 40 : 56,
          fontSize: compact ? 12 : 14,
          lineHeight: compact ? 16 : 20,
          fontWeight: "600",
          color: "#9BA1A6",
        },
        // 用 ScrollView 代替 FlatList：TV 端的 react-native-tvos 会给
        // FlatList 套一层 TVFocusGuideView，既影响高度计算，也会干扰遥控器
        // 焦点进入列表项；固定高度的横向 ScrollView 更稳定。
        listContainer: {
          flex: 1,
          justifyContent: "center",
        },
        list: {
          height: compact ? 28 : 36,
        },
        listContent: {
          paddingRight: spacing,
          alignItems: "center",
        },
      }),
    [compact, spacing]
  );

  return (
    <View style={styles.container}>
      {rows.map((row) => (
        <View key={row.key} style={styles.row}>
          <ThemedText style={styles.rowLabel}>{row.label}</ThemedText>
          <View style={styles.listContainer}>
            <ScrollView
              horizontal
              focusable={false}
              showsHorizontalScrollIndicator={false}
              style={styles.list}
              contentContainerStyle={styles.listContent}
            >
              {row.options.map((item) => (
                <FilterChip
                  key={item}
                  label={item}
                  selected={filters[row.key] === item}
                  compact={compact}
                  onPress={() => onChange(row.key, item)}
                />
              ))}
            </ScrollView>
          </View>
        </View>
      ))}
    </View>
  );
};

const createChipStyles = (
  compact: boolean,
  focused: boolean,
  selected: boolean
) =>
  StyleSheet.create({
    chip: {
      paddingHorizontal: compact ? 10 : 14,
      paddingVertical: compact ? 5 : 7,
      borderRadius: 999,
      marginRight: 8,
      borderWidth: 1,
      borderColor: focused
        ? "#ffffff"
        : selected
        ? Colors.dark.primary
        : "rgba(255,255,255,0.10)",
      backgroundColor: selected
        ? Colors.dark.primary
        : focused
        ? "rgba(255,255,255,0.16)"
        : "rgba(255,255,255,0.06)",
    },
    chipText: {
      fontSize: compact ? 12 : 14,
      // ThemedText 默认 lineHeight 会随 TV 宽度放大（24 * width / 1000），
      // 这里显式设置行高，避免 TV 上标签被撑得过高。
      lineHeight: compact ? 16 : 20,
      fontWeight: selected ? "700" : "500",
      color: selected ? "#ffffff" : Colors.dark.text,
    },
  });

export default DoubanFilterBar;
