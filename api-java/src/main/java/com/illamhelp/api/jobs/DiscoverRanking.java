package com.illamhelp.api.jobs;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Scores only the bounded, currently authorized Discover shortlist. */
final class DiscoverRanking {
  static final double MATCH_WEIGHT = 0.50;
  static final double DISTANCE_WEIGHT = 0.30;
  static final double FRESHNESS_WEIGHT = 0.20;
  static final double DISTANCE_HALF_LIFE_KM = 10;
  static final double FRESHNESS_HALF_LIFE_HOURS = 48;
  static final double COMPARABLE_SCORE_GAP = 0.05;

  // Symmetric pairs in the normalized public trade vocabulary.
  private static final List<Set<String>> RELATED = List.of(
      Set.of("electrical", "appliance repair"), Set.of("carpentry", "furniture repair"),
      Set.of("plumbing", "pipe fitting"));

  record Hit(JobLists.Card card, UUID poster, String trade, Double distanceKm,
             int tier, double textMatch) {}
  record Scored(Hit hit, double score, String reason) {}

  static Scored score(Hit hit, JobLists.Filters filters, DiscoverCandidates.Intent intent, Instant now) {
    boolean searching = !filters.q().isEmpty();
    List<String> trades = intent.trade().isEmpty() ? intent.preferences() : List.of(intent.trade());
    boolean hasMatch = searching || !trades.isEmpty();
    boolean hasPlace = filters.radiusKm() != null || !intent.area().isEmpty();
    double fit = hit.textMatch();
    String reason;
    if (searching) {
      reason = switch (hit.tier()) {
        case 3 -> "Exact match";
        case 2 -> "Matches your keywords";
        default -> "Similar spelling";
      };
    } else {
      fit = 0;
      if (trades.contains(hit.trade())) fit = 1;
      else if (RELATED.stream().anyMatch(pair -> pair.contains(hit.trade().replace('_', ' '))
          && trades.stream().map(trade -> trade.replace('_', ' ')).anyMatch(pair::contains))) fit = 0.5;
      reason = fit == 1 ? "Matches your trade" : fit == 0.5 ? "Related trade" : "";
    }
    double proximity = hit.distanceKm() == null ? 0.5 : Math.pow(0.5, hit.distanceKm() / DISTANCE_HALF_LIFE_KM);
    double ageHours = Math.max(0, Duration.between(hit.card().createdAt(), now).toMillis() / 3600000.0);
    double weighted = FRESHNESS_WEIGHT * Math.pow(0.5, ageHours / FRESHNESS_HALF_LIFE_HOURS);
    double weights = FRESHNESS_WEIGHT;
    if (hasMatch) { weighted += MATCH_WEIGHT * fit; weights += MATCH_WEIGHT; }
    if (hasPlace) { weighted += DISTANCE_WEIGHT * proximity; weights += DISTANCE_WEIGHT; }
    if (hasPlace) {
      String place = filters.radiusKm() == null ? hit.card().locationLabel()
          : "Within " + BigDecimal.valueOf(filters.radiusKm()).stripTrailingZeros().toPlainString() + " km";
      if (place != null) reason = reason.isEmpty() ? place : reason + " · " + place;
    }
    if (reason.isEmpty()) reason = "Posting date";
    return new Scored(hit, weighted / weights, reason);
  }

  private static final Comparator<Scored> ORDER = Comparator
      .<Scored>comparingInt(s -> s.hit().tier()).reversed()
      .thenComparing(Comparator.comparingDouble(Scored::score).reversed())
      .thenComparing(s -> s.hit().card().createdAt(), Comparator.reverseOrder())
      // UUID text order agrees with PostgreSQL's unsigned UUID ordering.
      .thenComparing(s -> s.hit().card().id().toString(), Comparator.reverseOrder());

  static List<JobLists.Card> top(List<Scored> scored, int limit) {
    var remaining = new ArrayList<>(scored);
    remaining.sort(ORDER);
    var counts = new HashMap<UUID,Integer>();
    var cards = new ArrayList<JobLists.Card>();
    while (!remaining.isEmpty() && cards.size() < limit) {
      var best = remaining.getFirst();
      int selected = 0;
      if (cards.size() < 10 && counts.getOrDefault(best.hit().poster(), 0) >= 2) {
        for (int i = 1; i < remaining.size(); i++) {
          var alternate = remaining.get(i);
          if (alternate.hit().tier() != best.hit().tier() || best.score() - alternate.score() > COMPARABLE_SCORE_GAP) break;
          if (counts.getOrDefault(alternate.hit().poster(), 0) < 2) { selected = i; break; }
        }
      }
      var next = remaining.remove(selected);
      counts.merge(next.hit().poster(), 1, Integer::sum);
      cards.add(next.hit().card().withReason(next.reason()));
    }
    return cards;
  }
}
