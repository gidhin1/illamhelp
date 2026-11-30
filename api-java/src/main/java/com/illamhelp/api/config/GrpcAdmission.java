package com.illamhelp.api.config;

import com.illamhelp.api.proto.media.AdminMediaServiceGrpc;
import io.grpc.ForwardingServerCallListener;
import io.grpc.Metadata;
import io.grpc.ServerCall;
import io.grpc.ServerCallHandler;
import io.grpc.ServerInterceptor;
import io.grpc.Status;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.grpc.server.GlobalServerInterceptor;
import org.springframework.stereotype.Component;

@Component
@GlobalServerInterceptor
@Order(Ordered.HIGHEST_PRECEDENCE)
class GrpcAdmission implements ServerInterceptor {
  private final RequestCapacity capacity;

  GrpcAdmission(RequestCapacity capacity) {
    this.capacity = capacity;
  }

  @Override
  public <Req, Resp> ServerCall.Listener<Req> interceptCall(ServerCall<Req, Resp> call, Metadata headers,
      ServerCallHandler<Req, Resp> next) {
    var method = call.getMethodDescriptor();
    var lane = method.getFullMethodName().equals(AdminMediaServiceGrpc.getProcessModerationJobsMethod().getFullMethodName())
        ? RequestCapacity.Lane.MODERATION : RequestCapacity.Lane.GENERAL;
    // The synchronous unary media handlers do their work in onHalfClose. A client
    // sending an incomplete message must not occupy an interactive execution slot.
    return new ForwardingServerCallListener.SimpleForwardingServerCallListener<>(next.startCall(call, headers)) {
      @Override public void onHalfClose() {
        if (!capacity.acquire(lane, "grpc")) {
          call.close(Status.RESOURCE_EXHAUSTED.withDescription("The service is busy. Try again shortly."), new Metadata());
          return;
        }
        try {
          super.onHalfClose();
        } finally {
          capacity.release(lane);
        }
      }
    };
  }
}
