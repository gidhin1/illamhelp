package com.illamhelp.api.media;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import javax.imageio.ImageIO;
import javax.imageio.stream.FileImageInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Rebuild malware-cleared media in a private per-scan directory. Makes no moderation decisions. */
@Component
class MediaDerivativeEncoder {
  private static final long PHOTO_LIMIT = 16L * 1024 * 1024;
  private static final long VIDEO_LIMIT = 100L * 1024 * 1024;
  private static final int MAX_VIDEO_PIXELS = 8_847_360;
  private final String ffmpeg;
  private final String ffprobe;
  private final ObjectMapper mapper;

  MediaDerivativeEncoder(@Value("${illamhelp.video-ffmpeg-executable:}") String ffmpeg,
      @Value("${illamhelp.video-ffprobe-executable:}") String ffprobe, ObjectMapper mapper) {
    this.ffmpeg = ffmpeg;
    this.ffprobe = ffprobe;
    this.mapper = mapper;
  }

  record Derivative(Path path, String contentType, long size, String sha256) {}

  static final class SourceVideoTooLong extends IOException {}

  // Caller owns the returned file and must remove it with the private scan directory.
  Derivative encode(Path source, String contentType) throws IOException {
    boolean video = switch (contentType) {
      case "image/jpeg", "image/png", "image/webp" -> false;
      case "video/mp4", "video/quicktime", "video/webm" -> true;
      default -> throw new IOException("Unsupported media format");
    };
    long limit = video ? VIDEO_LIMIT : PHOTO_LIMIT;
    checkedSize(source, limit);
    var output = Files.createTempFile(source.toAbsolutePath().getParent(), "review-", video ? ".mp4" : ".jpg");
    boolean complete = false;
    try {
      if (video) {
        video(source, contentType, output);
      } else {
        photo(source, contentType, output);
      }
      long size = checkedSize(output, limit);
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      try (var in = new DigestInputStream(Files.newInputStream(output), digest)) {
        if (in.transferTo(OutputStream.nullOutputStream()) != size) throw new IOException("Incomplete review file");
      }
      complete = true;
      return new Derivative(output, video ? "video/mp4" : "image/jpeg", size, HexFormat.of().formatHex(digest.digest()));
    } catch (RuntimeException | NoSuchAlgorithmException exception) {
      throw new IOException("Unable to prepare review file", exception);
    } finally {
      if (!complete) Files.deleteIfExists(output);
    }
  }

  private static long checkedSize(Path path, long limit) throws IOException {
    if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw new IOException("Missing media file");
    long size = Files.size(path);
    if (size == 0 || size > limit) throw new IOException("Media size outside limits");
    return size;
  }

  private void photo(Path source, String contentType, Path output) throws IOException {
    try (var input = new FileImageInputStream(source.toFile())) {
      var readers = ImageIO.getImageReaders(input);
      if (!readers.hasNext()) throw new IOException("Unreadable photo");
      var reader = readers.next();
      try {
        if (!contentType.equals("image/" + reader.getFormatName().toLowerCase(Locale.ROOT))) {
          throw new IOException("Photo format mismatch");
        }
        int orientation = PhotoOrientation.read(input, contentType);
        input.seek(0);
        reader.setInput(input, true, true);
        reader.addIIOReadWarningListener((ignored, warning) -> {
          // Some readers otherwise recover partial pixels from a truncated stream.
          throw new IllegalArgumentException("Incomplete image");
        });
        int width = reader.getWidth(0);
        int height = reader.getHeight(0);
        if (width <= 0 || height <= 0 || width > 16_384 || height > 16_384 || (long) width * height > 32_000_000 ||
            ("image/webp".equals(contentType) && reader.getNumImages(false) != 1)) {
          throw new IOException("Unsupported photo dimensions or animation");
        }
        var parameters = reader.getDefaultReadParam();
        int stride = (Math.max(width, height) + 2559) / 2560;
        parameters.setSourceSubsampling(stride, stride, 0, 0);
        var image = reader.read(0, parameters);
        try {
          // Rebuild from visible pixels. Discard hidden colour under transparent pixels,
          // thumbnails, file comments, XMP, device profiles and all original Exif fields.
          int w = image.getWidth(), h = image.getHeight();
          var rgb = new BufferedImage(orientation >= 5 ? h : w, orientation >= 5 ? w : h, BufferedImage.TYPE_INT_RGB);
          var graphics = rgb.createGraphics();
          try {
            graphics.transform(PhotoOrientation.transform(orientation, w, h));
            graphics.drawImage(image, 0, 0, Color.WHITE, null);
            if (!ImageIO.write(rgb, "jpeg", output.toFile())) throw new IOException("Missing photo encoder");
          } finally {
            graphics.dispose();
            rgb.flush();
          }
        } finally {
          image.flush();
        }
      } finally {
        reader.dispose();
      }
    }
  }

  private record Movie(double duration, boolean audio, int frames) {}

