package com.illamhelp.api.events;

import illamhelp.internal.events.MediaEvents.MediaChanged;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class InternalEventsService {
  private final InternalEventOutboxRepository repository;

  public InternalEventsService(InternalEventOutboxRepository repository) {
    this.repository = repository;
  }

  public void mediaUploadTicketIssued(String actor, String mediaId) {
    append("internal.media.upload_ticket_issued", actor, mediaId);
  }

  public void mediaUploadCompleted(String actor, String mediaId) {
    append("internal.media.upload_completed", actor, mediaId);
  }

  private void append(String subject, String actor, String mediaId) {
    repository.save(new InternalEventOutboxEntity(subject, UUID.fromString(actor),
        MediaChanged.newBuilder().setMediaId(mediaId).build().toByteArray(), Map.of("mediaId", mediaId),
        Map.of("contentType", "application/x-protobuf")));
  }
}
