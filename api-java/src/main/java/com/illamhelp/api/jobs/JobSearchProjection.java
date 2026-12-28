package com.illamhelp.api.jobs;

import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
public class JobSearchProjection {
  private final JdbcClient db;
  private final JobsSearchService search;

  public JobSearchProjection(JdbcClient db, JobsSearchService search) {
    this.db = db;
    this.search = search;
  }

  public boolean enabled() { return search.indexingEnabled(); }

  public void refresh(UUID id) {
    if (!search.indexingEnabled()) return;
    var targets = search.projectionTargets();
    // A single MVCC snapshot couples the content to its fence, including after deletion.
    var state = db.sql("""
        SELECT revision,document::text FROM job_search_projection WHERE job_id=:id
        """).param("id",id).query((rs,row) -> new State(rs.getLong(1),rs.getString(2))).optional()
        .orElseThrow(() -> new IllegalStateException("Missing job search projection"));
    search.writeProjection(targets, id.toString(), state.revision(), state.document());
  }

  private record State(long revision, String document) {}
}