  private Movie probe(Path file, String contentType, boolean encoded) throws IOException {
    var info = mapper.readTree(VideoContentScanner.run(List.of(ffprobe, "-v", "error",
        "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-max_alloc", "67108864",
        "-show_entries", "format=format_name,duration:stream=codec_type,codec_name,width,height,channels,nb_frames"
            + ":stream_disposition=attached_pic:stream_side_data=rotation",
        "-of", "json", file.toString()), 6, false));
    var format = info.path("format");
    double duration = format.path("duration").asDouble(Double.NaN);
    String family = "video/webm".equals(contentType) ? "matroska" : "mov";
    String name = format.path("format_name").asText();
    if (!(name.equals(family) || name.startsWith(family + ",")) || !Double.isFinite(duration)
        || duration <= 0 || (encoded && duration > 60.1)) {
      throw new IOException("Unsupported video format or duration");
    }
    boolean video = false, audio = false;
    int frames = 0;
    for (JsonNode stream : info.path("streams")) {
      String codec = stream.path("codec_name").asText();
      String type = stream.path("codec_type").asText();
      if ("video".equals(type) && stream.path("disposition").path("attached_pic").asInt() == 0) {
        long w = stream.path("width").asInt(), h = stream.path("height").asInt();
        frames = stream.path("nb_frames").asInt();
        if (video || codec.isBlank() || "unknown".equals(codec) || w < 2 || h < 2 || w * h > MAX_VIDEO_PIXELS ||
            frames < 0 ||
            (encoded && (!"h264".equals(codec) || frames < 1 || stream.findValue("rotation") != null))) {
          throw new IOException("Unsupported video stream");
        }
        video = true;
      } else if ("audio".equals(type)) {
        int channels = stream.path("channels").asInt();
        if (audio || channels < 1 || channels > 8 || (encoded && !"aac".equals(codec))) {
          throw new IOException("Unsupported audio stream");
        }
        audio = true;
      } else if (encoded) {
        throw new IOException("Unexpected stream in review file");
      }
    }
    if (!video) throw new IOException("Missing video stream");
    if (!encoded && duration > 60) {
      // A readable header alone can survive truncation. Check the bounded source
      // decode without retaining any frames or producing an owner-visible copy.
      byte[] progress = VideoContentScanner.run(List.of(ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error",
          "-nostats", "-stats_period", "10", "-progress", "pipe:1",
          "-xerror", "-abort_on", "empty_output_stream", "-err_detect", "explode", "-protocol_whitelist", "file",
          "-format_whitelist", "mov,matroska,webm", "-max_alloc", "67108864", "-threads", "1",
          "-max_pixels", Integer.toString(MAX_VIDEO_PIXELS), "-i", file.toString(), "-map", "0:V:0", "-map", "0:a:0?",
          "-t", "61", "-frames:v", "3601", "-f", "null", "-"), 55, true);
      verifyDecodedOverrun(progress);
      throw new SourceVideoTooLong();
    }
    if (frames > 3600) throw new IOException("Unsupported frame count for review");
    return new Movie(duration, audio, frames);
  }

  // Ignore a long subtitle track or a stale container duration. Only the final
  // progress record from the mapped picture/sound streams can confirm an overrun.
  private static void verifyDecodedOverrun(byte[] progress) throws IOException {
    long endMicros = -1;
    boolean finished = false;
    for (String line : new String(progress, StandardCharsets.US_ASCII).lines().toList()) {
      if (finished || !line.matches("[a-zA-Z0-9_]+=.*")) throw new IOException("Invalid video progress");
      if (line.startsWith("progress=")) {
        if (line.equals("progress=continue")) endMicros = -1;
        else if (line.equals("progress=end")) finished = true;
        else throw new IOException("Unknown video progress state");
      } else if (line.startsWith("out_time_us=")) {
        if (endMicros != -1) throw new IOException("Ambiguous video timing");
        endMicros = line.matches("out_time_us=[0-9]{1,9}") ? Long.parseLong(line.substring("out_time_us=".length())) : 0;
      }
    }
    if (!finished || endMicros <= 60_000_000) throw new IOException("Unconfirmed video duration");
  }

  private void video(Path source, String contentType, Path output) throws IOException {
    if (ffmpeg.isBlank() || ffprobe.isBlank()) throw new IOException("Video encoder unavailable");
    Movie input = probe(source, contentType, false);
    // Decode and re-encode only the primary picture and optional sound. FFmpeg applies
    // the display matrix before filters. Remove captions and codec user data as well
    // as container/track metadata, chapters, artwork, timecode and data streams.
    VideoContentScanner.run(List.of(ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
        "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-max_alloc", "67108864",
        "-threads", "1", "-max_pixels", Integer.toString(MAX_VIDEO_PIXELS), "-i", source.toString(),
        "-map", "0:V:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1", "-map_metadata:s", "-1",
        "-map_chapters", "-1", "-write_tmcd", "0", "-t", "61", "-frames:v", "3601", "-fs", Long.toString(VIDEO_LIMIT),
        "-filter_threads", "1", "-vf", "scale='min(iw,1280)':'min(ih,1280)':force_original_aspect_ratio=decrease:"
            + "force_divisible_by=2,sidedata=mode=delete",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-maxrate", "4M", "-bufsize", "8M",
        "-pix_fmt", "yuv420p", "-fps_mode", "passthrough", "-bsf:v", "filter_units=remove_types=6",
        "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000", "-threads", "2",
        "-movflags", "+faststart", "-f", "mp4", "-y", output.toString()), 55, false);
    checkedSize(output, VIDEO_LIMIT);
    Movie result = probe(output, "video/mp4", true);
    if (input.audio() != result.audio() || Math.abs(input.duration() - result.duration()) > 0.15 ||
        (input.frames() > 0 && input.frames() != result.frames())) {
      throw new IOException("Incomplete video derivative");
    }
  }
}
