package com.illamhelp.api.media;

import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.config.RequestQuotas;
import com.illamhelp.api.config.RequestQuotas.MediaWrite;
import com.illamhelp.api.proto.media.CompleteUploadRequest;
import com.illamhelp.api.proto.media.CreateUploadTicketRequest;
import com.illamhelp.api.proto.media.DownloadableMediaPage;
import com.illamhelp.api.proto.media.ListJobMediaRequest;
import com.illamhelp.api.proto.media.ListMyMediaRequest;
import com.illamhelp.api.proto.media.ListProfileMediaRequest;
import com.illamhelp.api.proto.media.ListVerificationDocumentsRequest;
import com.illamhelp.api.proto.media.MediaPage;
import com.illamhelp.api.proto.media.RequestMediaReviewRequest;
import com.illamhelp.api.proto.media.UploadTicket;
import io.grpc.stub.StreamObserver;
import org.springframework.stereotype.Service;

@Service
public class GrpcMediaService extends com.illamhelp.api.proto.media.MediaServiceGrpc.MediaServiceImplBase {
  private final MediaService mediaService;
  private final RequestQuotas quotas;
  private final MemberOnboarding onboarding;

  public GrpcMediaService(MediaService mediaService, MemberOnboarding onboarding, RequestQuotas quotas) {
    this.quotas = quotas;
    this.onboarding = onboarding;
    this.mediaService = mediaService;
  }

  @Override
  public void createUploadTicket(CreateUploadTicketRequest request, StreamObserver<UploadTicket> responseObserver) {
    try {
      AuthenticatedUser user = GrpcAuth.currentUser(onboarding);
      quotas.requireMediaWrite(MediaWrite.TICKET, user.userId());
      MediaService.UploadTicketResponse ticket = mediaService.uploadTicket(user.userId(),
          new MediaService.UploadTicketInput(
              GrpcMediaMappers.kind(request.getKind()),
              request.getContentType(),
              request.getFileSizeBytes(),
              request.getChecksumSha256(),
              request.getOriginalFileName(),
              request.getJobId().isBlank() ? null : request.getJobId(),
              GrpcMediaMappers.purpose(request.getPurpose())));
      responseObserver.onNext(UploadTicket.newBuilder()
          .setUploadUrl(GrpcMediaMappers.value(ticket.uploadUrl()))
          .setExpiresAt(GrpcMediaMappers.value(ticket.expiresAt()))
          .putAllRequiredHeaders(ticket.requiredHeaders())
          .setMediaId(GrpcMediaMappers.value(ticket.mediaId()))
          .setBucketName(GrpcMediaMappers.value(ticket.bucketName()))
          .setObjectKey(GrpcMediaMappers.value(ticket.objectKey()))
          .build());
      responseObserver.onCompleted();
    } catch (Throwable throwable) {
      responseObserver.onError(GrpcMediaMappers.status(throwable));
    }
  }

  @Override
  public void completeUpload(CompleteUploadRequest request, StreamObserver<com.illamhelp.api.proto.media.MediaAsset> responseObserver) {
    try {
      AuthenticatedUser user = GrpcAuth.currentUser(onboarding);
      quotas.requireMediaWrite(MediaWrite.COMPLETE, user.userId());
      responseObserver.onNext(GrpcMediaMappers.mediaAsset(
          mediaService.complete(user.userId(), request.getMediaId(), request.getEtag())));
      responseObserver.onCompleted();
    } catch (Throwable throwable) {
      responseObserver.onError(GrpcMediaMappers.status(throwable));
    }
  }

  @Override
  public void requestMediaReview(RequestMediaReviewRequest request,
      StreamObserver<com.illamhelp.api.proto.media.MediaAsset> responseObserver) {
    try {
      AuthenticatedUser user = GrpcAuth.currentUser(onboarding);
      quotas.requireMediaWrite(MediaWrite.REVIEW, user.userId());
      responseObserver.onNext(GrpcMediaMappers.mediaAsset(mediaService.requestReview(user.userId(), request.getMediaId())));
      responseObserver.onCompleted();
    } catch (Throwable throwable) {
      responseObserver.onError(GrpcMediaMappers.status(throwable));
    }
  }

  @Override
  public void listMyMedia(ListMyMediaRequest request, StreamObserver<MediaPage> responseObserver) {
    try {
      AuthenticatedUser user = GrpcAuth.currentUser(onboarding);
      MediaService.MediaPage<MediaService.MediaAssetRecord> page =
          mediaService.listMine(user.userId(), request.getLimit() == 0 ? null : request.getLimit(), request.getCursor());
      responseObserver.onNext(MediaPage.newBuilder()
          .addAllItems(page.items().stream().map(GrpcMediaMappers::mediaAsset).toList())
          .setLimit(page.limit())
          .setNextCursor(GrpcMediaMappers.value(page.nextCursor()))
          .build());
      responseObserver.onCompleted();
    } catch (Throwable throwable) {
      responseObserver.onError(GrpcMediaMappers.status(throwable));
    }
  }

  @Override
  public void listProfileMedia(ListProfileMediaRequest request, StreamObserver<DownloadableMediaPage> responseObserver) {
    try {
      AuthenticatedUser user = GrpcAuth.currentUser(onboarding);
      MediaService.MediaPage<MediaService.PublicMediaRecord> page =
          mediaService.listProfileMedia(user, request.getProfileUserId(), request.getLimit() == 0 ? null : request.getLimit(),
              request.getCursor());
      responseObserver.onNext(downloadablePage(page));
      responseObserver.onCompleted();
    } catch (Throwable throwable) {
      responseObserver.onError(GrpcMediaMappers.status(throwable));
    }
  }

  @Override
  public void listJobMedia(ListJobMediaRequest request, StreamObserver<DownloadableMediaPage> responseObserver) {
    try {
      AuthenticatedUser user = GrpcAuth.currentUser(onboarding);
      MediaService.MediaPage<MediaService.PublicMediaRecord> page =
          mediaService.listJobMedia(user, request.getJobId(), request.getLimit() == 0 ? null : request.getLimit(),
              request.getCursor());
      responseObserver.onNext(downloadablePage(page));
      responseObserver.onCompleted();
    } catch (Throwable throwable) {
      responseObserver.onError(GrpcMediaMappers.status(throwable));
    }
  }

  @Override
  public void listVerificationDocuments(ListVerificationDocumentsRequest request, StreamObserver<MediaPage> responseObserver) {
    try {
      AuthenticatedUser user = GrpcAuth.currentUser(onboarding);
      MediaService.MediaPage<MediaService.MediaAssetRecord> page =
          mediaService.listVerificationDocuments(user.userId(), request.getLimit() == 0 ? null : request.getLimit(),
              request.getCursor());
      responseObserver.onNext(MediaPage.newBuilder()
          .addAllItems(page.items().stream().map(GrpcMediaMappers::mediaAsset).toList())
          .setLimit(page.limit())
          .setNextCursor(GrpcMediaMappers.value(page.nextCursor()))
          .build());
      responseObserver.onCompleted();
    } catch (Throwable throwable) {
      responseObserver.onError(GrpcMediaMappers.status(throwable));
    }
  }

  private DownloadableMediaPage downloadablePage(MediaService.MediaPage<MediaService.PublicMediaRecord> page) {
    return DownloadableMediaPage.newBuilder()
        .addAllItems(page.items().stream().map(GrpcMediaMappers::downloadableMedia).toList())
        .setLimit(page.limit())
        .setNextCursor(GrpcMediaMappers.value(page.nextCursor()))
        .build();
  }
}
