export type MediaKind = "image" | "video";
export type MediaPurpose = "profile" | "job" | "verification_document";
export type MediaState =
  | "uploaded"
  | "scanning"
  | "ai_reviewed"
  | "human_review_pending"
  | "approved"
  | "rejected"
  | "appeal_pending"
  | "appeal_resolved";

export interface CursorPageResponse<T> {
  items: T[];
  limit: number;
  nextCursor: string | null;
}

export interface MediaAssetRecord {
  id: string;
  ownerUserId: string;
  profileUserId: string | null;
  jobId: string | null;
  kind: MediaKind;
  purpose: MediaPurpose;
  bucketName: string;
  objectKey: string;
  contentType: string;
  fileSizeBytes: number;
  checksumSha256: string;
  rejectionReasonCode?: string | null;
  rejectionMessage?: string | null;
  appealEligible?: boolean;
  state: MediaState;
  createdAt: string;
  updatedAt: string;
}

export interface PublicMediaAssetRecord {
  id: string;
  ownerUserId: string;
  profileUserId: string | null;
  jobId: string | null;
  kind: MediaKind;
  purpose: MediaPurpose;
  contentType: string;
  fileSizeBytes: number;
  state: MediaState;
  createdAt: string;
  updatedAt: string;
  downloadUrl: string;
  downloadUrlExpiresAt: string;
}

export interface UploadTicketRecord {
  mediaId: string;
  bucketName: string;
  objectKey: string;
  uploadUrl: string;
  expiresAt: string;
  requiredHeaders: Record<string, string>;
}

export interface ModerationQueuePage extends CursorPageResponse<ModerationQueueItem> {
  total: number;
}

export interface ModerationQueueItem {
  moderationJobId: string;
  ownerDisplayName: string;
  mediaId: string;
  stage: "technical_validation" | "ai_review" | "human_review";
  status: "pending" | "running" | "approved" | "rejected" | "error";
  reasonCode: string | null;
  moderationCreatedAt: string;
  mediaState: MediaState;
  ownerUserId: string;
  kind: MediaKind;
  purpose: MediaPurpose;
  contentType: string;
  fileSizeBytes: number;
}

export interface ModerationJobRecord {
  id: string;
  mediaAssetId: string;
  stage: "technical_validation" | "ai_review" | "human_review";
  status: "pending" | "running" | "approved" | "rejected" | "error";
  assignedModeratorUserId: string | null;
  reasonCode: string | null;
  details: Record<string, unknown>;
  createdAt: string;
  completedAt: string | null;
}

export interface ModerationDetails {
  media: MediaAssetRecord & {
    moderationReasonCodes: string[];
    aiScores: Record<string, unknown> | null;
    previewUrl: string;
    previewUrlExpiresAt: string;
  };
  moderationJobs: ModerationJobRecord[];
}

export interface ModerationProcessResult {
  selected: number;
  processed: number;
  technicalApproved: number;
  technicalRejected: number;
  aiCompleted: number;
  errors: number;
}

export class GrpcWebError extends Error {
  readonly statusCode: number;
  readonly grpcStatus: number;

  constructor(grpcStatus: number, statusCode = grpcStatusToHttp(grpcStatus)) {
    super(mediaErrorMessage(statusCode));
    this.name = "GrpcWebError";
    this.grpcStatus = grpcStatus;
    this.statusCode = statusCode;
  }
}

export interface MediaClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  captureExpiry?: (accessToken: string) => () => void;
  captureDenial?: (accessToken: string) => () => void;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const MEDIA_SERVICE = "media.MediaService";
const ADMIN_SERVICE = "media.AdminMediaService";

