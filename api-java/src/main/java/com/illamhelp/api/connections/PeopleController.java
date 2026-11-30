package com.illamhelp.api.connections;

import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.ScopedListCursor;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class PeopleController {
  private final PeopleDirectory directory;

  public PeopleController(PeopleDirectory directory) {
    this.directory = directory;
  }

  public record Search(@Size(max = 120) String q, @Size(max = 120) String area, @Size(max = 120) String widerArea,
                       @Min(1) @Max(20) Integer limit, @Size(max = 128) String cursor) {}
  public record Paging(@Min(1) @Max(50) Integer limit, @Size(max = 128) String cursor) {}

  @GetMapping("/people/{mode:members|workers}")
  public PeopleDirectory.Page<PeopleDirectory.Member> search(@AuthenticationPrincipal Jwt jwt, @PathVariable String mode,
      @Valid @ModelAttribute Search input) {
    return directory.search(actor(jwt), mode, text(input.q()), text(input.area()), text(input.widerArea()),
        input.limit() == null ? 20 : input.limit(), input.cursor());
  }

  @GetMapping("/people/{section:incoming|sent|accepted}")
  public PeopleDirectory.Page<PeopleDirectory.Relationship> relationships(@AuthenticationPrincipal Jwt jwt, @PathVariable String section,
      @Valid @ModelAttribute Paging input) {
    return directory.relationships(actor(jwt), section, input.limit() == null ? 20 : input.limit(), input.cursor());
  }

  private static UUID actor(Jwt jwt) {
    return UUID.fromString(CurrentUser.fromJwt(jwt).userId());
  }

  private static String text(String value) {
    return value == null ? "" : ScopedListCursor.normalizeFilter(value);
  }
}
