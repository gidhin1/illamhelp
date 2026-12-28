package com.illamhelp.api.media;

import static com.illamhelp.api.media.TaggedMediaFixtures.MARKER;
import static com.illamhelp.api.media.TaggedMediaFixtures.image;
import static com.illamhelp.api.media.TaggedMediaFixtures.inspect;
import static com.illamhelp.api.media.TaggedMediaFixtures.taggedVideo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MediaDerivativeEncoderTest {
  private final ObjectMapper mapper = new ObjectMapper();
  private final MediaDerivativeEncoder photos = new MediaDerivativeEncoder("", "", mapper);
  @TempDir Path directory;

  @ParameterizedTest
  @ValueSource(ints = {0, 1, 2, 3, 4, 5, 6, 7, 8})
  void respectsExifIncludingMirrorsAndRemovesDeviceAndGps(int orientation) throws Exception {
    Path upload = image(directory, "jpeg", orientation, false);
    byte[] original = Files.readAllBytes(upload);
    assertThat(new String(original, StandardCharsets.ISO_8859_1)).contains(MARKER, "Exif");
    var result = photos.encode(upload, "image/jpeg");
    assertThat(Files.readAllBytes(upload)).isEqualTo(original);
    checkFile(result, "image/jpeg");
    BufferedImage normalized = ImageIO.read(result.path().toFile());
    boolean swap = orientation >= 5;
    assertThat(normalized.getWidth()).isEqualTo(swap ? 48 : 96);
    assertThat(normalized.getHeight()).isEqualTo(swap ? 96 : 48);
    boolean flipped = List.of(2, 3, 7, 8).contains(orientation);
    assertThat(new Color(normalized.getRGB(10, 10)).getRed()).isBetween(flipped ? 0 : 230, flipped ? 20 : 255);
    assertThat(new Color(normalized.getRGB(normalized.getWidth() - 10, normalized.getHeight() - 10)).getBlue())
        .isBetween(flipped ? 0 : 230, flipped ? 20 : 255);
  }

  @Test
  void appliesPngExifAndFlattensTransparentPixels() throws Exception {
    var result = photos.encode(image(directory, "png", 6, true), "image/png");
    checkFile(result, "image/jpeg");
    BufferedImage normalized = ImageIO.read(result.path().toFile());
    assertThat(normalized.getWidth()).isEqualTo(48);
    assertThat(normalized.getHeight()).isEqualTo(96);
    var pixel = new Color(normalized.getRGB(10, 10));
    assertThat(pixel.getGreen()).isGreaterThan(230);
    assertThat(new Color(normalized.getRGB(10, 85)).getBlue()).isGreaterThan(230);
  }

  @Test
  void normalizesStillWebpWithNoFilenameAndRejectsAnimation() throws Exception {
    Path still = Files.write(directory.resolve("still"), Base64.getDecoder().decode(
        "UklGRkYAAABXRUJQVlA4IDoAAACwAQCdASoQABAAAgA0JaQAAuYeHuoAAP7+etZ/ZiXOlLMRqOQKXmZvkhMNa17RG3jAeFgRjW3gAAAA"));
    checkFile(photos.encode(still, "image/webp"), "image/jpeg");
    Path animation = Files.write(directory.resolve("animation"), Base64.getDecoder().decode(
        "UklGRtgAAABXRUJQVlA4WAoAAAACAAAADwAADwAAQU5JTQYAAAD/////AABBTk1GUgAAAAAAAAAAAA8AAA8AAGQAAABWUDggOgAAALABAJ0BKhAA"
        + "EAACADQlpAAC5h4e6gAA/v561n9mJc6UsxGo5ApeZm+SEw1rXtEbeMB4WBGNbeAAAABBTk1GUgAAAAAAAAAAAA8AAA8AAGQAAABWUDggOgAAALAB"
        + "AJ0BKhAAEAACADQlpAAC5h4e6gAA/v561n9mJc6UsxGo5ApeZm+SEw1rXtEbeMB4WBGNbeAAAAA="));
    expectFailure(animation, "image/webp");
  }

  @Test
  void rejectsTruncatedImagesEvenWhenTheirHeadersCanBeRead() throws Exception {
    for (String format : List.of("jpeg", "png")) {
      var source = image(directory, format, 6, false);
      var bytes = Files.readAllBytes(source);
      Files.write(source, Arrays.copyOf(bytes, bytes.length - 2));
      expectFailure(source, "image/" + format);
    }
  }

  @Test
  void failsClosedForUnverifiableMetadataMismatchedMimeOrUnavailableTools() throws Exception {
    Path file = image(directory, "jpeg", 9, false);
    expectFailure(file, "image/jpeg");
    expectFailure(file, "image/png");
    expectFailure(file, "application/pdf");
    expectFailure(file, "video/mp4");
    byte[] content = Files.readAllBytes(file);
    Files.write(file, Arrays.copyOf(content, 96));
    expectFailure(file, "image/jpeg");
    Files.write(file, new byte[0]);
    expectFailure(file, "image/png");
    try (var files = Files.list(directory)) {
      assertThat(files.toList()).containsExactly(file);
    }
  }

  private void expectFailure(Path file, String type) {
    assertThatThrownBy(() -> photos.encode(file, type)).isInstanceOf(IOException.class);
  }

  private void checkFile(MediaDerivativeEncoder.Derivative result, String type) throws Exception {
    byte[] bytes = Files.readAllBytes(result.path());
    assertThat(new String(bytes, StandardCharsets.ISO_8859_1)).doesNotContain(MARKER, "Exif", "location-eng");
    assertThat(result.contentType()).isEqualTo(type);
    assertThat(result.size()).isEqualTo(bytes.length).isPositive();
    assertThat(result.sha256()).isEqualTo(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)));
  }

  @Test
  void preservesSilentWebmAndRejectsOverlongVideo() throws Exception {
    String ffmpeg = System.getenv().getOrDefault("VIDEO_FFMPEG_EXECUTABLE", "/usr/bin/ffmpeg");
    String ffprobe = System.getenv().getOrDefault("VIDEO_FFPROBE_EXECUTABLE", "/usr/bin/ffprobe");
    assumeTrue(Files.isExecutable(Path.of(ffmpeg)) && Files.isExecutable(Path.of(ffprobe)), "FFmpeg tools required");
    var encoder = new MediaDerivativeEncoder(ffmpeg, ffprobe, mapper);
    for (int duration : List.of(2, 59, 60, 61)) {
      Path source = directory.resolve("silent" + duration);
      VideoContentScanner.run(List.of(ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
          "color=c=red:s=96x64:r=1:d=" + duration, "-an", "-c:v", "libvpx-vp9", "-f", "webm",
          source.toString()), 15, false);
      if (duration > 60) {
        assertThatThrownBy(() -> encoder.encode(source, "video/webm"))
            .isInstanceOf(MediaDerivativeEncoder.SourceVideoTooLong.class);
        assertThatThrownBy(() -> encoder.encode(source, "video/mp4")).isExactlyInstanceOf(IOException.class);
        continue;
      }
      var result = encoder.encode(source, "video/webm");
      checkFile(result, "video/mp4");
      assertThat(inspect(ffprobe, result.path()).path("streams").size()).isOne();
    }
  }

  @ParameterizedTest
  @DisplayName("TC-MOD-003-B TC-MOD-007-A Uncertain duration or invalid media cannot become a duration verdict")
  @ValueSource(strings = {"N/A", "NaN", "Infinity", "0", "-1", "missing", "dimensions", "audio",
      "artwork", "duplicate", "damaged", "encoded", "early-end", "empty-progress", "incomplete",
      "duplicate-time", "invalid-time", "unknown-state", "60.1"})
  void distinguishesSourceDurationFromUnreliableProbesAndOutputFailures(String scenario) throws Exception {
    var input = Files.write(directory.resolve("source"), new byte[]{1, 2, 3});
    String video = """
        {"codec_type":"video","codec_name":"h264","width":64,"height":64,"nb_frames":"1"}
        """.trim();
    String streams = switch (scenario) {
      case "dimensions" -> video.replace("64", "9999");
      case "audio" -> "{\"codec_type\":\"audio\",\"channels\":2}";
      case "artwork" -> video.replace("}", ",\"disposition\":{\"attached_pic\":1}}");
      case "duplicate" -> video + "," + video;
      default -> video;
    };
    String duration = switch (scenario) {
      case "dimensions", "audio", "artwork", "duplicate", "damaged", "early-end", "empty-progress", "incomplete",
          "duplicate-time", "invalid-time", "unknown-state" -> "61";
      case "encoded" -> "60";
      default -> scenario;
    };
    String probe = """
        {"streams":[%s],"format":{"format_name":"mov","duration":"%s"}}
        """.formatted(streams, duration).trim();
    if ("missing".equals(scenario)) probe = probe.replace(",\"duration\":\"missing\"", "");
    String ffprobe = executable("ffprobe", """
        for file do :; done
        case "$file" in
          */source) echo '%s' ;;
          *) echo '%s' ;;
        esac
        """.formatted(probe, probe.replace("\"duration\":\"60\"", "\"duration\":\"61\"")));
    String ffmpeg = executable("ffmpeg", switch (scenario) {
      case "damaged" -> "exit 1";
      case "60.1" -> "echo out_time_us=60100000; echo progress=end";
      case "early-end" -> "echo out_time_us=60000000; echo progress=end";
      case "incomplete" -> "echo out_time_us=61000000; echo progress=continue";
      case "duplicate-time" -> "echo out_time_us=5000000; echo out_time_us=61000000; echo progress=end";
      case "invalid-time" -> "echo out_time_us=61000000; echo out_time_us=N/A; echo progress=end";
      case "unknown-state" -> "echo out_time_us=61000000; echo progress=unknown; echo progress=end";
      default -> """
          for file do :; done
          case "$file" in *.mp4) printf copy > "$file" ;; esac
          """;
    });
    var encoder = new MediaDerivativeEncoder(ffmpeg, ffprobe, mapper);
    assertThatThrownBy(() -> encoder.encode(input, "video/mp4")).isExactlyInstanceOf(
        "60.1".equals(scenario) ? MediaDerivativeEncoder.SourceVideoTooLong.class : IOException.class);
    try (var paths = Files.list(directory)) {
      assertThat(paths.toList()).noneMatch(path -> path.getFileName().toString().startsWith("review-"));
    }
  }

  private String executable(String name, String body) throws IOException {
    Path path = Files.writeString(directory.resolve(name), "#!/bin/sh\n" + body + "\n");
    Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rwx------"));
    return path.toString();
  }

  @ParameterizedTest
  @ValueSource(strings = {"webm", "mp4"})
  @DisplayName("TC-MOD-003-B A long caption track cannot prove a playable video exceeds the limit")
  void captionLengthDoesNotRejectShortVideo(String container) throws Exception {
    String ffmpeg = System.getenv().getOrDefault("VIDEO_FFMPEG_EXECUTABLE", "/usr/bin/ffmpeg");
    String ffprobe = System.getenv().getOrDefault("VIDEO_FFPROBE_EXECUTABLE", "/usr/bin/ffprobe");
    assumeTrue(Files.isExecutable(Path.of(ffmpeg)) && Files.isExecutable(Path.of(ffprobe)), "FFmpeg tools required");
    var captions = Files.writeString(directory.resolve("captions.srt"), "1\n00:00:00,000 --> 00:01:02,000\nRepair\n");
    boolean webm = container.equals("webm");
    var source = directory.resolve("short." + container);
    VideoContentScanner.run(List.of(ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "color=c=red:s=96x64:r=8:d=2", "-i", captions.toString(), "-map", "0:v", "-map", "1:s",
        "-c:v", webm ? "libvpx-vp9" : "libx264", "-c:s", webm ? "webvtt" : "mov_text", source.toString()), 15, false);
    var metadata = mapper.readTree(VideoContentScanner.run(List.of(ffprobe, "-v", "error", "-show_entries",
        "format=duration:stream=codec_type", "-of", "json", source.toString()), 6, false));
    assertThat(metadata.at("/streams/1/codec_type").asText()).isEqualTo("subtitle");
    double duration = metadata.at("/format/duration").asDouble(Double.NaN);
    // WebM includes the caption in the container duration. MP4 can report just the video.
    if (webm) assertThat(duration).isEqualTo(62);
    var encoder = new MediaDerivativeEncoder(ffmpeg, ffprobe, mapper);
    if (duration > 60) {
      assertThatThrownBy(() -> encoder.encode(source, "video/" + container))
          .isExactlyInstanceOf(IOException.class).hasMessage("Unconfirmed video duration");
    } else {
      assertThat(duration).isEqualTo(2);
      var result = encoder.encode(source, "video/mp4");
      checkFile(result, "video/mp4");
      assertThat(inspect(ffprobe, result.path()).path("streams").size()).isOne();
    }
  }

  @Test
  void rebuildsRotatedVideoWithAudioButNoPersonalTagsSubtitlesChaptersOrOriginalCodecData() throws Exception {
    String ffmpeg = System.getenv().getOrDefault("VIDEO_FFMPEG_EXECUTABLE", "/usr/bin/ffmpeg");
    String ffprobe = System.getenv().getOrDefault("VIDEO_FFPROBE_EXECUTABLE", "/usr/bin/ffprobe");
    assumeTrue(Files.isExecutable(Path.of(ffmpeg)) && Files.isExecutable(Path.of(ffprobe)), "FFmpeg tools required");
    var encoder = new MediaDerivativeEncoder(ffmpeg, ffprobe, mapper);
    Path source = taggedVideo(directory, ffmpeg, ffprobe);
    var result = encoder.encode(source, "video/mp4");
    checkFile(result, "video/mp4");
    JsonNode output = inspect(ffprobe, result.path());
    assertThat(output.toString()).doesNotContain("rotation", MARKER, "location", "subtitle");
    assertThat(output.path("chapters").size()).isZero();
    assertThat(output.path("streams").size()).isEqualTo(2);
    assertThat(output.at("/streams/0/width").asInt()).isEqualTo(64);
    assertThat(output.at("/streams/0/height").asInt()).isEqualTo(96);
    assertThat(output.at("/streams/1/codec_type").asText()).isEqualTo("audio");
    assertThatThrownBy(() -> encoder.encode(source, "video/webm")).isInstanceOf(IOException.class);
    Files.write(source, new byte[]{0, 1, 2});
    assertThatThrownBy(() -> encoder.encode(source, "video/mp4")).isInstanceOf(IOException.class);
  }
}