export function createMediaClient(options: MediaClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? defaultGrpcWebBaseUrl()).replace(/\/$/, "");
  const fetchImpl = options.fetchImpl;

  async function call(path: string, payload: Uint8Array, accessToken: string, signal?: RequestInit["signal"]): Promise<Uint8Array> {
    const expire = options.captureExpiry?.(accessToken);
    const deny = options.captureDenial?.(accessToken);
    try {
      return await grpcWebFetch(fetchImpl ?? fetch, `${baseUrl}/${path}`, payload, accessToken, signal);
    } catch (error) {
      if (error instanceof GrpcWebError && error.statusCode === 401) expire?.();
      if (error instanceof GrpcWebError && error.statusCode === 403) deny?.();
      throw error;
    }
  }

  async function listMyMediaPage(accessToken: string, cursor?: string): Promise<CursorPageResponse<MediaAssetRecord>> {
    return decodeMediaPage(await call(`${MEDIA_SERVICE}/ListMyMedia`, encodeMessage([
      intField(1, 50),
      stringField(2, cursor ?? "")
    ]), accessToken));
  }

  return {
    async createUploadTicket(payload: {
      kind: MediaKind;
      contentType: string;
      fileSizeBytes: number;
      checksumSha256: string;
      originalFileName: string;
      purpose: MediaPurpose;
      jobId?: string | null;
    }, accessToken: string): Promise<UploadTicketRecord> {
      return decodeUploadTicket(await call(`${MEDIA_SERVICE}/CreateUploadTicket`, encodeMessage([
        enumField(1, kindToEnum(payload.kind)),
        stringField(2, payload.contentType),
        intField(3, payload.fileSizeBytes),
        stringField(4, payload.checksumSha256),
        stringField(5, payload.originalFileName),
        enumField(6, purposeToEnum(payload.purpose)),
        stringField(7, payload.jobId ?? "")
      ]), accessToken));
    },

    async completeMediaUpload(mediaId: string, payload: { etag?: string }, accessToken: string): Promise<MediaAssetRecord> {
      return decodeMediaAsset(await call(`${MEDIA_SERVICE}/CompleteUpload`, encodeMessage([
        stringField(1, mediaId),
        stringField(2, payload.etag ?? "")
      ]), accessToken));
    },

    async requestMediaReview(mediaId: string, accessToken: string): Promise<MediaAssetRecord> {
      return decodeMediaAsset(await call(`${MEDIA_SERVICE}/RequestMediaReview`, encodeMessage([
        stringField(1, mediaId)
      ]), accessToken));
    },

    listMyMediaPage,

    async listOwnJobMedia(jobId: string, accessToken: string): Promise<MediaAssetRecord[]> {
      const items: MediaAssetRecord[] = [];
      let cursor: string | undefined;
      do {
        const page = await listMyMediaPage(accessToken, cursor);
        items.push(...page.items.filter((asset) => asset.purpose === "job" && asset.jobId === jobId));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return items;
    },

    async listProfileMediaPage(profileUserId: string, accessToken: string, cursor?: string): Promise<CursorPageResponse<PublicMediaAssetRecord>> {
      return decodeDownloadableMediaPage(await call(`${MEDIA_SERVICE}/ListProfileMedia`, encodeMessage([
        stringField(1, profileUserId),
        intField(2, 50),
        stringField(3, cursor ?? "")
      ]), accessToken), "profile");
    },

    async listJobMediaPage(jobId: string, accessToken: string, cursor?: string): Promise<CursorPageResponse<PublicMediaAssetRecord>> {
      return decodeDownloadableMediaPage(await call(`${MEDIA_SERVICE}/ListJobMedia`, encodeMessage([
        stringField(1, jobId),
        intField(2, 50),
        stringField(3, cursor ?? "")
      ]), accessToken), "job");
    },

    async listVerificationDocumentsPage(accessToken: string, cursor?: string): Promise<CursorPageResponse<MediaAssetRecord>> {
      return decodeMediaPage(await call(`${MEDIA_SERVICE}/ListVerificationDocuments`, encodeMessage([
        intField(1, 50),
        stringField(2, cursor ?? "")
      ]), accessToken));
    },

    async listModerationQueue(accessToken: string, options?: {
      signal?: RequestInit["signal"];
      status?: string;
      stage?: string;
      limit?: number;
      query?: string;
      newestFirst?: boolean;
      cursor?: string;
      purpose?: "profile" | "job";
    }): Promise<ModerationQueuePage> {
      return decodeModerationQueuePage(await call(`${ADMIN_SERVICE}/ListModerationQueue`, encodeMessage([
        stringField(1, options?.stage ?? ""),
        stringField(2, options?.status ?? ""),
        intField(3, options?.limit ?? 50),
        stringField(4, options?.query ?? ""),
        intField(5, options?.newestFirst ? 1 : 0),
        stringField(6, options?.cursor ?? ""),
        stringField(7, options?.purpose ?? "")
      ]), accessToken, options?.signal));
    },

    async getModerationDetails(mediaId: string, accessToken: string, verificationRequestId?: string): Promise<ModerationDetails> {
      return decodeModerationDetails(await call(`${ADMIN_SERVICE}/GetModerationDetails`, encodeMessage([
        stringField(1, mediaId),
        stringField(2, verificationRequestId ?? "")
      ]), accessToken));
    },

    async processModerationQueue(accessToken: string, limit = 10): Promise<ModerationProcessResult> {
      return decodeProcessModeration(await call(`${ADMIN_SERVICE}/ProcessModerationJobs`, encodeMessage([
        intField(1, limit)
      ]), accessToken));
    },

    async reviewMedia(mediaId: string, payload: { decision: "approved" | "rejected"; reviewedSha256: string; playbackConfirmed?: boolean; reasonCode?: string; notes?: string }, accessToken: string): Promise<MediaAssetRecord> {
      return decodeMediaAsset(await call(`${ADMIN_SERVICE}/ReviewMedia`, encodeMessage([
        stringField(1, mediaId),
        stringField(2, payload.decision),
        stringField(3, payload.reasonCode ?? ""),
        stringField(4, payload.notes ?? ""),
        stringField(5, payload.reviewedSha256),
        intField(6, payload.playbackConfirmed === true ? 1 : 0)
      ]), accessToken));
    }
  };
}

