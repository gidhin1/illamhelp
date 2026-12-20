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
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import javax.imageio.ImageIO;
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
    for (int duration : List.of(2, 61)) {
      Path source = directory.resolve("silent" + duration);
      VideoContentScanner.run(List.of(ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
          "color=c=red:s=96x64:r=1:d=" + duration, "-an", "-c:v", "libvpx-vp9", "-f", "webm",
          source.toString()), 15, false);
      if (duration > 60) {
        assertThatThrownBy(() -> encoder.encode(source, "video/webm")).isInstanceOf(IOException.class);
        continue;
      }
      var result = encoder.encode(source, "video/webm");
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
