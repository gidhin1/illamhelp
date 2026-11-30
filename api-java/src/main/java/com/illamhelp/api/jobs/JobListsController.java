package com.illamhelp.api.jobs;

import com.illamhelp.api.common.CurrentUser;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class JobListsController {
  private final JobLists lists;

  public JobListsController(JobLists lists) {
    this.lists = lists;
  }

  public record Paging(Integer limit, String cursor) {}
  public record Discover(String q, String category, String area, Double latitude, Double longitude, Double radiusKm,
                         Integer limit, String cursor, String sort) {}

  @GetMapping("/jobs/discover")
  public JobLists.DiscoverPage discover(@AuthenticationPrincipal Jwt jwt, @ModelAttribute Discover input) {
    var filters = new JobLists.Filters(input.q(), input.category(), input.area(), input.latitude(), input.longitude(), input.radiusKm(), JobLists.Sort.parse(input.sort()));
    return lists.discover(actor(jwt), filters, input.limit(), input.cursor());
  }

  @GetMapping("/jobs/mine/posted")
  public JobLists.Page<JobLists.Posted> posted(@AuthenticationPrincipal Jwt jwt, @ModelAttribute Paging page) {
    return lists.posted(actor(jwt), page.limit(), page.cursor());
  }

  @GetMapping("/jobs/mine/assigned")
  public JobLists.Page<JobLists.Card> assigned(@AuthenticationPrincipal Jwt jwt, @ModelAttribute Paging page) {
    return lists.assigned(actor(jwt), page.limit(), page.cursor());
  }

  @GetMapping("/jobs/mine/applications")
  public JobLists.Page<JobLists.Application> applications(@AuthenticationPrincipal Jwt jwt, @ModelAttribute Paging page) {
    return lists.applications(actor(jwt), page.limit(), page.cursor());
  }

  private static UUID actor(Jwt jwt) {
    return UUID.fromString(CurrentUser.fromJwt(jwt).userId());
  }
}
