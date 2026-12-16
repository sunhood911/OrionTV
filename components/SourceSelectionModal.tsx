import React from "react";
import { View, Text, StyleSheet, Modal, FlatList } from "react-native";
import { StyledButton } from "./StyledButton";
import useDetailStore from "@/stores/detailStore";
import usePlayerStore from "@/stores/playerStore";
import {
  formatSourceTestResult,
  getSourceSpeedKey,
  useSourceSpeedTest,
} from "@/hooks/useSourceSpeedTest";
import Logger from '@/utils/Logger';

const logger = Logger.withTag('SourceSelectionModal');

export const SourceSelectionModal: React.FC = () => {
  const { showSourceModal, setShowSourceModal, loadVideo, currentEpisodeIndex, status } = usePlayerStore();
  const { searchResults, detail, setDetail } = useDetailStore();
  const { speedResults, isTesting, testSources } = useSourceSpeedTest();

  const onSelectSource = (index: number) => {
    logger.debug("onSelectSource", index, searchResults[index].source, detail?.source);
    if (searchResults[index].source !== detail?.source) {
      const newDetail = searchResults[index];
      setDetail(newDetail);
      
      // Reload the video with the new source, preserving current position
      const currentPosition = status?.isLoaded ? status.positionMillis : undefined;
      loadVideo({
        source: newDetail.source,
        id: newDetail.id.toString(),
        episodeIndex: currentEpisodeIndex,
        title: newDetail.title,
        position: currentPosition
      });
    }
    setShowSourceModal(false);
  };

  const onClose = () => {
    setShowSourceModal(false);
  };

  const handleTestAll = () => {
    void testSources(searchResults);
  };

  return (
    <Modal visible={showSourceModal} transparent={true} animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalContainer}>
        <View style={styles.modalContent}>
          <View style={styles.headerRow}>
            <Text style={styles.modalTitle}>选择播放源</Text>
            <StyledButton
              text={isTesting ? "测速中..." : "测速"}
              onPress={handleTestAll}
              disabled={isTesting || searchResults.length === 0}
              style={styles.testButton}
              textStyle={styles.testButtonText}
            />
          </View>
          <FlatList
            data={searchResults}
            numColumns={3}
            contentContainerStyle={styles.sourceList}
            keyExtractor={(item, index) => `source-${item.source}-${index}`}
            renderItem={({ item, index }) => {
              const key = getSourceSpeedKey(item);
              const result = speedResults[key];
              return (
                <View style={styles.sourceItemWrapper}>
                  <StyledButton
                    text={item.source_name}
                    onPress={() => onSelectSource(index)}
                    isSelected={detail?.source === item.source}
                    hasTVPreferredFocus={detail?.source === item.source}
                    style={styles.sourceItem}
                    textStyle={styles.sourceItemText}
                  />
                  {result ? (
                    <Text
                      style={[
                        styles.sourceInfo,
                        result.testing
                          ? styles.sourceInfoTesting
                          : result.success
                          ? styles.sourceInfoSuccess
                          : styles.sourceInfoError,
                      ]}
                      numberOfLines={2}
                    >
                      {formatSourceTestResult(result)}
                    </Text>
                  ) : null}
                </View>
              );
            }}
          />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "flex-end",
    backgroundColor: "transparent",
  },
  modalContent: {
    width: 600,
    height: "100%",
    backgroundColor: "rgba(0, 0, 0, 0.85)",
    padding: 20,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  modalTitle: {
    color: "white",
    fontSize: 18,
    fontWeight: "bold",
  },
  testButton: {
    paddingVertical: 2,
  },
  testButtonText: {
    fontSize: 14,
  },
  sourceList: {
    justifyContent: "flex-start",
  },
  sourceItemWrapper: {
    width: "30%",
    margin: 4,
    marginLeft: 10,
    marginRight: 8,
  },
  sourceItem: {
    width: "100%",
    paddingVertical: 2,
  },
  sourceItemText: {
    fontSize: 14,
  },
  sourceInfo: {
    fontSize: 11,
    marginTop: 2,
    textAlign: "center",
  },
  sourceInfoTesting: {
    color: "#9ca3af",
  },
  sourceInfoSuccess: {
    color: "#4ade80",
  },
  sourceInfoError: {
    color: "#f87171",
  },
});
