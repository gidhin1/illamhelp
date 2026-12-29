package com.illamhelp.api.profiles;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.JsonMaps;
import com.illamhelp.api.media.MediaAssetRepository;
import com.illamhelp.api.media.MediaReviewCopies;
import com.illamhelp.api.storage.StorageService;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
public class VerificationEvidence {
  private final MediaAssetRepository media;
  private final StorageService storage;
  private final ObjectMapper json;

  public VerificationEvidence(MediaAssetRepository media, StorageService storage, ObjectMapper json) {
    this.media = media;
    this.storage = storage;
    this.json = json;
  }

  // Check storage outside the decision transaction. reviewUpdate compares this complete,
  // ordered proof against locked rows so replacing any attachment invalidates the approval.
  String approvalProof(VerificationRequestRepository.ReviewTargetRow request) {
    String[] ids = request.getDocumentMediaIds();
    if (ids == null || ids.length == 0) throw unavailable();
    var checked = new ArrayList<List<?>>();
    for (String id : ids) {
      if (id == null) throw unavailable();
      var row = media.findModerationMedia(id);
      if (row == null || !"approved".equals(row.get("state")) || !"verification_document".equals(row.get("purpose"))
          || !request.getUserId().equals(JsonMaps.uuid(row, "ownerUserId"))
          || !request.getUserId().equals(JsonMaps.uuid(row, "profileUserId"))) throw unavailable();
      var copy = MediaReviewCopies.current(storage, row);
      if (copy == null) throw unavailable();
      checked.add(List.of(id, request.getUserId(), row.get("bucketName"), row.get("objectKey"),
          row.get("screenedSha256"), row.get("screenedEtag"), copy.bucket(), copy.key(), copy.version(),
          copy.sha256(), copy.type(), copy.size()));
    }
    try {
      return json.writeValueAsString(checked);
    } catch (JsonProcessingException invalid) {
      throw unavailable();
    }
  }

  String confirmations(List<VerificationService.ReviewedVideo> videos) {
    try {
      return json.writeValueAsString(videos);
    } catch (JsonProcessingException invalid) {
      throw unavailable();
    }
  }

  private ApiException unavailable() {
    return new ApiException(HttpStatus.CONFLICT,
        "Every document must pass screening before approval. Refresh the request and check each document.");
  }
}
