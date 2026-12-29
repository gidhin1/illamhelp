import {
  applicantStatusLabel, applicationOutcome, formatJobDate, jobApplicantCount, jobError,
  jobRecommendation, jobStatusLabel, jobVisibilityLabel, safeJobText
} from "@illamhelp/shared-types/job-copy";
import { jobCommon } from "@illamhelp/shared-types/messages/jobCommon";
import { jobDetails } from "@illamhelp/shared-types/messages/jobDetails";
import { jobLists } from "@illamhelp/shared-types/messages/jobLists";
import { jobNative } from "@illamhelp/shared-types/messages/jobNative";
import { navigation } from "@illamhelp/shared-types/messages/navigation";
import { RequireJobMessages } from "../RequireJobMessages";
import { JobAddressPanel } from "../JobAddressPanel";
import { useMediaUploader } from "../media-upload";
import { applicantPreview } from "../member-details";
import type { JSX } from "react";
import { useListPosition } from "../navigation/useListPosition";
import { appendApplicants, type ApplicantPage, readListPages, needsPageRestart, applicationMessageHint, bookingActions, bookingConfirmation, bookingConflict, bookingControls, jobPostConfirmation, revokeRemainingMs, validateApplicationMessage, type BookingAction, type JobListSection, type JobListEntry, type JobFilters } from "@illamhelp/shared-types";

import {
  acceptJobApplication, applyToJob, ApiRequestError, getJob,
  AuthenticatedUser, cancelBooking, closeBooking, completeBooking,
  requestMediaReview,
  createJob, getProfileByUserId, JobApplicationRecord, JobRecord, listJobApplications, listJobMediaPage, listJobInventory,
  markPaymentDone,
  listOwnJobMedia, markPaymentReceived, MediaAssetRecord, MediaKind, ProfileRecord, PublicMediaAssetRecord, rejectJobApplication,
  revokeJobAssignment, setApplicantShortlisted,
  startBooking, withdrawJobApplication
} from "../api";

import {
  validateJobPayload, shouldForceSignOut, CreateJobPayload
} from "../utils";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, Keyboard, Modal, Platform, Pressable, ScrollView, Text, View, type ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { useAppStyles } from "../theme-context";
import { AppButton, Banner, CardSurface, InputField, SectionCard } from "../components";
import { MediaPreviewList } from "../MediaPreviewList";
import { SafetyActions } from "../SafetyActions";
import {
  approvedMedia,
  MediaUploadPanel,
  pendingReviewMedia,
  PickedMediaFile
} from "../MediaUploadPanel";

const sortOptions = ["newest", "recommended"] as const;

function isPendingJobApplicationStatus(status: JobApplicationRecord["status"]): boolean {
  return status === "applied" || status === "shortlisted";
}

type JobMember = Pick<ProfileRecord, "userId" | "displayName" | "city" | "area" | "serviceCategories">;

function inferMediaKind(contentType: string): MediaKind | null {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return null;
}

interface JobsScreenProps {
  accessToken: string;
  user: AuthenticatedUser;
  onSessionInvalid: () => void;
  focusedJobId?: string;
  active?: boolean;
  onOpenJob: (id: string) => void;
  onBack: () => void;
  section?: JobListSection;
}

export function JobsScreen(props: JobsScreenProps): JSX.Element {
  return <RequireJobMessages><JobsContent {...props} /></RequireJobMessages>;
}

