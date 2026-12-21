package com.illamhelp.api.config;

import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class TrustedClientAddressTest {
  private static final String PROXIES = "10.0.0.0/8, 2001:db8:abcd::/48, 192.0.2.128/25";
  private final TrustedClientAddress address = new TrustedClientAddress(PROXIES);

  @Test void separateHeaderLinesAndCommaSeparatedValuesHaveTheSameTrustBoundary() {
    var repeated = login("10.0.0.1", "198.51.100.12, 198.51.100.15", "203.0.113.1, 10.0.0.2", "2001:db8:abcd::42");
    var combined = login("10.0.0.1", "198.51.100.12, 198.51.100.15, 203.0.113.1, 10.0.0.2, 2001:db8:abcd::42");
    assertThat(address.resolve(repeated)).isEqualTo("203.0.113.1");
    assertThat(address.resolve(combined)).isEqualTo("203.0.113.1");
    assertThat(address.resolve(login("10.0.0.1", "", "203.0.113.1, 10.0.0.2"))).isEqualTo("203.0.113.1");
    assertThat(address.resolve(login("10.0.0.1", "unknown, 203.0.113.1, 10.0.0.2"))).isEqualTo("203.0.113.1");
  }

  @Test void onlyExplicitlyTrustedPeersCanForward() {
    var plain = new TrustedClientAddress("");
    assertThat(plain.resolve(login("10.0.0.1", "203.0.113.1"))).isEqualTo("10.0.0.1");
    assertThat(address.resolve(login("192.0.2.127", "203.0.113.1"))).isEqualTo("192.0.2.127");
    assertThat(address.resolve(login("192.0.2.128", "203.0.113.1"))).isEqualTo("203.0.113.1");
    assertThat(address.resolve(login("2001:db8:abce::1", "203.0.113.1"))).isEqualTo("2001:db8:abce::1");
    assertThat(address.resolve(login("invalid", "203.0.113.1"))).isEqualTo("unknown");
  }

  @Test void numericAddressesHaveOneRepresentationAcrossPeersAndHops() {
    var single = new TrustedClientAddress("10.0.0.1");
    assertThat(single.resolve(login("::ffff:10.0.0.1", " 2001:0DB8:0000:0:0:0:0:A "))).isEqualTo("2001:db8::a");
    assertThat(single.resolve(login("10.0.0.2", "203.0.113.2"))).isEqualTo("10.0.0.2");
    assertThat(address.resolve(login("2001:db8:abcd::1", "::ffff:203.0.113.1"))).isEqualTo("203.0.113.1");
  }

  @ParameterizedTest
  @ValueSource(strings = {"", " ", "unknown", "localhost", "127.1", "010.0.0.1", "203.0.113.1:1234",
      "[2001:db8::a]", "fe80::1%en0", "300.0.0.1", "2001:::2", "203.0.113.1,"})
  void invalidHopNeverFallsThroughToAnEarlierValue(String hop) {
    assertThat(address.resolve(login("10.0.0.1", "203.0.113.99", hop, "10.0.0.2"))).isEqualTo("10.0.0.1");
  }

  @Test void boundsCoverTheWholeChainAndMissingOrAllTrustedChainsUseThePeer() {
    String peer = "10.0.0.1";
    assertThat(address.resolve(login(peer))).isEqualTo(peer);
    assertThat(address.resolve(login(peer, "10.0.0.2, 10.0.0.3"))).isEqualTo(peer);
    assertThat(address.resolve(login(peer, "203.0.113.1", "10.0.0.2,".repeat(14) + "10.0.0.2"))).isEqualTo("203.0.113.1");
    assertThat(address.resolve(login(peer, "203.0.113.1", "10.0.0.2,".repeat(15) + "10.0.0.2"))).isEqualTo(peer);
    assertThat(address.resolve(login(peer, " ".repeat(506) + "203.0.113.1", " ".repeat(506) + peer))).isEqualTo(peer);
  }

  @ParameterizedTest
  @ValueSource(strings = {"localhost", "127.1/32", "10.0.0.0/33", "2001:db8::/129",
      "10.0.0.0/-1", "/8", "10.0.0.0/", "::ffff:192.0.2.0/24"})
  void invalidProxyConfigurationFailsAtStartup(String value) {
    assertThatThrownBy(() -> new TrustedClientAddress(value)).isInstanceOf(IllegalArgumentException.class);
  }

  @Test void changingUntrustedPrefixCannotResetTheLoginQuota() throws Exception {
    var guard = new RequestGuardFilter(properties(PROXIES));
    assertThat(status(guard, login("10.0.0.1", "198.51.100.1", "203.0.113.1"))).isEqualTo(200);
    assertThat(status(guard, login("10.0.0.2", "198.51.100.2, ::ffff:203.0.113.1"))).isEqualTo(429);
    assertThat(status(guard, login("10.0.0.2", "198.51.100.1, 203.0.113.2"))).isEqualTo(200);
  }

  private static int status(RequestGuardFilter guard, MockHttpServletRequest request) throws Exception {
    var response = new MockHttpServletResponse();
    guard.doFilterInternal(request, response, (req, res) -> {});
    return response.getStatus();
  }

  private static MockHttpServletRequest login(String peer, String... lines) {
    var request = new MockHttpServletRequest("POST", "/api/auth/login");
    request.setRemoteAddr(peer);
    for (String line : lines) request.addHeader("X-Forwarded-For", line);
    return request;
  }
}