async function grpcWebFetch(fetchImpl: typeof fetch, url: string, payload: Uint8Array, accessToken: string, signal?: RequestInit["signal"]): Promise<Uint8Array> {
  const requestBody = frame(payload);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/grpc-web+proto",
        "X-Grpc-Web": "1",
        "Authorization": `Bearer ${accessToken}`
      },
      body: requestBody.buffer.slice(requestBody.byteOffset, requestBody.byteOffset + requestBody.byteLength) as ArrayBuffer
    });
  } catch {
    // Transport failures may include a URL, credential or internal server detail.
    throw new GrpcWebError(14);
  }
  if (!response.ok) {
    const httpToGrpc: Record<number, number> = {
      400: 3, 401: 16, 403: 7, 404: 5, 408: 4, 409: 6, 413: 8, 429: 8, 502: 14, 503: 14, 504: 4
    };
    throw new GrpcWebError(httpToGrpc[response.status] ?? 13, response.status);
  }
  // A trailers-only rejection can arrive in headers. Never expose grpc-message.
  const headerStatus = response.headers.get("grpc-status");
  if (headerStatus !== null) assertGrpcStatus(headerStatus);
  let body: ArrayBuffer;
  try {
    body = await response.arrayBuffer();
  } catch {
    throw new GrpcWebError(14);
  }
  return unframe(new Uint8Array(body), headerStatus !== null);
}

function frame(message: Uint8Array): Uint8Array {
  const framed = new Uint8Array(message.length + 5);
  framed[0] = 0;
  writeUint32(framed, 1, message.length);
  framed.set(message, 5);
  return framed;
}

function invalidResponse(): never {
  throw new GrpcWebError(15);
}

function unframe(bytes: Uint8Array, hasHeaderStatus: boolean): Uint8Array {
  let offset = 0;
  let message: Uint8Array | undefined;
  let confirmed = hasHeaderStatus;
  while (offset < bytes.length) {
    if (bytes.length - offset < 5) invalidResponse();
    const flags = bytes[offset];
    const length = readUint32(bytes, offset + 1);
    offset += 5;
    if (length > bytes.length - offset) invalidResponse();
    const payload = bytes.subarray(offset, offset + length);
    offset += length;
    if (flags === 0x80) {
      if (offset !== bytes.length) invalidResponse();
      const lines = textDecoder.decode(payload).split(/\r?\n/);
      const statuses = lines.filter(line => /^grpc-status:/i.test(line));
      if (statuses.length !== 1) invalidResponse();
      assertGrpcStatus(statuses[0].slice("grpc-status:".length).trim());
      confirmed = true;
    } else {
      if (flags !== 0 || message !== undefined) invalidResponse();
      message = payload;
    }
  }
  // All calls are unary. A missing data frame or final status is a lost reply,
  // even for a list RPC. Never manufacture an empty page from an outage.
  if (!confirmed || message === undefined) invalidResponse();
  return message;
}

function assertGrpcStatus(value: string): void {
  if (value === "0") return;
  const status = /^(?:[1-9]|1[0-6])$/.test(value) ? Number(value) : 13;
  throw new GrpcWebError(status);
}

