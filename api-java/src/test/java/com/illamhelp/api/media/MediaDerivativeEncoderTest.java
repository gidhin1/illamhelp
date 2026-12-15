package com.illamhelp.api.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MediaDerivativeEncoderTest {
  private static final String MARKER = "SYNTHETIC_PRIVATE";
  private final ObjectMapper mapper = new ObjectMapper();
  private final MediaDerivativeEncoder photos = new MediaDerivativeEncoder("", "", mapper);
  @TempDir Path directory;

  @ParameterizedTest
  @ValueSource(ints = {0, 1, 2, 3, 4, 5, 6, 7, 8})
  void respectsExifIncludingMirrorsAndRemovesDeviceAndGps(int orientation) throws Exception {
    Path upload = image("jpeg", orientation, false);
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
    var result = photos.encode(image("png", 6, true), "image/png");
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
      var source = image(format, 6, false);
      var bytes = Files.readAllBytes(source);
      Files.write(source, Arrays.copyOf(bytes, bytes.length - 2));
      expectFailure(source, "image/" + format);
    }
  }

  @Test
  void failsClosedForUnverifiableMetadataMismatchedMimeOrUnavailableTools() throws Exception {
    Path file = image("jpeg", 9, false);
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

  private Path image(String format, int orientation, boolean transparent) throws IOException {
    var image = new BufferedImage(96, 48, transparent ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB);
    for (int y = 0; y < 48; y++) for (int x = 0; x < 96; x++) {
      image.setRGB(x, y, x < 48 ? (transparent ? 0x00ff0000 : Color.RED.getRGB()) : Color.BLUE.getRGB());
    }
    var encoded = new ByteArrayOutputStream();
    assertThat(ImageIO.write(image, format, encoded)).isTrue();
    byte[] pixels = encoded.toByteArray();
    var upload = directory.resolve("upload");
    byte[] tiff = tiff(orientation);
    try (var out = new DataOutputStream(Files.newOutputStream(upload))) {
      if ("jpeg".equals(format)) {
        int afterJfif = 4 + Short.toUnsignedInt(ByteBuffer.wrap(pixels).getShort(4));
        out.write(pixels, 0, afterJfif);
        out.writeShort(0xffe1);
        out.writeShort(tiff.length + 8);
        out.writeBytes("Exif\0\0");
        out.write(tiff);
        out.write(pixels, afterJfif, pixels.length - afterJfif);
      } else {
        out.write(pixels, 0, 33); // signature and IHDR
        out.writeInt(tiff.length);
        out.writeBytes("eXIf");
        out.write(tiff);
        var crc = new CRC32();
        crc.update("eXIf".getBytes(StandardCharsets.US_ASCII));
        crc.update(tiff);
        out.writeInt((int) crc.getValue());
        out.write(pixels, 33, pixels.length - 33);
      }
    }
    return upload;
  }

  private byte[] tiff(int orientation) {
    byte[] device = (MARKER + "\0").getBytes(StandardCharsets.US_ASCII);
    int gps = 50 + device.length, values = gps + 54;
    ByteBuffer data = ByteBuffer.allocate(values + 48).order(ByteOrder.LITTLE_ENDIAN);
    data.putShort((short) 0x4949).putShort((short) 42).putInt(8).putShort((short) 3);
    data.putShort((short) 0x010f).putShort((short) 2).putInt(device.length).putInt(50);
    data.putShort((short) 0x0112).putShort((short) 3).putInt(1).putInt(orientation);
    data.putShort((short) 0x8825).putShort((short) 4).putInt(1).putInt(gps);
    data.putInt(0).put(device).putShort((short) 4);
    data.putShort((short) 1).putShort((short) 2).putInt(2).putInt('N');
    data.putShort((short) 2).putShort((short) 5).putInt(3).putInt(values);
    data.putShort((short) 3).putShort((short) 2).putInt(2).putInt('E');
    data.putShort((short) 4).putShort((short) 5).putInt(3).putInt(values + 24);
    data.putInt(0);
    for (int part : List.of(12, 34, 56, 67, 12, 30)) data.putInt(part).putInt(1);
    return data.array();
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
    Path raw = directory.resolve("raw.mp4"), source = directory.resolve("upload");
    Path chapters = Files.writeString(directory.resolve("chapters"), ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\n"
        + "START=0\nEND=1900\ntitle=" + MARKER + "\n");
    Path subtitles = Files.writeString(directory.resolve("captions.srt"), "1\n00:00:00,000 --> 00:00:01,900\n" + MARKER + "\n");
    VideoContentScanner.run(List.of(ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "color=c=red:s=96x64:r=8:d=2", "-f", "lavfi", "-i", "sine=frequency=1120:duration=2",
        "-i", subtitles.toString(), "-f", "ffmetadata", "-i", chapters.toString(),
        "-map", "0:v", "-map", "1:a", "-map", "2:s", "-map_chapters", "3",
        "-c:v", "libx264", "-c:a", "aac", "-c:s", "mov_text", raw.toString()), 15, false);
    VideoContentScanner.run(List.of(ffmpeg, "-nostdin", "-v", "error", "-display_rotation:v:0", "90",
        "-i", raw.toString(), "-map", "0:v", "-map", "0:a", "-map", "0:s", "-map_chapters", "0", "-c", "copy",
        "-metadata", "location=+12.345+067.890/", "-metadata", "title=" + MARKER, "-metadata:s:v:0",
        "handler_name=" + MARKER, "-f", "mp4", source.toString()), 15, false);
    JsonNode original = inspect(ffprobe, source);
    assertThat(original.toString()).contains("rotation", MARKER, "location", "subtitle");
    assertThat(original.path("chapters").size()).isOne();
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

  private JsonNode inspect(String ffprobe, Path file) throws IOException {
    return mapper.readTree(VideoContentScanner.run(List.of(ffprobe, "-v", "error", "-show_entries",
        "format_tags:stream_tags:stream=codec_type,width,height:stream_side_data=rotation:chapter=id",
        "-of", "json", file.toString()), 6, false));
  }
}
