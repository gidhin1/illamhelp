import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useVideoPlayer, VideoView } from "expo-video";
import { Image, Modal, Pressable, ScrollView, Text, View } from "react-native";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

import type { PublicMediaAssetRecord } from "./api";
import { AppButton } from "./components";
import { ReportForm, type SafetySession } from "./SafetyActions";
import { formatBytes } from "./utils";
import { useAppStyles } from "./theme-context";

type ExpoVideoViewProps = {
  player: unknown;
  style: unknown;
  contentFit: "cover" | "contain";
  nativeControls?: boolean;
  allowsFullscreen?: boolean;
  accessibilityLabel?: string;
};

const ExpoVideoView = VideoView as unknown as (props: ExpoVideoViewProps) => JSX.Element;

function VideoSurface({
  uri,
  fit,
  muted,
  autoPlay,
  accessibilityLabel
}: {
  uri: string;
  fit: "cover" | "contain";
  muted: boolean;
  autoPlay: boolean;
  accessibilityLabel: string;
}): JSX.Element {
  const styles = useAppStyles();
  const player = useVideoPlayer(uri, (videoPlayer) => {
    videoPlayer.muted = muted;
    if (autoPlay) {
      videoPlayer.play();
    }
  });

  return (
    <ExpoVideoView
      player={player}
      style={fit === "cover" ? styles.mediaPreviewVideo : styles.mediaViewerVideo}
      contentFit={fit}
      nativeControls
      allowsFullscreen
      accessibilityLabel={accessibilityLabel}
    />
  );
}