function mediaErrorMessage(status: number): string {
  switch (status) {
    case 400: return "Check the file and your details, then try again.";
    case 401: return "Sign in again to continue.";
    case 403: return "You don’t have permission to access this file.";
    case 404: return "This file is unavailable. Refresh the list.";
    case 409:
    case 412: return "This file has changed. Refresh its status before continuing.";
    case 413: return "Choose a smaller file.";
    case 429: return "Too many requests. Wait a moment and try again.";
    default: return "We couldn’t confirm the result. Refresh to check the file’s status.";
  }
}

function encodeMessage(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function stringField(field: number, value: string): Uint8Array {
  if (!value) {
    return new Uint8Array();
  }
  const data = textEncoder.encode(value);
  return encodeMessage([varint((field << 3) | 2), varint(data.length), data]);
}

function bytesField(field: number, value: Uint8Array): Uint8Array {
  return encodeMessage([varint((field << 3) | 2), varint(value.length), value]);
}

function intField(field: number, value: number): Uint8Array {
  if (!value) {
    return new Uint8Array();
  }
  return encodeMessage([varint(field << 3), varint(value)]);
}

function enumField(field: number, value: number): Uint8Array {
  return value === 0 ? new Uint8Array() : encodeMessage([varint(field << 3), varint(value)]);
}

function varint(value: number): Uint8Array {
  const bytes: number[] = [];
  let current = Math.max(0, Math.floor(value));
  while (current > 127) {
    bytes.push((current & 0x7f) | 0x80);
    current = Math.floor(current / 128);
  }
  bytes.push(current);
  return new Uint8Array(bytes);
}

function readFields(bytes: Uint8Array): Array<{ field: number; wire: number; value: Uint8Array | number }> {
  const fields: Array<{ field: number; wire: number; value: Uint8Array | number }> = [];
  let offset = 0;
  while (offset < bytes.length) {
    const key = readVarint(bytes, offset);
    offset = key.offset;
    if (key.value < 8 || key.value > 0xffffffff) invalidResponse();
    const field = key.value >>> 3;
    const wire = key.value & 7;
    if (wire === 0) {
      const read = readVarint(bytes, offset);
      fields.push({ field, wire, value: read.value });
      offset = read.offset;
    } else if (wire === 2) {
      const length = readVarint(bytes, offset);
      offset = length.offset;
      if (length.value > bytes.length - offset) invalidResponse();
      fields.push({ field, wire, value: bytes.subarray(offset, offset + length.value) });
      offset += length.value;
    } else {
      invalidResponse();
    }
  }
  return fields;
}

function readVarint(bytes: Uint8Array, offset: number): { value: number; offset: number } {
  let value = 0;
  let shift = 0;
  while (offset < bytes.length) {
    if (shift > 49) invalidResponse();
    const byte = bytes[offset++];
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      if (!Number.isSafeInteger(value)) invalidResponse();
      return { value, offset };
    }
    shift += 7;
  }
  invalidResponse();
}

function decodeUploadTicket(bytes: Uint8Array): UploadTicketRecord {
  const out: UploadTicketRecord = {
    uploadUrl: "",
    expiresAt: "",
    requiredHeaders: {},
    mediaId: "",
    bucketName: "",
    objectKey: ""
  };
  for (const item of readFields(bytes)) {
    if (item.wire !== 2) {
      continue;
    }
    const value = stringValue(item.value);
    if (item.field === 1) out.uploadUrl = value;
    if (item.field === 2) out.expiresAt = value;
    if (item.field === 3 && item.value instanceof Uint8Array) {
      const map = readFields(item.value);
      const key = stringValue(map.find((entry) => entry.field === 1)?.value);
      const mapValue = stringValue(map.find((entry) => entry.field === 2)?.value);
      if (key) out.requiredHeaders[key] = mapValue;
    }
    if (item.field === 4) out.mediaId = value;
    if (item.field === 5) out.bucketName = value;
    if (item.field === 6) out.objectKey = value;
  }
  if (!out.uploadUrl || !out.mediaId) invalidResponse();
  return out;
}

