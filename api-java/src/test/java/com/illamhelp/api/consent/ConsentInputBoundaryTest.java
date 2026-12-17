package com.illamhelp.api.consent;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class ConsentInputBoundaryTest {
  private static final String CONNECTION = "10000000-0000-4000-8000-000000000001";
  private static final List<String> ALL = List.of("phone", "email", "alternate_phone", "full_address");

  @DisplayName("TC-INT-005-P01 Request and grant purposes use the member clients' UTF-16 and trimming rules")
  @Test void purposeAndFieldBoundaries() {
    final long seed = 17001226;
    var random = new Random(seed);
    var signs = List.of("क", "ന", "é", "e\u0301", "🙂", "a", "\u0301");
    var padding = List.of("", " ", "\t", "\u00a0", "\u2003", "\u2028", "\uFEFF", "\u3000");
    try (var factory = Validation.buildDefaultValidatorFactory()) {
      var validator = factory.getValidator();
      for (int sample = 0; sample < 128; sample++) {
        int units = List.of(0, 1, 2, 3, 4, 199, 200, 201).get(sample % 8);
        var text = new StringBuilder();
        while (text.length() < units) {
          String next = signs.get(random.nextInt(signs.size()));
          text.append(next.length() + text.length() > units ? "a" : next);
        }
        String raw = padding.get(random.nextInt(padding.size())) + text + padding.get(random.nextInt(padding.size()));
        var request = new ConsentController.RequestAccessRequest("member", CONNECTION, ALL, raw);
        var grant = new ConsentController.GrantAccessRequest(ALL, null, raw);
        assertThat(request.purpose()).isEqualTo(text.toString());
        assertThat(grant.purpose()).isEqualTo(text.toString());
        for (var dto : List.of(request, grant)) {
          assertThat(validator.validate(dto).isEmpty()).as("seed %s sample %s", seed, sample)
              .isEqualTo(units >= 3 && units <= 200);
        }
      }
      for (String invalid : Arrays.asList(null, "ab\uD800", "x\uDC00y", "x\0y", "\u00a0\uFEFF \t")) {
        assertThat(validator.validate(new ConsentController.RequestAccessRequest("member", CONNECTION, ALL, invalid)))
            .isNotEmpty();
        assertThat(validator.validate(new ConsentController.GrantAccessRequest(ALL, null, invalid))).isNotEmpty();
      }
      for (List<String> invalid : Arrays.<List<String>>asList(null, List.of(), Arrays.asList("email", null),
          List.of("email", "phone", "full_address", "alternate_phone", "phone"))) {
        assertThat(validator.validate(new ConsentController.RequestAccessRequest("member", CONNECTION, invalid, "abc")))
            .isNotEmpty();
        assertThat(validator.validate(new ConsentController.GrantAccessRequest(invalid, null, "abc"))).isNotEmpty();
      }
    }
  }
}
