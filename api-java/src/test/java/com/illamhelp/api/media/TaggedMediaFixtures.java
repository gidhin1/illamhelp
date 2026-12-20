package com.illamhelp.api.media;

import static org.assertj.core.api.Assertions.assertThat;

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
import java.util.List;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;

/** Synthetic uploads shared between isolated encoder checks and the storage-backed review flow. */
final class TaggedMediaFixtures {
  static final String MARKER = "SYNTHETIC_PRIVATE";

  private TaggedMediaFixtures() {}

  static Path image(Path directory, String format, int orientation, boolean transparent) throws IOException {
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

  private static byte[] tiff(int orientation) {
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

  static Path taggedVideo(Path directory, String ffmpeg, String ffprobe) throws IOException {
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
    return source;
  }

  static JsonNode inspect(String ffprobe, Path file) throws IOException {
    return new ObjectMapper().readTree(VideoContentScanner.run(List.of(ffprobe, "-v", "error", "-show_entries",
        "format_tags:stream_tags:stream=codec_type,width,height:stream_side_data=rotation:chapter=id",
        "-of", "json", file.toString()), 6, false));
  }
}