function decodeMediaPage(bytes: Uint8Array): CursorPageResponse<MediaAssetRecord> {
  const page: CursorPageResponse<MediaAssetRecord> = { items: [], limit: 0, nextCursor: null };
  for (const item of readFields(bytes)) {
    if (item.field === 1 && item.value instanceof Uint8Array) page.items.push(decodeMediaAsset(item.value));
    if (item.field === 2 && typeof item.value === "number") page.limit = item.value;
    if (item.field === 3) page.nextCursor = stringValue(item.value) || null;
  }
  if (!page.limit || page.items.length > page.limit) invalidResponse();
  return page;
}

function decodeDownloadableMediaPage(bytes: Uint8Array, purpose: "job" | "profile"): CursorPageResponse<PublicMediaAssetRecord> {
  const page: CursorPageResponse<PublicMediaAssetRecord> = { items: [], limit: 0, nextCursor: null };
  for (const item of readFields(bytes)) {
    if (item.field === 1 && item.value instanceof Uint8Array) {
      const media = decodeDownloadableMedia(item.value);
      if (media.purpose !== purpose) invalidResponse();
      page.items.push(media);
    }
    if (item.field === 2 && typeof item.value === "number") page.limit = item.value;
    if (item.field === 3) page.nextCursor = stringValue(item.value) || null;
  }
  if (!page.limit || page.items.length > page.limit) invalidResponse();
  return page;
}

function decodeMediaAsset(bytes: Uint8Array): MediaAssetRecord {
  const fields = readFields(bytes);
  const mediaType = mediaEnums(fields, 5, 6, 12);
  const media = emptyMediaAsset(mediaType);
  for (const item of fields) {
    if (item.field === 1) media.id = stringValue(item.value);
    if (item.field === 2) media.ownerUserId = stringValue(item.value);
    if (item.field === 3) media.profileUserId = stringValue(item.value) || null;
    if (item.field === 4) media.jobId = stringValue(item.value) || null;
    if (item.field === 7) media.bucketName = stringValue(item.value);
    if (item.field === 8) media.objectKey = stringValue(item.value);
    if (item.field === 9) media.contentType = stringValue(item.value);
    if (item.field === 10 && typeof item.value === "number") media.fileSizeBytes = item.value;
    if (item.field === 11) media.checksumSha256 = stringValue(item.value);
    if (item.field === 13) media.createdAt = stringValue(item.value);
    if (item.field === 14) media.updatedAt = stringValue(item.value);
    if (item.field === 15) media.rejectionReasonCode = stringValue(item.value) || null;
    if (item.field === 16) media.rejectionMessage = stringValue(item.value) || null;
    if (item.field === 17) media.appealEligible = item.value === 1;
  }
  if (!media.id) invalidResponse();
  return media;
}

function decodeDownloadableMedia(bytes: Uint8Array): PublicMediaAssetRecord {
  const fields = readFields(bytes);
  const mediaType = mediaEnums(fields, 5, 6, 9);
  const media: PublicMediaAssetRecord = {
    id: "",
    ownerUserId: "",
    profileUserId: null,
    jobId: null,
    ...mediaType,
    contentType: "",
    fileSizeBytes: 0,
    createdAt: "",
    updatedAt: "",
    downloadUrl: "",
    downloadUrlExpiresAt: ""
  };
  for (const item of fields) {
    if (item.field === 1) media.id = stringValue(item.value);
    if (item.field === 2) media.ownerUserId = stringValue(item.value);
    if (item.field === 3) media.profileUserId = stringValue(item.value) || null;
    if (item.field === 4) media.jobId = stringValue(item.value) || null;
    if (item.field === 7) media.contentType = stringValue(item.value);
    if (item.field === 8 && typeof item.value === "number") media.fileSizeBytes = item.value;
    if (item.field === 10) media.createdAt = stringValue(item.value);
    if (item.field === 11) media.updatedAt = stringValue(item.value);
    if (item.field === 12) media.downloadUrl = stringValue(item.value);
    if (item.field === 13) media.downloadUrlExpiresAt = stringValue(item.value);
  }
  if (!media.id || media.state !== "approved" || !media.downloadUrl) invalidResponse();
  return media;
}

function decodeModerationQueuePage(bytes: Uint8Array): ModerationQueuePage {
  const page: ModerationQueuePage = { items: [], limit: 0, nextCursor: null, total: 0 };
  for (const field of readFields(bytes)) {
    if (field.field === 1 && field.value instanceof Uint8Array) page.items.push(decodeModerationQueueItem(field.value));
    if (field.field === 2 && typeof field.value === "number") page.limit = field.value;
    if (field.field === 3) page.nextCursor = stringValue(field.value) || null;
    if (field.field === 4 && typeof field.value === "number") page.total = field.value;
  }
  if (!page.limit || page.items.length > page.limit) invalidResponse();
  return page;
}