export function MediaPreviewList({
  items,
  emptyText = "No approved media yet.",
  testID,
  deferVideo = false,
  reporting
}: {
  items: PublicMediaAssetRecord[];
  emptyText?: string;
  testID?: string;
  deferVideo?: boolean;
  reporting?: SafetySession;
}): JSX.Element {
  const styles = useAppStyles();
  const purposeLabel = (purpose: string) => purpose.replace(/_/g, " ");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIndex = activeId ? items.findIndex(asset => asset.id === activeId) : -1;
  const activeAsset = items[activeIndex];
  const [reportId, setReportId] = useState<string | null>(null);
  const reportIndex = reportId ? items.findIndex(asset => asset.id === reportId) : -1;
  // An authorisation refresh may remove or reorder items while a viewer is
  // open. Never reveal the next item in that slot or reopen a dismissed view.
  useEffect(() => {
    if (activeIndex < 0) setActiveId(null);
    if (reportIndex < 0) setReportId(null);
  }, [activeIndex, reportIndex]);
  const canReport = (asset: PublicMediaAssetRecord) =>
    !!reporting && asset.state === "approved" && (asset.purpose === "job" || asset.purpose === "profile");
  const reportButton = (asset: PublicMediaAssetRecord, index: number, viewer = false) => {
    if (!canReport(asset)) return null;
    const label = asset.kind === "image" ? "Report photo" : "Report video";
    return <AppButton variant="ghost" label={label} accessibilityLabel={`${label} ${index + 1} of ${items.length}`}
      disabled={reportIndex >= 0} testID={`safety-report-${viewer ? "viewer" : "media"}-${asset.id}`}
      onPress={() => { setActiveId(null); setReportId(asset.id); }} />;
  };

  const onCarouselScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
    const slideWidth = 184;
    setCurrentIndex(Math.max(0, Math.min(items.length - 1, Math.round(event.nativeEvent.contentOffset.x / slideWidth))));
  };

  if (items.length === 0) {
    return (
      <Text style={styles.cardBodyMuted} testID={testID ? `${testID}-empty` : undefined}>
        {emptyText}
      </Text>
    );
  }

  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.mediaCarouselRail}
        testID={testID}
        snapToInterval={184}
        decelerationRate="fast"
        onMomentumScrollEnd={onCarouselScrollEnd}
      >
        {items.map((asset, index) => (
          <View
            key={asset.id}
            style={styles.mediaPreviewCard}
            testID={testID ? `${testID}-item` : undefined}
          >
            <View style={styles.mediaPreviewFrame}>
            {asset.kind === "image" ? (
              <Pressable
                style={({ pressed }) => [
                  styles.mediaPreviewImage,
                  pressed ? styles.mediaPreviewCardPressed : null
                ]}
                onPress={() => {
                  setCurrentIndex(index);
                  setActiveId(asset.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Open full size: ${purposeLabel(asset.purpose)} photo`}
              >
                <Image
                  source={{ uri: asset.downloadUrl }}
                  style={styles.mediaPreviewImage}
                  resizeMode="cover"
                  accessibilityLabel={`Approved ${purposeLabel(asset.purpose)} photo`}
                />
              </Pressable>
            ) : deferVideo ? (
              <View style={styles.mediaSelectionVideo}>
                <Text style={styles.mediaPreviewVideoLabel}>Approved video</Text>
              </View>
            ) : (
              <VideoSurface
                uri={asset.downloadUrl}
                fit="cover"
                muted
                autoPlay={false}
                accessibilityLabel={`Approved ${purposeLabel(asset.purpose)} video`}
              />
            )}
              <View style={styles.mediaKindPill}>
                <Text style={styles.mediaKindPillText}>{asset.kind === "image" ? "Photo" : "Video"}</Text>
              </View>
              {asset.kind === "video" && !deferVideo ? (
                <View style={styles.mediaPlayPill} pointerEvents="none">
                  <Text style={styles.mediaKindPillText}>Play</Text>
                </View>
              ) : null}
              {asset.kind === "image" ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.mediaMaximisePill,
                    pressed ? styles.mediaPreviewCardPressed : null
                  ]}
                  onPress={() => {
                    setCurrentIndex(index);
                    setActiveId(asset.id);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Open full size: ${purposeLabel(asset.purpose)} photo`}
                >
                  <Text style={styles.mediaMaximiseText}>Open full size</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.mediaPreviewMeta}>
              <Text style={styles.dataTitle}>{asset.kind === "image" ? "Photo" : "Video"}</Text>
              <Text style={styles.dataMeta}>{formatBytes(asset.fileSizeBytes)} · {asset.state.replace(/_/g, " ")}</Text>
            </View>
            {asset.kind === "video" ? (
              <AppButton
                label="Open full size"
                accessibilityLabel={`Open full size: ${purposeLabel(asset.purpose)} video`}
                variant="secondary"
                onPress={() => {
                  setCurrentIndex(index);
                  setActiveId(asset.id);
                }}
              />
            ) : null}
            {reportButton(asset, index)}
          </View>
        ))}
      </ScrollView>
      {items.length > 1 ? (
        <View style={styles.mediaCarouselDots} accessibilityLabel={`${items.length} media items`}>
          {items.map((asset, index) => (
            <View
              key={asset.id}
              style={[styles.mediaCarouselDot, index === currentIndex ? styles.mediaCarouselDotActive : null]}
              accessible
              accessibilityLabel={`Media ${index + 1} of ${items.length}${index === currentIndex ? ", current" : ""}`}
            />
          ))}
        </View>
      ) : null}
      {reporting && reportIndex >= 0 && canReport(items[reportIndex]) ? (
        <ReportForm key={reportId} {...reporting} subjectType="media" subjectId={items[reportIndex].id}
          label={`Report ${items[reportIndex].kind === "image" ? "photo" : "video"} ${reportIndex + 1} of ${items.length}`}
          onClose={() => setReportId(null)} />
      ) : null}
      <Modal
        visible={!!activeAsset}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveId(null)}
      >
        <View style={styles.mediaViewerBackdrop}>
          <View
            style={styles.mediaViewerPanel}
            accessibilityViewIsModal
            accessibilityLabel={activeAsset ? `${activeAsset.kind === "image" ? "Photo" : "Video"} viewer` : "Media viewer"}
          >
            {activeAsset ? (
              <ScrollView contentContainerStyle={{ gap: 12 }} bounces={false}>
                <View style={styles.notificationMetaRow}>
                  <View>
                    <Text style={styles.dataTitle}>{activeAsset.kind === "image" ? "Photo" : "Video"}</Text>
                    <Text style={styles.dataMeta}>{formatBytes(activeAsset.fileSizeBytes)}</Text>
                  </View>
                    <AppButton label="Close" onPress={() => setActiveId(null)} variant="ghost" />
                </View>
                {activeAsset.kind === "image" ? (
                  <Image
                    source={{ uri: activeAsset.downloadUrl }}
                    style={styles.mediaViewerImage}
                    resizeMode="contain"
                    accessibilityLabel={`Approved ${purposeLabel(activeAsset.purpose)} photo`}
                  />
                ) : (
                  <VideoSurface
                    uri={activeAsset.downloadUrl}
                    fit="contain"
                    muted={false}
                    autoPlay
                    accessibilityLabel={`Approved ${purposeLabel(activeAsset.purpose)} video`}
                  />
                )}
                {reportButton(activeAsset, activeIndex, true)}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </>
  );
}