function JobsContent({
  accessToken,
  user,
  onSessionInvalid,
  focusedJobId, onOpenJob, onBack, active = true,
  section = "discover"
}: JobsScreenProps): JSX.Element {
  const styles = useAppStyles();
  const currentUserId = user.publicUserId;
  const [entries, setEntries] = useState<JobListEntry[]>([]);
  const [recommendedAvailable, setRecommendedAvailable] = useState(false);
  const [partial, setPartial] = useState(false);
  const [filterDraft, setFilterDraft] = useState({ q: "", area: "", category: "" });
  const [filters, setFilters] = useState<JobFilters>({});
  const [locationLabel, setLocationLabel] = useState("");
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [jobMediaByJobId, setJobMediaByJobId] = useState<Record<string, PublicMediaAssetRecord[]>>({});
  const [profilesByUserId, setProfilesByUserId] = useState<Record<string, JobMember>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [myApplicationsByJob, setMyApplicationsByJob] = useState<
    Record<string, JobApplicationRecord>
  >({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [locationText, setLocationText] = useState("");
  const [visibility, setVisibility] = useState<"public" | "connections_only">("public");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [postedJob, setPostedJob] = useState<JobRecord | null>(null);
  const confirmation = postedJob && jobPostConfirmation(postedJob.status);
  const position = useListPosition(active);
  const scrollRef = position.props.ref;
  const pages = useRef(1);
  const resumeDepth = useRef(1);
  const pending = useRef<AbortController | null>(null);

  const [jobActionLoadingId, setJobActionLoadingId] = useState<string | null>(null);
  const [jobActionError, setJobActionError] = useState<string | null>(null);
  const [jobActionSuccess, setJobActionSuccess] = useState<string | null>(null);
  const [applyMessage, setApplyMessage] = useState("");
  const [applicationError, setApplicationError] = useState<string | null>(null);
  const [applyingJobId, setApplyingJobId] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [bookingDecision, setBookingDecision] = useState<{
    jobId: string; applicationId: string | null; action: "cancel" | "revoke"
  } | null>(null);
  const [revokeEndsAt, setRevokeEndsAt] = useState(0);
  const [bookingReason, setBookingReason] = useState("");
  const [bookingNotice, setBookingNotice] = useState<{ jobId: string; tone: "success" | "error"; message: string } | null>(null);
  const [ownMedia, setOwnMedia] = useState<MediaAssetRecord[]>([]);
  const [jobMediaLoading, setJobMediaLoading] = useState(false);
  const [jobMediaLoadError, setJobMediaLoadError] = useState<string | null>(null);
  const [jobMediaError, setJobMediaError] = useState<string | null>(null);
  const [jobMediaSuccess, setJobMediaSuccess] = useState<string | null>(null);
  const [jobMediaUploading, setJobMediaUploading] = useState(false);
  const uploadMedia = useMediaUploader();
  const uploadInFlight = useRef(false);
  const [pickedJobMediaFiles, setPickedJobMediaFiles] = useState<PickedMediaFile[]>([]);

  const applicantList = useRef<FlatList<JobApplicationRecord>>(null);
  const applicantRequest = useRef<AbortController | null>(null);
  const [applicantPage, setApplicantPage] = useState<ApplicantPage<JobApplicationRecord> | null>(null);
  const [applicantError, setApplicantError] = useState<string | null>(null);
  const [shortlistedOnly, setShortlistedOnly] = useState(false);
  const [shortlistErrorId, setShortlistErrorId] = useState<string | null>(null);
  const [profileErrorId, setProfileErrorId] = useState<string | null>(null);
  const applicantRead = useRef(0);
  const [selectedApplicantProfile, setSelectedApplicantProfile] = useState<ReturnType<typeof applicantPreview> | null>(null);
  const [applicationsUnavailable, setApplicationsUnavailable] = useState(false);
  const [selectedOwnJobLoading, setSelectedOwnJobLoading] = useState(false);

  const latestDraftRef = useRef<CreateJobPayload>({
    category: "",
    title: "",
    description: "",
    locationText: "",
    visibility: "public"
  });

  const focusedJob = focusedJobId ? jobs.find((job) => job.id === focusedJobId) : undefined;
  const selectedOwnJob = focusedJob?.seekerUserId === currentUserId ? focusedJob : undefined;
  const selectedOwnJobId = selectedOwnJob?.id;

  const personName = useCallback(
    (userId: string | null | undefined): string => {
      if (!userId) return jobNative.unassigned;
      return safeJobText(profilesByUserId[userId]?.displayName, jobNative.member({ id: safeJobText(userId) }));
    },
    [profilesByUserId]
  );
  const personMeta = useCallback(
    (userId: string | null | undefined): string => {
      if (!userId) return jobNative.noProvider;
      const profile = profilesByUserId[userId];
      if (!profile) return jobNative.memberId({ id: safeJobText(userId) });
      return [
        [profile.city, profile.area].filter(Boolean).join(", "),
        profile.serviceCategories.slice(0, 2).join(", "),
        jobNative.memberId({ id: safeJobText(profile.userId) })
      ].filter(Boolean).join(" · ");
    },
    [profilesByUserId]
  );
  const showPostedSection = section === "posted";
  const showAssignedSection = section === "assigned";
  const showDiscoverSection = section === "discover";
  const headerCopy = useMemo(() => {
    if (section === "applications") return { eyebrow: navigation.jobs, title: navigation.myApplications, subtitle: jobNative.applicationsIntro };
    if (showPostedSection) {
      return {
        eyebrow: navigation.jobs,
        title: navigation.postedByMe,
        subtitle: jobLists.postedIntro
      };
    }
    if (showAssignedSection) {
      return {
        eyebrow: navigation.jobs,
        title: navigation.assignedToMe,
        subtitle: jobNative.assignedIntro
      };
    }
    return {
      eyebrow: navigation.jobs,
      title: jobNative.discoverTitle,
      subtitle: jobLists.discoverIntro
    };
  }, [section, showAssignedSection, showPostedSection]);

  const loadGeneration = useRef(0);
  const loadMore = useCallback(async (): Promise<void> => {
    if (!nextCursor || loading || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError(null);
    try {
      const page = await listJobInventory(section, accessToken, filters, nextCursor, controller.signal);
      if (generation !== loadGeneration.current) return;
      pages.current++;
      setEntries((previous) => [...previous, ...page.items]);
      setRecommendedAvailable(Boolean(page.recommendedAvailable));
      setPartial(Boolean(page.partial));
      setNextCursor(page.nextCursor);
    } catch (requestError) {
      if (generation !== loadGeneration.current) return;
      if (needsPageRestart(requestError)) {
        setEntries([]);
        setNextCursor(null);
        setPartial(false);
      }
      const message = jobError(requestError, jobLists.moreError);
      setError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (generation === loadGeneration.current) { pending.current = null; setLoading(false); }
    }
  }, [accessToken, section, filters, loading, nextCursor, onSessionInvalid]);

  const clearApplicants = useCallback(() => {
    applicantRead.current++;
    setApplicantPage(null);
    setShortlistErrorId(null);
    setSelectedApplicantProfile(null);
    setProfileErrorId(null);
    setAssigningId(null);
    setAssignmentError(null);
    setDecisionReason("");
  }, []);

  const loadSelectedOwnJobApplications = useCallback(
    async (jobId: string, current?: ApplicantPage<JobApplicationRecord>, onlyShortlisted = false): Promise<void> => {
      if (current && (!current.nextCursor || applicantRequest.current)) return;
      applicantRequest.current?.abort();
      const controller = new AbortController();
      applicantRequest.current = controller;
      if (!current) {
        setShortlistedOnly(onlyShortlisted);
        clearApplicants();
      }
      setSelectedOwnJobLoading(true);
      setApplicantError(null);
      try {
        const page = await listJobApplications(jobId, accessToken, current?.nextCursor ?? undefined, controller.signal, onlyShortlisted);
        if (controller.signal.aborted) return;
        setApplicantPage({ ...page, items: appendApplicants(current?.items ?? [], page) });
      } catch (requestError) {
        if (controller.signal.aborted) return;
        const status = requestError instanceof ApiRequestError ? requestError.status : undefined;
        if (needsPageRestart(requestError) || status === 401 || status === 403 || status === 404) {
          clearApplicants();
          applicantList.current?.scrollToOffset({ offset: 0, animated: false });
          setApplicantError(needsPageRestart(requestError)
            ? jobNative.applicantsExpired
            : jobNative.applicantsRestricted);
        } else {
          setApplicantError(current ? jobDetails.loadMoreError : jobNative.applicantsError);
        }
        if (status === 401) onSessionInvalid();
      } finally {
        if (applicantRequest.current === controller) {
          applicantRequest.current = null;
          setSelectedOwnJobLoading(false);
        }
      }
    },
    [accessToken, clearApplicants, onSessionInvalid]
  );

  useEffect(() => {
    // The applicant roster carries public IDs. Only an explicit preview can request a candidate profile.
    const ids = Array.from(new Set(
      jobs.flatMap((job) => [job.seekerUserId, job.assignedProviderUserId])
        .filter((id): id is string => !!id && id !== currentUserId && !profilesByUserId[id])
    ));
    if (ids.length === 0) return;

    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        ids.map(async (userId) => {
          try {
            // Only an open applicant preview needs a contact value.
            const { displayName, city, area, serviceCategories } = await getProfileByUserId(userId, accessToken);
            return [userId, { userId, displayName, city, area, serviceCategories }] as const;
          } catch {
            return null;
          }
        })
      );
      if (!cancelled && entries.some((entry) => entry !== null)) {
        setProfilesByUserId((previous) => ({
          ...previous,
          ...Object.fromEntries(entries.filter(entry => entry !== null))
        }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, currentUserId, jobs, profilesByUserId]);

  const refreshOwnJobMedia = useCallback(async (jobId: string): Promise<void> => {
    setJobMediaLoading(true);
    setJobMediaLoadError(null);
    try {
      const [approved, owned] = await Promise.allSettled([
        listJobMediaPage(jobId, accessToken),
        listOwnJobMedia(jobId, accessToken)
      ]);
      if (approved.status === "fulfilled") {
        setJobMediaByJobId((previous) => ({ ...previous, [jobId]: approved.value.items }));
      }
      if (owned.status === "fulfilled") {
        setOwnMedia((previous) => [...previous.filter((asset) => asset.jobId !== jobId), ...owned.value]);
      }
      if (approved.status === "rejected" || owned.status === "rejected") {
        setJobMediaLoadError(jobDetails.mediaLoadError);
      }
    } finally {
      setJobMediaLoading(false);
    }
  }, [accessToken]);

  const load = useCallback(async (onlyShortlisted = false): Promise<void> => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError(null);
    setJobMediaLoadError(null);
    try {
      if (focusedJobId) {
        applicantRequest.current?.abort();
        clearApplicants();
        setApplicantError(null);
        setBookingDecision(null);
        setBookingReason("");
        setRevokeEndsAt(0);
        const requestedAt = performance.now();
        const job = await getJob(focusedJobId, accessToken);
        if (generation !== loadGeneration.current) return;
        if (job.seekerUserId !== currentUserId) {
          setJobs([job]);
          try {
            const page = job.status === "posted"
              ? await listJobApplications(job.id, accessToken, undefined, controller.signal)
              : null;
            if (generation !== loadGeneration.current) return;
            const mine = page?.items.find(row => row.jobId === job.id && row.providerUserId === currentUserId);
            setMyApplicationsByJob(mine ? { [job.id]: mine } : {});
            setApplicationsUnavailable(false);
          } catch (requestError) {
            if (generation !== loadGeneration.current) return;
            setApplicationsUnavailable(true);
            setMyApplicationsByJob({});
            const message = jobError(requestError, jobNative.applicationError);
            setError(message);
            if (shouldForceSignOut(requestError)) { onSessionInvalid(); return; }
          }
          try {
            const media = await listJobMediaPage(job.id, accessToken);
            if (generation === loadGeneration.current) setJobMediaByJobId({ [job.id]: media.items });
          } catch (mediaError) {
            if (generation === loadGeneration.current) setJobMediaLoadError(jobError(mediaError, jobNative.mediaError));
          }
        } else {
          // Budget for the entire network trip, using the server's time and a monotonic clock.
          if (job.status === "accepted" && job.acceptedApplicationId) {
            const remaining = revokeRemainingMs(job);
            setRevokeEndsAt(remaining > 0 ? requestedAt + remaining : 0);
          }
          setJobs([job]);
          await Promise.all([
            loadSelectedOwnJobApplications(job.id, undefined, job.status === "posted" && onlyShortlisted),
            refreshOwnJobMedia(job.id)
          ]);
        }
        return;
      }
      const page = await readListPages(cursor => listJobInventory(section, accessToken, filters, cursor, controller.signal), resumeDepth.current, (row: JobListEntry) => row.id, controller.signal);
      if (generation !== loadGeneration.current) return;
      pages.current = page.pages;
      resumeDepth.current = 1;
      setEntries(page.items);
      setRecommendedAvailable(Boolean(page.recommendedAvailable));
      setPartial(Boolean(page.partial));
      setNextCursor(page.nextCursor);
    } catch (requestError) {
      if (generation !== loadGeneration.current) return;
      if (focusedJobId) setJobs([]);
      const message = focusedJobId && requestError instanceof ApiRequestError && requestError.status === 404
        ? jobNative.unavailable
        : jobError(requestError, jobNative.loadError);
      setError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (generation === loadGeneration.current) { pending.current = null; setLoading(false); }
    }
  }, [accessToken, currentUserId, focusedJobId, section, filters, clearApplicants, loadSelectedOwnJobApplications, refreshOwnJobMedia, onSessionInvalid]);

  const latestLoad = useRef(load);
  useLayoutEffect(() => { latestLoad.current = load; }, [load]);
  const detailLoad = focusedJobId ? load : null;
  useEffect(() => {
    setEntries([]);
    setNextCursor(null);
    if (active) void latestLoad.current();
    return () => {
      loadGeneration.current++;
      pending.current?.abort();
      pending.current = null;
      applicantRequest.current?.abort();
      applicantRequest.current = null;
    };
  }, [section, filters, currentUserId, detailLoad, active]);

  useEffect(() => {
    if (!revokeEndsAt) return;
    const timer = setTimeout(() => {
      setRevokeEndsAt(0);
      setBookingDecision(current => current?.action === "revoke" ? null : current);
    }, Math.max(0, Math.ceil(revokeEndsAt - performance.now())));
    return () => clearTimeout(timer);
  }, [revokeEndsAt]);

  useLayoutEffect(() => {
    if (!active || (!focusedJobId && section === "discover")) return;
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") {
        applicantRead.current++;
        setSelectedApplicantProfile(null);
        setRevokeEndsAt(0);
        setBookingDecision(null);
      } else if (!jobActionLoadingId && !pending.current) {
        setJobActionError(null);
        if (!focusedJobId) resumeDepth.current = pages.current;
        void latestLoad.current(shortlistedOnly);
      }
    });
    return () => subscription.remove();
  }, [active, focusedJobId, section, jobActionLoadingId, shortlistedOnly]);

  const onCreate = async (): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    setPostedJob(null);

    const payload: CreateJobPayload = {
      category: latestDraftRef.current.category.trim(),
      title: latestDraftRef.current.title.trim(),
      description: latestDraftRef.current.description.trim(),
      locationText: latestDraftRef.current.locationText.trim(),
      locationLabel: locationLabel.trim(),
      visibility: latestDraftRef.current.visibility
    };

    const validationError = validateJobPayload(payload);
    if (validationError) {
      setSubmitError(validationError);
      setSubmitting(false);
      return;
    }

    try {
      const created = await createJob(payload, accessToken);
      void load();
      setPostedJob(created);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      latestDraftRef.current = {
        category: "",
        title: "",
        description: "",
        locationText: "",
        visibility: "public"
      };
      setCategory("");
      setTitle("");
      setDescription("");
      setLocationText("");
      setLocationLabel("");
      setVisibility("public");
      setSelectedApplicantProfile(null);
    } catch (requestError) {
      const message = jobError(requestError, jobCommon.postUnconfirmed);
      setSubmitError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const runJobAction = async (
    actionKey: string,
    action: () => Promise<void>,
    showError: (message: string) => void = setJobActionError
  ): Promise<void> => {
    if (jobActionLoadingId) return;
    setJobActionLoadingId(actionKey);
    setJobActionError(null);
    setJobActionSuccess(null);
    try {
      await action();
    } catch (requestError) {
      const message = jobError(requestError, jobDetails.updateError);
      showError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      setJobActionLoadingId(null);
    }
  };

  const onApply = async (jobId: string): Promise<void> => {
    if (jobActionLoadingId) return;
    const validationError = validateApplicationMessage(applyMessage);
    setApplicationError(validationError);
    if (validationError) return;

    await runJobAction(`apply-${jobId}`, async () => {
      let created: JobApplicationRecord;
      try {
        created = await applyToJob(jobId, { message: applyMessage.trim() || undefined }, accessToken);
      } catch (requestError) {
        const message = jobError(requestError, jobCommon.applyError);
        setApplicationError(message);
        if (shouldForceSignOut(requestError)) onSessionInvalid();
        return;
      }
      setMyApplicationsByJob((previous) => ({ ...previous, [jobId]: created }));
      setApplyMessage("");
      setApplyingJobId(null);
      setJobActionSuccess(jobCommon.submitted);
    });
  };

  const onWithdraw = async (applicationId: string): Promise<void> => {
    await runJobAction(`withdraw-${applicationId}`, async () => {
      const generation = loadGeneration.current;
      let updated: JobApplicationRecord;
      try {
        updated = await withdrawJobApplication(applicationId, accessToken);
      } catch (failure) {
        if (generation !== loadGeneration.current) return;
        if (!(failure instanceof ApiRequestError) || ![403, 404, 409].includes(failure.status)) throw failure;
        setJobActionError(jobCommon.applicationChanged);
        await load();
        return;
      }
      if (generation !== loadGeneration.current) return;
      if (focusedJobId) setMyApplicationsByJob(previous => ({ ...previous, [updated.jobId]: updated }));
      else await load();
      setJobActionSuccess(jobCommon.withdrawn);
    });
  };

  const runApplicantAction = async (
    actionKey: string,
    command: () => Promise<JobApplicationRecord>,
    onSuccess: (updated: JobApplicationRecord) => Promise<void>,
    showError?: (message: string) => void
  ): Promise<void> => {
    const generation = loadGeneration.current;
    setShortlistErrorId(null);
    await runJobAction(actionKey, async () => {
      let updated: JobApplicationRecord;
      try {
        updated = await command();
      } catch (error) {
        if (generation !== loadGeneration.current) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onSessionInvalid();
          return;
        }
        if (!(error instanceof ApiRequestError) || ![403, 404, 409].includes(error.status)) throw error;
        // Discard stale decisions and cursors before checking the job and its current ownership.
        applicantList.current?.scrollToOffset({ offset: 0, animated: false });
        setJobActionError(actionKey.startsWith("accept-")
          ? bookingConflict("assign", true, error.status, error.code, jobDetails.applicationChanged)
          : jobDetails.applicationChanged);
        await load(shortlistedOnly);
        return;
      }
      if (generation === loadGeneration.current) await onSuccess(updated);
    }, showError);
  };

  const onAcceptApplicant = async (application: JobApplicationRecord): Promise<void> => {
    if (selectedOwnJob?.status !== "posted" || application.jobId !== selectedOwnJob.id ||
        assigningId !== application.id || !isPendingJobApplicationStatus(application.status)) return;
    setAssignmentError(null);
    await runApplicantAction(`accept-${application.id}`, () => acceptJobApplication(application.id, accessToken), async accepted => {
      setJobs((previous) => previous.map((job) => job.id === accepted.jobId
        ? { ...job, status: "accepted", assignedProviderUserId: accepted.providerUserId }
        : job));
      applicantList.current?.scrollToOffset({ offset: 0, animated: false });
      await load();
      setJobActionSuccess(jobDetails.assigned);
    }, setAssignmentError);
  };

  const updateApplicant = async (updated: JobApplicationRecord): Promise<void> => {
    if (shortlistedOnly && updated.status !== "shortlisted") {
      // Removing a member invalidates the filtered count and continuation.
      applicantList.current?.scrollToOffset({ offset: 0, animated: false });
      await loadSelectedOwnJobApplications(updated.jobId, undefined, true);
      return;
    }
    setApplicantPage(previous => previous && {
      ...previous, items: previous.items.map(item => item.id === updated.id ? updated : item)
    });
  };

  const onShortlistApplicant = async (application: JobApplicationRecord): Promise<void> => {
    if (selectedOwnJob?.status !== "posted" || application.jobId !== selectedOwnJob.id ||
        !isPendingJobApplicationStatus(application.status)) return;
    await runApplicantAction(
      `shortlist-${application.id}`,
      () => setApplicantShortlisted(application.id, application.status === "applied", accessToken),
      updateApplicant,
      () => setShortlistErrorId(application.id)
    );
  };

  const onRejectApplicant = async (applicationId: string): Promise<void> => {
    await runApplicantAction(
      `reject-${applicationId}`,
      () => rejectJobApplication(applicationId, { reason: decisionReason.trim() || undefined }, accessToken),
      async rejected => {
        await updateApplicant(rejected);
        setDecisionReason("");
        setJobActionSuccess(jobDetails.rejectionSuccess);
      }
    );
  };

  const onViewApplicantProfile = async (providerUserId: string): Promise<void> => {
    const generation = loadGeneration.current;
    const read = ++applicantRead.current;
    const isCurrent = () => read === applicantRead.current && generation === loadGeneration.current;
    setProfileErrorId(null);
    await runJobAction(`applicant-profile-${providerUserId}`, async () => {
      try {
        const profile = await getProfileByUserId(providerUserId, accessToken);
        if (isCurrent() && profile.userId === providerUserId) setSelectedApplicantProfile(applicantPreview(profile));
      } catch (error) {
        if (isCurrent()) throw error;
      }
    }, () => {
      if (isCurrent()) setProfileErrorId(providerUserId);
    });
  };

  const onUpdateJobStatus = async (job: JobRecord, action: BookingAction): Promise<void> => {
    if (loading || pending.current || jobActionLoadingId) return;
    const applicationId = bookingDecision?.applicationId ?? null;
    const conflict = action === "revoke"
      ? jobNative.revokeChanged
      : jobNative.bookingChanged;
    if ((action === "cancel" || action === "revoke") && (
      bookingDecision?.action !== action || bookingDecision.jobId !== job.id ||
      applicationId !== (job.acceptedApplicationId ?? null) ||
      (!applicationId && job.status !== "posted") ||
      (action === "revoke" && (!applicationId || revokeEndsAt <= performance.now()))
    )) {
      setBookingDecision(null);
      setJobActionError(conflict);
      await load();
      return;
    }
    const reason = { reason: bookingReason.trim() || undefined };
    const operations = {
      start: () => startBooking(job.id, accessToken),
      complete: () => completeBooking(job.id, accessToken),
      "payment-done": () => markPaymentDone(job.id, accessToken),
      "payment-received": () => markPaymentReceived(job.id, accessToken),
      close: () => closeBooking(job.id, accessToken),
      revoke: () => revokeJobAssignment(job.id, { applicationId: applicationId!, ...reason }, accessToken),
      cancel: () => cancelBooking(job.id, { applicationId, ...reason }, accessToken)
    };
    setBookingNotice(null);
    await runJobAction(`${action}-${job.id}`, async () => {
      const generation = loadGeneration.current;
      let updated: JobRecord;
      try {
        updated = await operations[action]();
      } catch (failure) {
        if (generation !== loadGeneration.current) return;
        if (!(failure instanceof ApiRequestError) || ![403, 404, 409].includes(failure.status)) throw failure;
        setJobActionError(bookingConflict(action, job.seekerUserId === currentUserId, failure.status, failure.code, conflict));
        await load();
        return;
      }
      if (generation !== loadGeneration.current) return;
      setRevokeEndsAt(0);
      setJobs((previous) => previous.map((item) => item.id === updated.id ? updated : item));
      setBookingDecision(null);
      setBookingReason("");
      setBookingNotice({ jobId: job.id, tone: "success", message: bookingActions[action].success });
      if (job.id === selectedOwnJobId && (action === "revoke" || action === "cancel")) {
        await loadSelectedOwnJobApplications(job.id);
      } else if (action === "cancel" && job.assignedProviderUserId === currentUserId) {
        setMyApplicationsByJob((previous) => {
          const application = previous[job.id];
          return application?.status === "accepted"
            ? { ...previous, [job.id]: { ...application, status: "withdrawn" } }
            : previous;
        });
      }
    }, (message) => setBookingNotice({ jobId: job.id, tone: "error", message }));
  };

  const renderBooking = (job: JobRecord, role: "owner" | "provider"): JSX.Element => {
    const booking = bookingControls(job.status, role, revokeEndsAt - performance.now(), job.bookingPaused);
    const busy = loading || !!jobActionLoadingId;
    const decision = bookingDecision?.jobId === job.id &&
      ((bookingDecision.action === "cancel" && booking.canCancel) ||
        (bookingDecision.action === "revoke" && booking.canRevoke)) ? bookingDecision.action : null;
    const notice = bookingNotice?.jobId === job.id ? bookingNotice : null;
    const review = (action: "cancel" | "revoke" | null): void => {
      setBookingDecision(action ? { jobId: job.id, applicationId: job.acceptedApplicationId ?? null, action } : null);
      setBookingReason("");
      setBookingNotice(null);
    };
    const primary = booking.primary;

    return (
      <CardSurface variant="action" testID={`jobs-booking-${job.id}`}>
        <Text style={styles.cardTitle} accessibilityRole="header">{jobDetails.booking}</Text>
        <Text style={styles.dataTitle}>{booking.label}</Text>
        {jobActionError !== booking.next ? <Text style={styles.cardBodyMuted}>{booking.next}</Text> : null}
        {role === "owner" && job.status === "accepted" && !loading ? (
          <Text style={styles.dataMeta} accessibilityLiveRegion="polite" testID="jobs-revoke-deadline">
            {booking.canRevoke
              ? jobNative.revokeBefore({ date: formatJobDate(job.assignmentRevokeUntil) })
              : jobNative.revokeEnded}
          </Text>
        ) : null}
        {notice ? <Banner tone={notice.tone} message={notice.message} /> : null}
        {active && !busy && !decision && (
          <JobAddressPanel job={job} viewer={currentUserId} accessToken={accessToken} onSessionInvalid={onSessionInvalid}
            onChanged={() => {
              setBookingNotice({ jobId: job.id, tone: "error", message: jobDetails.addressChanged });
              void load();
            }} />
        )}
        {decision ? (
          <>
            <Text style={styles.dataTitle}>{bookingConfirmation[decision].prompt}</Text>
            <InputField wrapLabel
              label={bookingConfirmation[decision].reason}
              value={bookingReason}
              onChangeText={setBookingReason}
              multiline
              testID={`jobs-${decision}-reason`}
            />
            <AppButton wrapLabel
              label={jobActionLoadingId ? jobDetails.updating : bookingActions[decision].label}
              disabled={busy}
              onPress={() => void onUpdateJobStatus(job, decision)}
              testID={decision === "revoke" ? `jobs-revoke-assignment-${job.id}` : `jobs-cancel-${job.id}`}
            />
            <AppButton wrapLabel label={jobDetails.keepBooking} variant="ghost" disabled={!!jobActionLoadingId} onPress={() => review(null)} testID="jobs-keep-booking" />
          </>
        ) : (
          <>
            {primary ? (
              <AppButton wrapLabel
                label={jobActionLoadingId === `${primary}-${job.id}` ? jobDetails.updating : bookingActions[primary].label}
                disabled={busy}
                onPress={() => void onUpdateJobStatus(job, primary)}
                testID={`jobs-${primary}-${job.id}`}
              />
            ) : null}
            {booking.canRevoke ? <AppButton wrapLabel label={jobDetails.reviewRevoke} variant="secondary" disabled={busy} onPress={() => review("revoke")} testID={`jobs-review-revoke-${job.id}`} /> : null}
            {booking.canCancel ? <AppButton wrapLabel label={jobDetails.reviewCancel} variant="ghost" disabled={busy} onPress={() => review("cancel")} testID={`jobs-review-cancel-${job.id}`} /> : null}
          </>
        )}
      </CardSurface>
    );
  };

  const onPickJobMedia = async (): Promise<void> => {
    setJobMediaError(null);
    setJobMediaSuccess(null);
    const result = await DocumentPicker.getDocumentAsync({
      type: ["image/*", "video/*"],
      multiple: true,
      copyToCacheDirectory: true
    });
    if (result.canceled) {
      return;
    }
    const files: PickedMediaFile[] = [];
    for (const asset of result.assets) {
      if (!asset?.mimeType || !asset.size) {
        setJobMediaError(jobNative.chooseSized);
        return;
      }
      if (!inferMediaKind(asset.mimeType)) {
        setJobMediaError(jobNative.unsupportedType);
        return;
      }
      files.push({
        uri: asset.uri,
        name: asset.name || `job-media-${Date.now()}`,
        mimeType: asset.mimeType,
        size: asset.size
      });
    }
    setPickedJobMediaFiles((previous) => [...previous, ...files]);
  };

  const onCaptureJobMedia = async (): Promise<void> => {
    setJobMediaError(null);
    setJobMediaSuccess(null);
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setJobMediaError(jobNative.cameraDenied);
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      quality: 0.85,
      videoMaxDuration: 60
    });
    if (result.canceled) {
      return;
    }
    const asset = result.assets[0];
    const mimeType = asset.mimeType ?? (asset.type === "video" ? "video/mp4" : "image/jpeg");
    const size = asset.fileSize ?? 0;
    if (!size) {
      setJobMediaError(jobNative.chooseSizedSingle);
      return;
    }
    if (!inferMediaKind(mimeType)) {
      setJobMediaError(jobNative.unsupportedType);
      return;
    }
    setPickedJobMediaFiles((previous) => [...previous, {
      uri: asset.uri,
      name: asset.fileName || `job-media-${Date.now()}`,
      mimeType,
      size
    }]);
  };

  const onUploadPickedJobMedia = async (jobId: string): Promise<void> => {
    if (uploadInFlight.current || jobMediaUploading) return;
    if (pickedJobMediaFiles.length === 0) {
      setJobMediaError(jobDetails.chooseFiles);
      return;
    }
    const invalidFile = pickedJobMediaFiles.find((file) => !inferMediaKind(file.mimeType));
    if (invalidFile) {
      setJobMediaError(jobDetails.invalidFile({ name: safeJobText(invalidFile.name) }));
      return;
    }
    uploadInFlight.current = true;
    setJobMediaUploading(true);
    setJobMediaError(null);
    setJobMediaSuccess(null);
    let uploadedCount = 0;
    try {
      for (const file of pickedJobMediaFiles) {
        const kind = inferMediaKind(file.mimeType);
        if (!kind) continue;
        const uploaded = await uploadMedia(file, { kind, purpose: "job", jobId, contentType: file.mimeType }, accessToken);
        setOwnMedia((previous) => [uploaded, ...previous.filter((item) => item.id !== uploaded.id)]);
        uploadedCount += 1;
        setPickedJobMediaFiles(previous => previous.filter(item => item !== file));
      }
    } catch (requestError) {
      const message = jobError(requestError, jobDetails.uploadError);
      setJobMediaError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (uploadedCount) setJobMediaSuccess(jobDetails.uploaded({ count: uploadedCount }));
      uploadInFlight.current = false;
      setJobMediaUploading(false);
    }
  };

  const safety = { accessToken, onSessionInvalid };
  const memberBlock = (userId: string) => ({
    userId,
    name: personName(userId),
    onBlocked: () => {
      pending.current?.abort();
      pending.current = null;
      loadGeneration.current++;
      setLoading(false);
      setJobActionSuccess(jobNative.blocked);
      setJobActionError(null);
      setApplyingJobId(null);
      setProfilesByUserId({});
      setJobMediaByJobId({});
      clearApplicants();
      if (focusedJob?.seekerUserId === userId && focusedJob.assignedProviderUserId !== currentUserId) {
        setJobs([]);
      } else {
        // Retain assigned bookings, but reload details under the new permissions.
        void load(shortlistedOnly);
      }
    }
  });

  const renderJobDetail = (job: JobRecord): JSX.Element => {
    const application = myApplicationsByJob[job.id] ?? null;
    const canApply =
      !loading && !applicationsUnavailable && job.status === "posted" &&
      !application;
    const canWithdraw =
      !loading && !applicationsUnavailable && job.status === "posted" &&
      !!application &&
      isPendingJobApplicationStatus(application.status);
    const isAssignedProvider = job.assignedProviderUserId === currentUserId;
    return (
      <CardSurface key={job.id} variant="record">
        <Text style={styles.dataTitle}>{job.title}</Text>
        <Text style={styles.dataMeta}>
          {[job.category, job.locationText].filter(Boolean).join(" · ")}
        </Text>
        <Text style={styles.dataMeta}>
          {jobCommon.visibility({ visibility: jobVisibilityLabel(job.visibility) })}
        </Text>
        <Text style={styles.pill}>{jobStatusLabel(job.status)}</Text>
        {application ? (
          <Text style={styles.dataMeta}>
            {applicationOutcome(application.status)}
          </Text>
        ) : null}
        <Text style={styles.dataMeta}>{jobNative.postedBy({ member: personName(job.seekerUserId) })}</Text>
        <Text style={styles.dataMeta}>{personMeta(job.seekerUserId)}</Text>
        <SafetyActions {...safety} subjectType="member" subjectId={job.seekerUserId} label={jobNative.reportMember}
          disabled={loading || !!jobActionLoadingId} block={memberBlock(job.seekerUserId)} />
        <Text style={styles.dataMeta}>{job.description}</Text>
        <Text style={styles.dataMeta}>{jobNative.posted({ date: formatJobDate(job.createdAt) })}</Text>
        {canApply && applyingJobId === job.id ? (
          <View style={styles.stackSmall}>
            <Text style={styles.cardBodyMuted}>{jobCommon.applicationVerification}</Text>
            <InputField wrapLabel
              label={jobCommon.applicationMessage}
              value={applyMessage}
              onChangeText={(message) => { setApplyMessage(message); setApplicationError(null); }}
              multiline
              testID="jobs-apply-message"
            />
            <Text style={styles.dataMeta}>{applicationMessageHint}</Text>
            {applicationError ? <Banner tone="error" message={applicationError} testID="jobs-application-error" /> : null}
            <AppButton wrapLabel
              label={jobActionLoadingId === `apply-${job.id}` ? jobNative.applying : jobCommon.submit}
              onPress={() => void onApply(job.id)}
              disabled={!!jobActionLoadingId}
              testID={`jobs-apply-submit-${job.id}`}
            />
            <AppButton wrapLabel label={jobNative.cancelApplication} variant="ghost" disabled={!!jobActionLoadingId} onPress={() => setApplyingJobId(null)} />
          </View>
        ) : canApply ? (
          <AppButton wrapLabel
            label={jobCommon.applyJob}
            disabled={!!jobActionLoadingId}
            onPress={() => {
              setApplyMessage("");
              setApplicationError(null);
              setApplyingJobId(job.id);
            }}
            testID={`jobs-apply-${job.id}`}
          />
        ) : null}
        {canWithdraw && application ? (
          <>
          <Text style={styles.dataMeta}>{jobCommon.withdrawalFinal}</Text>
          <AppButton wrapLabel
            label={
              jobActionLoadingId === `withdraw-${application.id}`
                ? jobDetails.withdrawing
                : jobCommon.withdraw
            }
            onPress={() => {
              void onWithdraw(application.id);
            }}
            variant="secondary"
            disabled={loading || !!jobActionLoadingId}
            testID={`jobs-withdraw-${application.id}`}
          />
          </>
        ) : null}
        {isAssignedProvider ? renderBooking(job, "provider") : null}
        {jobMediaLoadError ? <Banner tone="error" message={jobMediaLoadError} /> : null}
        <MediaPreviewList
          items={approvedMedia(jobMediaByJobId[job.id] ?? [])}
          reporting={safety}
          emptyText={jobMediaLoadError ? "" : loading ? jobDetails.mediaLoading : jobLists.noMedia}
          deferVideo
          testID={`jobs-media-${job.id}`}
        />
        <SafetyActions {...safety} subjectType="job" subjectId={job.id} label={jobCommon.reportJob} />
      </CardSurface>
    );
  };

  const heading = (
    <>
      <View style={styles.screenHeader}>
        <Text style={styles.pill}>{headerCopy.eyebrow}</Text>
        <Text style={styles.screenTitle}>{focusedJobId ? jobDetails.title : headerCopy.title}</Text>
        {focusedJobId ? <AppButton wrapLabel label={jobNative.back} variant="ghost" onPress={onBack} testID="jobs-manage-back" /> :
          <Text style={styles.screenSubtitle}>{headerCopy.subtitle}</Text>}
      </View>
      {error ? <Banner tone="error" message={error} testID="jobs-error-banner" /> : null}
      {postedJob && confirmation && !focusedJobId ? (
        <CardSurface variant="action">
          <Banner tone="success" message={confirmation.message} testID="jobs-success-banner" />
          <Text style={styles.dataTitle}>{postedJob.title}</Text>
          <AppButton wrapLabel label={confirmation.action} variant="secondary" onPress={() => onOpenJob(postedJob.id)} testID="jobs-posted-review" />
        </CardSurface>
      ) : null}
      {jobActionError ? (
        <Banner tone="error" message={jobActionError} testID="jobs-action-error-banner" />
      ) : null}
      {jobActionSuccess ? (
        <Banner tone="success" message={jobActionSuccess} testID="jobs-action-success-banner" />
      ) : null}
    </>
  );

  const refresh = (
    <AppButton wrapLabel
      label={loading ? jobNative.refreshing : focusedJobId ? jobNative.refreshDetails : jobLists.refresh}
      onPress={() => { setJobActionError(null); void load(shortlistedOnly); }}
      variant="ghost"
      disabled={loading || !!jobActionLoadingId}
      testID="jobs-refresh"
    />
  );

  if (selectedOwnJob) {
    const busy = !!jobActionLoadingId || selectedOwnJobLoading || loading;
    const count = applicantPage
      ? (shortlistedOnly ? jobDetails.shortlistedTotal : jobDetails.applicantTotal)({
          shown: applicantPage.items.length, count: applicantPage.total
        })
      : null;
    const closeProfile = () => setSelectedApplicantProfile(null);
    return (
      <>
        <FlatList
          ref={applicantList}
          testID="jobs-scroll"
          // Keep the reader at the first new card when the Load more footer moves down.
          style={Platform.OS === "web" ? { overflowAnchor: "none" } as ViewStyle : undefined}
          contentContainerStyle={styles.screenScroll}
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          initialNumToRender={5}
          windowSize={5}
          data={applicantPage?.items ?? []}
          keyExtractor={application => application.id}
          ListHeaderComponent={
            <View style={styles.stackSmall}>
              {heading}
              <SectionCard
                title={jobNative.manage({ title: safeJobText(selectedOwnJob.title, jobLists.unavailable) })}
                subtitle={jobNative.status({ status: jobStatusLabel(selectedOwnJob.status) })}
              >
                {selectedOwnJob.assignedProviderUserId ? (
                  <>
                    <Text style={styles.dataTitle} testID="jobs-assigned-provider">
                      {jobDetails.assignedTo({ member: personName(selectedOwnJob.assignedProviderUserId) })}
                    </Text>
                    <SafetyActions key={selectedOwnJob.assignedProviderUserId} {...safety} subjectType="member"
                      subjectId={selectedOwnJob.assignedProviderUserId} label={jobNative.reportMember}
                      disabled={busy} block={memberBlock(selectedOwnJob.assignedProviderUserId)} />
                  </>
                ) : null}
                {selectedOwnJob.status !== "posted" ? renderBooking(selectedOwnJob, "owner") : null}
                <Text style={styles.cardTitle} accessibilityRole="header">{jobDetails.applicants}</Text>
                {selectedOwnJob.status === "posted" ? (
                  <>
                    <Text style={styles.cardBodyMuted}>{jobDetails.shortlistPrivacy}</Text>
                    <View style={styles.roleRow}>
                      {[false, true].map(filtered => {
                        const selected = filtered === shortlistedOnly;
                        return (
                          <AppButton wrapLabel
                            key={filtered ? "shortlist" : "all"}
                            label={filtered ? jobDetails.shortlist : jobDetails.allApplicants}
                            selected={selected}
                            disabled={busy}
                            variant={selected ? "primary" : "secondary"}
                            style={{ flexGrow: 1 }}
                            onPress={() => {
                              if (selected) return;
                              setJobActionError(null);
                              setJobActionSuccess(null);
                              void loadSelectedOwnJobApplications(selectedOwnJob.id, undefined, filtered);
                            }}
                          />
                        );
                      })}
                    </View>
                  </>
                ) : null}
                {count ? <Text style={styles.cardBodyMuted} accessibilityLiveRegion="polite" testID="jobs-applicants-count">{count}</Text> : null}
                {!applicantPage && (loading || selectedOwnJobLoading) ? <Text style={styles.cardBodyMuted}>{jobDetails.applicantsLoading}</Text> : null}
                {applicantPage?.total === 0 ? (
                  <Text style={styles.cardBodyMuted} testID="jobs-applicants-empty">
                    {shortlistedOnly ? jobNative.shortlistEmpty : jobNative.applicantsEmpty}
                  </Text>
                ) : null}
              </SectionCard>
            </View>
          }
          renderItem={({ item: application }) => {
            const pendingDecision = selectedOwnJob.status === "posted" && isPendingJobApplicationStatus(application.status);
            const member = personName(application.providerUserId);
            return (
              <CardSurface variant="record" testID={`jobs-applicant-card-${application.id}`}>
                <Text style={styles.dataTitle}>{member}</Text>
                {application.status === "shortlisted" ? <Text style={styles.pill}>{applicantStatusLabel(application.status)}</Text> : null}
                <Text style={styles.dataMeta}>
                  {jobDetails.appliedOn({ date: formatJobDate(application.createdAt) })}
                  {!isPendingJobApplicationStatus(application.status) && <> · {applicantStatusLabel(application.status)}</>}
                </Text>
                {application.message ? <Text style={styles.cardBody}>{application.message}</Text> : null}
                {profileErrorId === application.providerUserId ? (
                  <Banner tone="error" message={jobNative.profileError} />
                ) : null}
                <AppButton wrapLabel
                  label={jobDetails.viewProfile}
                  loading={jobActionLoadingId === `applicant-profile-${application.providerUserId}`}
                  onPress={() => void onViewApplicantProfile(application.providerUserId)}
                  variant="ghost"
                  disabled={busy}
                  testID={`jobs-applicant-profile-${application.id}`}
                />
                <SafetyActions {...safety} subjectType="interaction" subjectId={application.id} label={jobCommon.reportApplication}
                  disabled={busy} block={application.providerUserId === selectedOwnJob.assignedProviderUserId
                    ? undefined : memberBlock(application.providerUserId)} />
                {pendingDecision && assigningId !== application.id ? (
                  <>
                    {shortlistErrorId === application.id ? (
                      <Banner tone="error" message={jobNative.shortlistError} />
                    ) : null}
                    <AppButton wrapLabel
                      label={application.status === "shortlisted" ? jobDetails.removeShortlist : jobDetails.addShortlist}
                      variant="secondary"
                      loading={jobActionLoadingId === `shortlist-${application.id}`}
                      disabled={busy}
                      onPress={() => void onShortlistApplicant(application)}
                      testID={`jobs-applicant-shortlist-${application.id}`}
                    />
                    <AppButton wrapLabel
                      label={jobDetails.reviewAssignment}
                      onPress={() => {
                        setAssigningId(application.id);
                        setAssignmentError(null);
                      }}
                      disabled={busy}
                      testID={`jobs-applicant-review-${application.id}`}
                    />
                    <AppButton wrapLabel
                      label={jobActionLoadingId === `reject-${application.id}` ? jobNative.rejecting : jobDetails.rejectApplicant}
                      onPress={() => void onRejectApplicant(application.id)}
                      variant="secondary"
                      disabled={busy}
                      testID={`jobs-applicant-reject-${application.id}`}
                    />
                  </>
                ) : null}
                {pendingDecision && assigningId === application.id ? (
                  <View style={styles.stackSmall}>
                    <Text style={styles.cardBody}>{jobDetails.assignmentPrompt({ member: safeJobText(member) })}</Text>
                    {assignmentError ? <Banner tone="error" message={assignmentError} /> : null}
                    <AppButton wrapLabel
                      label={jobActionLoadingId === `accept-${application.id}` ? jobNative.assigning : jobDetails.assign}
                      onPress={() => void onAcceptApplicant(application)}
                      disabled={busy}
                      testID={`jobs-applicant-accept-${application.id}`}
                    />
                    <AppButton wrapLabel label={jobDetails.keepReviewing} variant="ghost" disabled={busy} onPress={() => setAssigningId(null)} />
                  </View>
                ) : null}
              </CardSurface>
            );
          }}
          ListFooterComponent={
            <View style={styles.stackSmall}>
              {applicantPage?.items.length ? <Text style={styles.cardBodyMuted}>{count}</Text> : null}
              {applicantError ? <Banner tone="error" message={applicantError} testID="jobs-applicants-error" /> : null}
              {applicantPage?.nextCursor || applicantError ? (
                <AppButton wrapLabel
                  label={!applicantPage ? jobDetails.refreshApplicants : applicantError ? jobDetails.retryMore : jobDetails.loadMore}
                  variant="secondary"
                  loading={selectedOwnJobLoading}
                  disabled={busy}
                  onPress={() => void loadSelectedOwnJobApplications(selectedOwnJob.id, applicantPage ?? undefined, shortlistedOnly)}
                  testID="jobs-applicants-more"
                />
              ) : null}
              {selectedOwnJob.status === "posted" ? (
                <>
                  <InputField wrapLabel
                    label={jobDetails.decisionReason}
                    value={decisionReason}
                    onChangeText={setDecisionReason}
                    multiline
                    testID="jobs-decision-reason"
                  />
                  <Text style={styles.cardBodyMuted}>{jobDetails.decisionPlaceholder}</Text>
                  {renderBooking(selectedOwnJob, "owner")}
                </>
              ) : null}
              <CardSurface variant="action">
                <MediaUploadPanel
                  title={jobDetails.mediaTitle}
                  description={jobDetails.mediaHint}
                  pickLabel={jobDetails.mediaPicker}
                  cameraLabel={jobNative.camera}
                  uploadLabel={jobDetails.upload}
                  pickedFiles={pickedJobMediaFiles}
                  pendingItems={pendingReviewMedia(ownMedia.filter((asset) => asset.jobId === selectedOwnJob.id && asset.state !== "uploaded"))}
                  rejectedItems={ownMedia.filter((asset) => asset.jobId === selectedOwnJob.id && asset.state === "rejected")}
                  onRequestReview={async (mediaId) => {
                    if (!accessToken) throw new Error(jobDetails.mediaReviewSignIn);
                    const updated = await requestMediaReview(mediaId, accessToken);
                    setOwnMedia((previous) => previous.map((asset) => asset.id === updated.id ? updated : asset));
                  }}
                  uploading={jobMediaUploading}
                  error={jobMediaError}
                  success={jobMediaSuccess}
                  testID={`jobs-upload-media-${selectedOwnJob.id}`}
                  onPick={() => void onPickJobMedia()}
                  onCameraPick={() => void onCaptureJobMedia()}
                  onClear={() => setPickedJobMediaFiles([])}
                  onRemove={(index) => setPickedJobMediaFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}
                  onUpload={() => void onUploadPickedJobMedia(selectedOwnJob.id)}
                />
                {jobMediaLoadError ? <Banner tone="error" message={jobMediaLoadError} /> : null}
                <Text style={styles.cardTitle} accessibilityRole="header">{jobDetails.mediaApproved}</Text>
                <MediaPreviewList
                  items={approvedMedia(jobMediaByJobId[selectedOwnJob.id] ?? [])}
                  emptyText={jobMediaLoading ? jobDetails.mediaLoading : jobDetails.mediaEmpty}
                  testID={`jobs-selected-media-${selectedOwnJob.id}`}
                  deferVideo
                />
                <AppButton wrapLabel
                  label={jobMediaLoading ? jobDetails.mediaRefreshing : jobDetails.refreshMedia}
                  variant="secondary"
                  disabled={jobMediaLoading || jobMediaUploading}
                  onPress={() => void refreshOwnJobMedia(selectedOwnJob.id)}
                  testID="jobs-refresh-media"
                />
              </CardSurface>
              {refresh}
            </View>
          }
        />
        {selectedApplicantProfile ? (
          <Modal visible onRequestClose={closeProfile}>
            <SafeAreaView style={styles.safeArea}>
              <ScrollView style={styles.appContent} contentContainerStyle={styles.screenScroll}
                automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
                <AppButton wrapLabel label={jobDetails.backToApplicants} variant="ghost" onPress={closeProfile} />
                <SectionCard title={jobDetails.profileTitle} subtitle={jobNative.memberId({ id: safeJobText(selectedApplicantProfile.userId) })}>
                  <Text style={styles.dataTitle}>{selectedApplicantProfile.displayName}</Text>
                  <Text style={styles.cardBody}>
                    {jobNative.location({ location: safeJobText(
                      [selectedApplicantProfile.city, selectedApplicantProfile.area].filter(Boolean).join(", "), jobDetails.notProvided
                    ) })}
                  </Text>
                  <Text style={styles.cardBody}>
                    {jobNative.services({ services: safeJobText(selectedApplicantProfile.serviceCategories.join(", "), jobDetails.notProvided) })}
                  </Text>
                  <Text style={styles.cardBody}>{jobNative.phone({ phone: safeJobText(selectedApplicantProfile.phone, jobDetails.hidden) })}</Text>
                  <SafetyActions key={selectedApplicantProfile.userId} {...safety} subjectType="member"
                    subjectId={selectedApplicantProfile.userId} label={jobNative.reportMember}
                    disabled={busy} block={memberBlock(selectedApplicantProfile.userId)} />
                </SectionCard>
              </ScrollView>
            </SafeAreaView>
          </Modal>
        ) : null}
      </>
    );
  }

  return (
    <ScrollView
      {...position.props}
      contentContainerStyle={styles.screenScroll}
      testID="jobs-scroll"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {heading}
      {!focusedJobId ? (
        <>
          {showPostedSection ? (
            <>
              <SectionCard title={jobLists.create}>
                {submitError ? <Banner tone="error" message={submitError} testID="jobs-submit-error-banner" /> : null}
                <InputField wrapLabel
                  label={jobLists.category}
                  value={category}
                  onChangeText={(value) => {
                    latestDraftRef.current.category = value;
                    setCategory(value);
                  }}
                  placeholder={jobNative.categoryExample}
                  testID="jobs-category"
                />
                <InputField wrapLabel
                  label={jobLists.title}
                  value={title}
                  onChangeText={(value) => {
                    latestDraftRef.current.title = value;
                    setTitle(value);
                  }}
                  placeholder={jobNative.titleExample}
                  testID="jobs-title"
                />
                <InputField wrapLabel
                  label={jobLists.description}
                  value={description}
                  onChangeText={(value) => {
                    latestDraftRef.current.description = value;
                    setDescription(value);
                  }}
                  multiline
                  testID="jobs-description"
                />
                <Text style={styles.cardBodyMuted}>{jobLists.descriptionHint}</Text>
                <InputField wrapLabel
                  label={jobLists.location}
                  value={locationText}
                  onChangeText={(value) => {
                    latestDraftRef.current.locationText = value;
                    setLocationText(value);
                  }}
                  testID="jobs-location"
                />
                <Text style={styles.cardBodyMuted}>{jobNative.locationHint}</Text>
                <InputField wrapLabel label={jobLists.publicLocation} value={locationLabel} onChangeText={setLocationLabel}
                  testID="jobs-public-location" />
                <Text style={styles.cardBodyMuted}>{jobLists.publicLocationHint}</Text>
                <Text style={styles.fieldLabel}>{jobLists.visibility}</Text>
                <View style={styles.roleRow}>
                  <Pressable
                    style={[styles.roleChip, { maxWidth: "100%" }, visibility === "public" ? styles.roleChipSelected : null]}
                    onPress={() => {
                      latestDraftRef.current.visibility = "public";
                      setVisibility("public");
                    }}
                    testID="jobs-visibility-public"
                    accessibilityRole="radio"
                    accessibilityLabel={jobNative.publicOption}
                    accessibilityState={{ selected: visibility === "public" }}
                  >
                    <Text
                      style={[
                        styles.roleChipLabel,
                        visibility === "public" ? styles.roleChipLabelSelected : null
                      ]}
                    >
                      {jobVisibilityLabel("public")}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.roleChip, { maxWidth: "100%" },
                      visibility === "connections_only" ? styles.roleChipSelected : null
                    ]}
                    onPress={() => {
                      latestDraftRef.current.visibility = "connections_only";
                      setVisibility("connections_only");
                    }}
                    testID="jobs-visibility-connections"
                    accessibilityRole="radio"
                    accessibilityLabel={jobNative.connectionsOption}
                    accessibilityState={{ selected: visibility === "connections_only" }}
                  >
                    <Text
                      style={[
                        styles.roleChipLabel,
                        visibility === "connections_only" ? styles.roleChipLabelSelected : null
                      ]}
                    >
                      {jobVisibilityLabel("connections_only")}
                    </Text>
                  </Pressable>
                </View>
                <Text style={styles.cardBodyMuted}>
                  {visibility === "public" ? jobNative.publicHint : jobNative.connectionsHint}
                </Text>
                <AppButton wrapLabel
                  label={submitting ? jobNative.posting : jobLists.post}
                  onPress={() => {
                    void onCreate();
                  }}
                  disabled={submitting}
                  testID="jobs-submit"
                />
              </SectionCard>

            </>
          ) : null}
          {showDiscoverSection && (
            <SectionCard title={jobNative.findOpen}>
              <InputField wrapLabel label={jobLists.keywords} value={filterDraft.q} onChangeText={q => setFilterDraft({ ...filterDraft, q })} testID="jobs-filter-keywords" />
              <InputField wrapLabel label={jobLists.trade} value={filterDraft.category} onChangeText={category => setFilterDraft({ ...filterDraft, category })} testID="jobs-filter-trade" />
              <InputField wrapLabel label={jobLists.area} value={filterDraft.area} onChangeText={area => setFilterDraft({ ...filterDraft, area })} testID="jobs-filter-area" />
              <Text style={styles.cardBodyMuted}>{jobNative.areaHint}</Text>
              {recommendedAvailable && <>
                <Text style={styles.dataMeta}>{jobLists.sort}</Text>
                <View style={styles.roleRow}>
                  {sortOptions.map(sort => {
                    const selected = sort === (filters.sort ?? "newest");
                    return (
                      <AppButton wrapLabel
                        key={sort}
                        label={jobLists[sort]}
                        selected={selected}
                        variant={selected ? "primary" : "secondary"}
                        style={{ flexGrow: 1 }}
                        onPress={() => {
                          Keyboard.dismiss();
                          setFilters(current => ({ ...current, sort }));
                        }}
                      />
                    );
                  })}
                </View>
              </>}
              <AppButton wrapLabel label={jobLists.find} onPress={() => { Keyboard.dismiss(); setFilters({ ...filterDraft, sort: filters.sort }); }} testID="jobs-filter-submit" />
            </SectionCard>
          )}
          <View style={styles.stackSmall}>
            {showDiscoverSection && !loading && !error && partial && <Text style={styles.cardBodyMuted}>{jobNative.partial}</Text>}
            {loading && <Text style={styles.cardBodyMuted}>{jobNative.loading}</Text>}
            {!loading && !error && !nextCursor && !entries.length && <Text style={styles.cardBodyMuted}>{
              showDiscoverSection ? jobNative.noMatches :
              section === "applications" ? jobNative.noApplications : showPostedSection ? jobNative.noPosted : jobNative.noAssigned
            }</Text>}
            {entries.map(({ id, job, applicantCount, applicationStatus, submittedAt }) => {
              const recommendation = showDiscoverSection && filters.sort === "recommended" ? jobRecommendation(job?.reason) : null;
              return (
                <CardSurface key={id} variant="record" testID={`jobs-inventory-${id}`}>
                  <Text style={styles.dataTitle}>{job?.title ?? jobLists.unavailable}</Text>
                  {job && <>
                    <Text style={styles.dataMeta}>{[job.category, job.locationLabel].filter(Boolean).join(" · ")}</Text>
                    <Text style={styles.dataMeta}>{jobNative.listingMeta({
                      audience: jobVisibilityLabel(job.visibility), date: formatJobDate(job.createdAt)
                    })}</Text>
                    {recommendation && <Text style={styles.dataMeta}>{recommendation}</Text>}
                    <Text style={styles.pill}>{jobStatusLabel(job.status)}</Text>
                  </>}
                  {showPostedSection && <Text style={styles.dataMeta}>{jobApplicantCount(applicantCount)}</Text>}
                  {applicationStatus && <Text style={styles.dataMeta}>
                    {submittedAt ? jobNative.outcomeDated({
                      outcome: applicationOutcome(applicationStatus), date: formatJobDate(submittedAt)
                    }) : applicationOutcome(applicationStatus)}
                  </Text>}
                  {applicationStatus === "applied" && <>
                    <Text style={styles.dataMeta}>{jobCommon.withdrawalFinal}</Text>
                    <AppButton wrapLabel label={jobCommon.withdraw} disabled={loading || !!jobActionLoadingId} onPress={() => void onWithdraw(id)} />
                  </>}
                  {job && <AppButton wrapLabel label={showPostedSection ? jobLists.manage : jobNative.viewDetails} variant="secondary"
                    testID={`jobs-${showPostedSection ? "manage" : "details"}-${job.id}`} onPress={() => { position.remember(); resumeDepth.current = pages.current; onOpenJob(job.id); }} />}
                  {job && !showPostedSection && <SafetyActions {...safety} subjectType="job" subjectId={job.id} label={jobCommon.reportJob} />}
                </CardSurface>
              );
            })}
          </View>
        </>
      ) : null}

      {focusedJobId && loading && !focusedJob ? <Text style={styles.cardBodyMuted}>{jobNative.loadingDetails}</Text> : null}
      {focusedJob ? renderJobDetail(focusedJob) : null}
      {showDiscoverSection && !focusedJobId && filters.sort === "recommended" && !nextCursor && !loading && !error && (
        <AppButton wrapLabel variant="secondary" label={jobLists.browseNewest} onPress={() => setFilters(current => ({ ...current, sort: "newest" }))} />
      )}
      {nextCursor ? (
        <AppButton wrapLabel
          label={loading ? jobLists.loading : error ? jobLists.retryMore : jobLists.loadMore}
          onPress={() => {
            void loadMore();
          }}
          variant="secondary"
          disabled={loading}
          testID="jobs-load-more"
        />
      ) : null}

      {refresh}
    </ScrollView>
  );
}