function decodeModerationQueueItem(bytes: Uint8Array): ModerationQueueItem {
  const fields = readFields(bytes);
  const mediaType = mediaEnums(fields, 9, 10, 7);
  const item: ModerationQueueItem = {
    moderationJobId: "",
    ownerDisplayName: "",
    mediaId: "",
    stage: "human_review",
    status: "pending",
    reasonCode: null,
    moderationCreatedAt: "",
    mediaState: mediaType.state,
    ownerUserId: "",
    kind: mediaType.kind,
    purpose: mediaType.purpose,
    contentType: "",
    fileSizeBytes: 0
  };
  for (const field of fields) {
    if (field.field === 1) item.moderationJobId = stringValue(field.value);
    if (field.field === 2) item.mediaId = stringValue(field.value);
    if (field.field === 3) item.stage = stringValue(field.value) as ModerationQueueItem["stage"];
    if (field.field === 4) item.status = stringValue(field.value) as ModerationQueueItem["status"];
    if (field.field === 5) item.reasonCode = stringValue(field.value) || null;
    if (field.field === 6) item.moderationCreatedAt = stringValue(field.value);
    if (field.field === 8) item.ownerUserId = stringValue(field.value);
    if (field.field === 11) item.contentType = stringValue(field.value);
    if (field.field === 12 && typeof field.value === "number") item.fileSizeBytes = field.value;
    if (field.field === 13) item.ownerDisplayName = stringValue(field.value);
  }
  if (!item.mediaId) invalidResponse();
  return item;
}

function decodeModerationDetails(bytes: Uint8Array): ModerationDetails {
  let media: ModerationDetails["media"] | null = null;
  const moderationJobs: ModerationJobRecord[] = [];
  for (const field of readFields(bytes)) {
    if (field.field === 1 && field.value instanceof Uint8Array) media = decodeModerationMedia(field.value);
    if (field.field === 2 && field.value instanceof Uint8Array) moderationJobs.push(decodeModerationJob(field.value));
  }
  if (!media) invalidResponse();
  return { media, moderationJobs };
}

function decodeModerationMedia(bytes: Uint8Array): ModerationDetails["media"] {
  const fields = readFields(bytes);
  const mediaType = mediaEnums(fields, 5, 6, 12);
  const media = { ...emptyMediaAsset(mediaType), moderationReasonCodes: [] as string[], aiScores: null as Record<string, unknown> | null, previewUrl: "", previewUrlExpiresAt: "" };
  for (const field of fields) {
    if (field.field === 1) media.id = stringValue(field.value);
    if (field.field === 2) media.ownerUserId = stringValue(field.value);
    if (field.field === 3) media.profileUserId = stringValue(field.value) || null;
    if (field.field === 4) media.jobId = stringValue(field.value) || null;
    if (field.field === 7) media.bucketName = stringValue(field.value);
    if (field.field === 8) media.objectKey = stringValue(field.value);
    if (field.field === 9) media.contentType = stringValue(field.value);
    if (field.field === 10 && typeof field.value === "number") media.fileSizeBytes = field.value;
    if (field.field === 11) media.checksumSha256 = stringValue(field.value);
    if (field.field === 13) media.moderationReasonCodes.push(stringValue(field.value));
    if (field.field === 14) media.aiScores = parseJson(stringValue(field.value));
    if (field.field === 15) media.createdAt = stringValue(field.value);
    if (field.field === 16) media.updatedAt = stringValue(field.value);
    if (field.field === 17) media.previewUrl = stringValue(field.value);
    if (field.field === 18) media.previewUrlExpiresAt = stringValue(field.value);
  }
  if (!media.id) invalidResponse();
  return media;
}

