package com.illamhelp.api.media;

import java.awt.geom.AffineTransform;
import java.io.IOException;
import java.nio.ByteOrder;
import javax.imageio.stream.ImageInputStream;

/** Read only the orientation short in Exif's first directory, never nested tags or thumbnails. */
final class PhotoOrientation {
  private PhotoOrientation() {}

  static AffineTransform transform(int orientation, int w, int h) {
    return switch (orientation) {
      case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0);
      case 3 -> new AffineTransform(-1, 0, 0, -1, w, h);
      case 4 -> new AffineTransform(1, 0, 0, -1, 0, h);
      case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
      case 6 -> new AffineTransform(0, 1, -1, 0, h, 0);
      case 7 -> new AffineTransform(0, -1, -1, 0, h, w);
      case 8 -> new AffineTransform(0, -1, 1, 0, 0, w);
      default -> new AffineTransform();
    };
  }

  static int read(ImageInputStream input, String type) throws IOException {
    boolean jpeg = "image/jpeg".equals(type);
    boolean webp = "image/webp".equals(type);
    if (webp) {
      input.seek(4);
      if (Integer.toUnsignedLong(Integer.reverseBytes(input.readInt())) + 8 != input.length()) throw invalid();
    }
    input.seek(jpeg ? 2 : webp ? 12 : 8);
    int orientation = 0;
    for (int chunks = 0; chunks < 4096; chunks++) {
      boolean exif;
      long length, skip;
      if (jpeg) {
        if (input.readUnsignedByte() != 0xff) throw invalid();
        int marker = input.readUnsignedByte();
        if (marker == 0xda) break; // Start of scan
        length = input.readUnsignedShort() - 2;
        if (length < 0) throw invalid();
        skip = length;
        exif = marker == 0xe1;
      } else if (webp) {
        if (input.getStreamPosition() == input.length()) break;
        int tag = input.readInt();
        if (tag == 0x414e494d) throw invalid(); // ANIM
        length = Integer.toUnsignedLong(Integer.reverseBytes(input.readInt()));
        skip = length + (length & 1);
        exif = tag == 0x45584946; // EXIF
      } else {
        length = input.readUnsignedInt();
        int tag = input.readInt();
        if (tag == 0x49454e44) { // IEND
          if (length != 0 || input.readInt() != 0xae426082) throw invalid();
          break;
        }
        if (tag == 0x6163544c) throw invalid(); // acTL (animated PNG)
        skip = length + 4; // CRC
        exif = tag == 0x65584966; // eXIf
      }
      long start = input.getStreamPosition();
      if (start + skip > input.length()) throw invalid();
      if (exif) {
        boolean prefix = length >= 6 && input.readInt() == 0x45786966 && input.readUnsignedShort() == 0;
        // JPEG APP1 also carries XMP, so only parse segments with an Exif header.
        if (prefix || !jpeg) {
          if (orientation != 0) throw invalid();
          orientation = tiff(input, prefix ? start + 6 : start, start + length);
          input.setByteOrder(ByteOrder.BIG_ENDIAN);
        }
      }
      input.seek(start + skip);
      if (chunks == 4095) throw invalid();
    }
    return orientation == 0 ? 1 : orientation;
  }

  private static int tiff(ImageInputStream input, long start, long end) throws IOException {
    if (end - start < 8) throw invalid();
    input.seek(start);
    int order = input.readUnsignedShort();
    if (order == 0x4949) input.setByteOrder(ByteOrder.LITTLE_ENDIAN);
    else if (order != 0x4d4d) throw invalid();
    if (input.readUnsignedShort() != 42) throw invalid();
    long offset = input.readUnsignedInt();
    if (offset < 8 || start + offset + 2 > end) throw invalid();
    input.seek(start + offset);
    int entries = input.readUnsignedShort();
    if (entries > 1024 || input.getStreamPosition() + 12L * entries > end) throw invalid();
    for (int i = 0; i < entries; i++) {
      if (input.readUnsignedShort() == 0x0112) {
        if (input.readUnsignedShort() != 3 || input.readUnsignedInt() != 1) throw invalid();
        int orientation = input.readUnsignedShort();
        // Some cameras write zero for unspecified orientation (including our Commons fixture).
        if (orientation > 8) throw invalid();
        return orientation == 0 ? 1 : orientation;
      }
      input.skipBytes(10);
    }
    return 1;
  }

  private static IOException invalid() {
    return new IOException("Invalid or unsupported photo metadata");
  }
}
