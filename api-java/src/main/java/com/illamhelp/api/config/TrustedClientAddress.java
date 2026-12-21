package com.illamhelp.api.config;

import com.google.common.net.InetAddresses;
import jakarta.servlet.http.HttpServletRequest;
import java.net.InetAddress;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

/** Resolves one canonical, numeric rate-limit key without looking up hostnames. */
final class TrustedClientAddress {
  private static final int MAX_FORWARDED_LENGTH = 1024;
  private static final int MAX_HOPS = 16;
  private static final Pattern LITERAL = Pattern.compile("[ \t]*([0-9A-Fa-f:.]{1,45})[ \t]*");
  private final List<CidrBlock> trusted;

  TrustedClientAddress(String cidrs) {
    trusted = Arrays.stream(cidrs.split(","))
        .map(String::trim)
        .filter(value -> !value.isEmpty())
        .map(CidrBlock::parse)
        .toList();
  }

  String resolve(HttpServletRequest request) {
    InetAddress peer = literal(request.getRemoteAddr());
    if (peer == null) return "unknown";
    String fallback = InetAddresses.toAddrString(peer);
    if (!trusted(peer)) return fallback;

    // Repeated header fields form one ordered chain. Bound it before splitting.
    var headers = request.getHeaders("X-Forwarded-For");
    if (headers == null || !headers.hasMoreElements()) return fallback;
    var chain = new StringBuilder();
    for (int lineNumber = 0; headers.hasMoreElements(); lineNumber++) {
      String line = headers.nextElement();
      if (lineNumber >= MAX_HOPS) return fallback;
      if (lineNumber > 0) chain.append(',');
      if (line == null || line.length() > MAX_FORWARDED_LENGTH - chain.length()) return fallback;
      chain.append(line);
    }

    // Each trusted proxy appends its observed peer. Anything to the left
    // of the first untrusted hop is outside our trust boundary.
    String[] hops = chain.toString().split(",", MAX_HOPS + 1);
    if (hops.length > MAX_HOPS) return fallback;
    for (int i = hops.length - 1; i >= 0; i--) {
      InetAddress hop = literal(hops[i]);
      if (hop == null) return fallback;
      if (!trusted(hop)) return InetAddresses.toAddrString(hop);
    }
    return fallback;
  }

  private boolean trusted(InetAddress address) {
    byte[] bytes = address.getAddress();
    return trusted.stream().anyMatch(block -> block.contains(bytes));
  }

  private static InetAddress literal(String text) {
    // Exclude zones, port decorations, names and non-ASCII digits.
    if (text == null) return null;
    var match = LITERAL.matcher(text);
    if (!match.matches()) return null;
    try {
      return InetAddresses.forString(match.group(1));
    } catch (IllegalArgumentException malformed) {
      return null;
    }
  }

  private record CidrBlock(byte[] network, int bits) {
    static CidrBlock parse(String value) {
      String[] parts = value.split("/", 2);
      InetAddress address = literal(parts[0]);
      if (address == null || (parts.length == 2 && !parts[1].matches("[0-9]{1,3}"))) {
        throw new IllegalArgumentException("Invalid trusted proxy CIDR: " + value);
      }
      byte[] bytes = address.getAddress();
      int bits = parts.length == 1 ? bytes.length * 8 : Integer.parseInt(parts[1]);
      // Use IPv4 CIDRs for IPv4-mapped peers so the prefix is unambiguous.
      if (bits > bytes.length * 8 || (parts[0].contains(":") && bytes.length == 4)) {
        throw new IllegalArgumentException("Invalid trusted proxy CIDR prefix: " + value);
      }
      return new CidrBlock(bytes, bits);
    }

    boolean contains(byte[] candidate) {
      if (candidate.length != network.length) return false;
      int whole = bits / 8;
      if (!Arrays.equals(network, 0, whole, candidate, 0, whole)) return false;
      int remaining = bits % 8;
      if (remaining == 0) return true;
      int mask = 0xff << (8 - remaining);
      return (candidate[whole] & mask) == (network[whole] & mask);
    }
  }
}