function decodeModerationJob(bytes: Uint8Array): ModerationJobRecord {
  const job: ModerationJobRecord = {
    id: "",
    mediaAssetId: "",
    stage: "human_review",
    status: "pending",
    assignedModeratorUserId: null,
    reasonCode: null,
    details: {},
    createdAt: "",
    completedAt: null
  };
  for (const field of readFields(bytes)) {
    if (field.field === 1) job.id = stringValue(field.value);
    if (field.field === 2) job.mediaAssetId = stringValue(field.value);
    if (field.field === 3) job.stage = stringValue(field.value) as ModerationJobRecord["stage"];
    if (field.field === 4) job.status = stringValue(field.value) as ModerationJobRecord["status"];
    if (field.field === 5) job.assignedModeratorUserId = stringValue(field.value) || null;
    if (field.field === 6) job.reasonCode = stringValue(field.value) || null;
    if (field.field === 7) job.details = parseJson(stringValue(field.value)) ?? {};
    if (field.field === 8) job.createdAt = stringValue(field.value);
    if (field.field === 9) job.completedAt = stringValue(field.value) || null;
  }
  return job;
}

function decodeProcessModeration(bytes: Uint8Array): ModerationProcessResult {
  const result: ModerationProcessResult = { selected: 0, processed: 0, technicalApproved: 0, technicalRejected: 0, aiCompleted: 0, errors: 0 };
  for (const field of readFields(bytes)) {
    if (typeof field.value !== "number") continue;
    if (field.field === 1) result.selected = field.value;
    if (field.field === 2) result.processed = field.value;
    if (field.field === 3) result.technicalApproved = field.value;
    if (field.field === 4) result.technicalRejected = field.value;
    if (field.field === 5) result.aiCompleted = field.value;
    if (field.field === 6) result.errors = field.value;
  }
  return result;
}

function mediaEnums(fields: ReturnType<typeof readFields>, kind: number, purpose: number, state: number) {
  function required(field: number): number {
    const matches = fields.filter(entry => entry.field === field);
    if (matches.length !== 1 || typeof matches[0].value !== "number") invalidResponse();
    return matches[0].value;
  }
  return { kind: enumToKind(required(kind)), purpose: enumToPurpose(required(purpose)), state: enumToState(required(state)) };
}

function emptyMediaAsset(mediaType: ReturnType<typeof mediaEnums>): MediaAssetRecord {
  return {
    id: "",
    ownerUserId: "",
    profileUserId: null,
    jobId: null,
    ...mediaType,
    bucketName: "",
    objectKey: "",
    contentType: "",
    fileSizeBytes: 0,
    checksumSha256: "",
    createdAt: "",
    updatedAt: ""
  };
}

function stringValue(value: Uint8Array | number | undefined): string {
  return value instanceof Uint8Array ? textDecoder.decode(value) : "";
}

function kindToEnum(kind: MediaKind): number {
  if (kind === "video") return 2;
  if (kind === "image") return 1;
  throw new GrpcWebError(3);
}

function enumToKind(value: number): MediaKind {
  if (value === 1) return "image";
  if (value === 2) return "video";
  invalidResponse();
}

function purposeToEnum(purpose: MediaPurpose): number {
  if (purpose === "job") return 2;
  if (purpose === "verification_document") return 3;
  if (purpose === "profile") return 1;
  throw new GrpcWebError(3);
}

function enumToPurpose(value: number): MediaPurpose {
  if (value === 2) return "job";
  if (value === 3) return "verification_document";
  if (value === 1) return "profile";
  invalidResponse();
}

function enumToState(value: number): MediaState {
  const values: Record<number, MediaState> = {
    1: "uploaded",
    2: "scanning",
    3: "ai_reviewed",
    4: "human_review_pending",
    5: "approved",
    6: "rejected",
    7: "appeal_pending",
    8: "appeal_resolved"
  };
  return values[value] ?? invalidResponse();
}

function parseJson(value: string): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function grpcStatusToHttp(status: number): number {
  if (status === 0) return 200;
  if (status === 3) return 400;
  if (status === 4) return 504;
  if (status === 5) return 404;
  if (status === 6) return 409;
  if (status === 7) return 403;
  if (status === 8) return 429;
  if (status === 9) return 412;
  if (status === 10) return 409;
  if (status === 14) return 503;
  if (status === 15) return 502;
  if (status === 16) return 401;
  return 500;
}

function defaultGrpcWebBaseUrl(): string {
  const env = globalThis as unknown as { process?: { env?: Record<string, string | undefined> } };
  return env.process?.env?.NEXT_PUBLIC_MEDIA_GRPC_WEB_URL ?? "http://localhost:9091";
}
