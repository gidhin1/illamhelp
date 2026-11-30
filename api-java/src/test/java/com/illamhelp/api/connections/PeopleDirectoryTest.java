package com.illamhelp.api.connections;

import static com.illamhelp.api.TestFixtures.jwt;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.RETURNS_SELF;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.ScopedListCursor;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;

class PeopleDirectoryTest {
  private final UUID actor = UUID.randomUUID();
  private final JdbcClient db = mock(JdbcClient.class);
  private final ScopedListCursor cursors = new ScopedListCursor("local-directory-test", Clock.systemUTC());
  private final PeopleController people = new PeopleController(new PeopleDirectory(db,
      cursors, new com.illamhelp.api.common.TestRankedWindows(cursors)));

  // The HTTP suite verifies database eligibility. These checks exercise mapping, scope and continuation
  // without requiring a database in the default Maven build.
  private JdbcClient.StatementSpec page(ResultSet... records) {
    var statement = mock(JdbcClient.StatementSpec.class, RETURNS_SELF);
    when(statement.query(any(RowMapper.class))).thenAnswer(call -> {
      RowMapper<?> mapper = call.getArgument(0);
      var items = new ArrayList<>();
      for (int i = 0; i < records.length; i++) items.add(mapper.mapRow(records[i], i));
      var result = mock(JdbcClient.MappedQuerySpec.class);
      when(result.list()).thenReturn(items);
      return result;
    });
    return statement;
  }

  private ResultSet row(String handle) throws Exception {
    var row = mock(ResultSet.class);
    var services = mock(java.sql.Array.class);
    when(services.getArray()).thenReturn(new String[]{"plumbing", "Heating, ventilation"});
    when(row.getArray("service_categories")).thenReturn(services);
    when(row.getString("username")).thenReturn(handle);
    when(row.getString("other_name")).thenReturn(handle);
    when(row.getString("actor_name")).thenReturn("viewer");
    when(row.getString("display_name")).thenReturn("Anita");
    when(row.getString("action")).thenReturn("connect");
    when(row.getObject("user_id", UUID.class)).thenReturn(UUID.randomUUID());
    when(row.getObject("id", UUID.class)).thenReturn(UUID.randomUUID());
    when(row.getObject("user_a_id", UUID.class)).thenReturn(actor);
    when(row.getTimestamp("requested_at")).thenReturn(Timestamp.from(Instant.parse("2026-11-29T10:00:00Z")));
    return row;
  }

  @Test void workerCardsPreservePublicFacetsAndBindTheNextPageToItsSearch() throws Exception {
    var anita = row("anita");
    var second = row("another_worker");
    var firstRead = page(anita, second);
    var lastRead = page(second);
    var select = mock(JdbcClient.StatementSpec.class, RETURNS_SELF);
    var ids = mock(JdbcClient.MappedQuerySpec.class);
    var order = java.util.List.of(anita.getObject("user_id", UUID.class), second.getObject("user_id", UUID.class));
    when(ids.list()).thenReturn(order);
    when(select.query(UUID.class)).thenReturn(ids);
    when(db.sql(anyString())).thenReturn(select,firstRead,lastRead);
    var user = jwt(actor.toString());
    var first = people.search(user, "workers", new PeopleController.Search(" plumber ", "Pune", null, 1, null));
    assertThat(first.items()).extracting(PeopleDirectory.Member::userId).containsExactly("anita");
    assertThat(first.items().getFirst().serviceCategories()).containsExactly("plumbing", "Heating, ventilation");
    assertThat(first.items().getFirst().invitationId()).isNull();
    assertThat(first.nextCursor()).isNotBlank();
    var next = new PeopleController.Search("plumber", "Pune", null, 1, first.nextCursor());
    assertThatThrownBy(() -> people.search(user, "members", next)).isInstanceOf(ApiException.class);
    var last = people.search(user, "workers", next);
    assertThat(last.items()).extracting(PeopleDirectory.Member::userId).containsExactly("another_worker");
    assertThat(last.nextCursor()).isNull();
  }

  @Test void relationshipCardsUsePublicHandlesRegardlessOfWhichSideRequested() throws Exception {
    var incoming = row("sender");
    var sent = row("recipient");
    when(sent.getObject("user_a_id", UUID.class)).thenReturn(UUID.randomUUID());
    when(sent.getObject("requested_by_user_id", UUID.class)).thenReturn(actor);
    var incomingRead = page(incoming);
    var sentRead = page(sent);
    when(db.sql(anyString())).thenReturn(incomingRead, sentRead);
    var defaults = new PeopleController.Paging(null, null);
    var received = people.relationships(jwt(actor.toString()), "incoming", defaults);
    assertThat(received.limit()).isEqualTo(20);
    assertThat(received.items().getFirst().userAId()).isEqualTo("viewer");
    assertThat(received.items().getFirst().requestedByUserId()).isEqualTo("sender");
    var outgoing = people.relationships(jwt(actor.toString()), "sent", defaults).items().getFirst();
    assertThat(outgoing.userAId()).isEqualTo("recipient");
    assertThat(outgoing.userBId()).isEqualTo("viewer");
    assertThat(outgoing.requestedByUserId()).isEqualTo("viewer");
  }

  @Test void emptyLookupAndImplicitWideningNeverReadTheDirectory() {
    var user = jwt(actor.toString());
    var empty = new PeopleController.Search(null, null, null, null, null);
    assertThatThrownBy(() -> people.search(user, "members", empty)).hasMessage("Enter a name or member ID.");
    assertThatThrownBy(() -> people.search(user, "workers", empty)).hasMessage("Enter a service or area.");
    var widerOnly = new PeopleController.Search("plumbing", "", "Mumbai", null, null);
    assertThatThrownBy(() -> people.search(user, "workers", widerOnly)).isInstanceOf(ApiException.class);
    verifyNoInteractions(db);
  }
}
