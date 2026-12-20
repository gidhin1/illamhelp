import { mediaChecksum } from "../media-checksum";
import { applicantPreview } from "../member-details";
import type { JSX } from "react";
import { useListPosition } from "../navigation/useListPosition";
import { appendApplicants, type ApplicantPage, readListPages, needsPageRestart, applicationMessageHint, bookingActions, bookingConfirmation, bookingControls, revokeRemainingMs, validateApplicationMessage, type BookingAction, type JobListSection, type JobListEntry, type JobFilters } from "@illamhelp/shared-types";

import {
  acceptJobApplication, applyToJob, ApiRequestError, getJob,
  AuthenticatedUser, cancelBooking, closeBooking, completeBooking,
  completeMediaUpload, requestMediaReview,
  createJob, createMediaUploadTicket, formatDate, getProfileByUserId, JobApplicationRecord, JobRecord, listJobApplications, listJobMediaPage, listJobInventory,
  markPaymentDone,
  listOwnJobMedia, markPaymentReceived, MediaAssetRecord, MediaKind, ProfileRecord, PublicMediaAssetRecord, rejectJobApplication,
  revokeJobAssignment, setApplicantShortlisted,
  startBooking, withdrawJobApplication
} from "../api";

import {
  validateJobPayload, shouldForceSignOut, asError, CreateJobPayload
} from "../utils";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, Keyboard, Modal, Platform, Pressable, ScrollView, Text, View, type ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SegmentedButtons } from "react-native-paper";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { useAppStyles } from "../theme-context";
import { AppButton, Banner, CardSurface, InputField, SectionCard, StatusLabel } from "../components";
import { MediaPreviewList } from "../MediaPreviewList";
import { SafetyActions } from "../SafetyActions";
import {
  approvedMedia,
  MediaUploadPanel,
  pendingReviewMedia,
  PickedMediaFile
} from "../MediaUploadPanel";

function isPendingJobApplicationStatus(status: JobApplicationRecord["status"]): boolean {
  return status === "applied" || status === "shortlisted";
}

type JobMember = Pick<ProfileRecord, "userId" | "displayName" | "city" | "area" | "serviceCategories">;

function inferMediaKind(contentType: string): MediaKind | null {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return null;
}

export function JobsScreen({
  accessToken,
  user,
  onSessionInvalid,
  focusedJobId, onOpenJob, onBack, active = true,
  section = "discover"
}: {
  accessToken: string;
  user: AuthenticatedUser;
  onSessionInvalid: () => void;
  focusedJobId?: string;
  active?: boolean;
  onOpenJob: (id: string) => void;
  onBack: () => void;
  section?: JobListSection;
}): JSX.Element {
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
      if (!userId) return "Not assigned yet";
      return profilesByUserId[userId]?.displayName || `Member ${userId}`;
    },
    [profilesByUserId]
  );
  const personMeta = useCallback(
    (userId: string | null | undefined): string => {
      if (!userId) return "No provider has been assigned yet.";
      const profile = profilesByUserId[userId];
      if (!profile) return `Member ID: ${userId}`;
      return [
        [profile.city, profile.area].filter(Boolean).join(", "),
        profile.serviceCategories.slice(0, 2).join(", "),
        `Member ID: ${profile.userId}`
      ].filter(Boolean).join(" · ");
    },
    [profilesByUserId]
  );
  const showPostedSection = section === "posted";
  const showAssignedSection = section === "assigned";
  const showDiscoverSection = section === "discover";
  const headerCopy = useMemo(() => {
    if (section === "applications") return { eyebrow: "Jobs", title: "My applications", subtitle: "Track your applications and see which jobs are still available." };
    if (showPostedSection) {
      return {
        eyebrow: "Jobs",
        title: "Posted by me",
        subtitle: "Post jobs, review applicants, and manage your bookings."
      };
    }
    if (showAssignedSection) {
      return {
        eyebrow: "Jobs",
        title: "Assigned to me",
        subtitle: "See the jobs assigned to you and track their progress."
      };
    }
    return {
      eyebrow: "Jobs",
      title: "Discover work",
      subtitle: "Browse public jobs and jobs from your connections."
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
      const message = asError(requestError, "Couldn’t load more jobs. Try again.");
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
            ? "This list has expired. Refresh applicants to start again."
            : "You can’t see these applicants right now. Refresh to check your access.");
        } else {
          setApplicantError(current ? "Couldn’t load more applicants. Try again." : "Couldn’t load applicants. Try again.");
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
        setJobMediaLoadError("Couldn’t refresh job media. Try refreshing again.");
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
            const message = asError(requestError, "Couldn’t load application details. Refresh the job to try again.");
            setError(message);
            if (shouldForceSignOut(requestError)) { onSessionInvalid(); return; }
          }
          try {
            const media = await listJobMediaPage(job.id, accessToken);
            if (generation === loadGeneration.current) setJobMediaByJobId({ [job.id]: media.items });
          } catch (mediaError) {
            if (generation === loadGeneration.current) setJobMediaLoadError(asError(mediaError, "Couldn’t load job media. Refresh to try again."));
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
        ? "Job unavailable. Go back to find other jobs."
        : asError(requestError, "Couldn’t load jobs. Try refreshing.");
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
      const message = asError(requestError, "Couldn’t post the job. Check the details and try again.");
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
      const message = asError(requestError, "Couldn’t update this job. Refresh the job and try again.");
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
        const message = asError(requestError, "Couldn’t send your application. Check that the job is still open and try again.");
        setApplicationError(message);
        if (shouldForceSignOut(requestError)) onSessionInvalid();
        return;
      }
      setMyApplicationsByJob((previous) => ({ ...previous, [jobId]: created }));
      setApplyMessage("");
      setApplyingJobId(null);
      setJobActionSuccess("Application submitted.");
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
        setJobActionError("This application changed. Check My applications for the latest outcome.");
        await load();
        return;
      }
      if (generation !== loadGeneration.current) return;
      if (focusedJobId) setMyApplicationsByJob(previous => ({ ...previous, [updated.jobId]: updated }));
      else await load();
      setJobActionSuccess("Application withdrawn.");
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
        setJobActionError("This application may have changed. Check the latest details before trying again.");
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
      setJobActionSuccess("Job assigned.");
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
        setJobActionSuccess("Applicant rejected.");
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
      ? "The assignment changed or the time to revoke it has passed."
      : "This booking changed. Check the latest details before trying again.";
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
        setJobActionError(conflict);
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
    const booking = bookingControls(job.status, role, revokeEndsAt - performance.now());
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
        <Text style={styles.cardTitle} accessibilityRole="header">Booking</Text>
        <Text style={styles.dataTitle}>{booking.label}</Text>
        <Text style={styles.cardBodyMuted}>{booking.next}</Text>
        {role === "owner" && job.status === "accepted" && !loading ? (
          <Text style={styles.dataMeta} accessibilityLiveRegion="polite" testID="jobs-revoke-deadline">
            {booking.canRevoke
              ? `Revoke before work starts and by ${formatDate(job.assignmentRevokeUntil)}.`
              : "The time to revoke this assignment has passed."}
          </Text>
        ) : null}
        {notice ? <Banner tone={notice.tone} message={notice.message} /> : null}
        {decision ? (
          <>
            <Text style={styles.dataTitle}>{bookingConfirmation[decision].prompt}</Text>
            <InputField
              label={bookingConfirmation[decision].reason}
              value={bookingReason}
              onChangeText={setBookingReason}
              multiline
              testID={`jobs-${decision}-reason`}
            />
            <AppButton
              label={jobActionLoadingId ? "Updating…" : bookingActions[decision].label}
              disabled={busy}
              onPress={() => void onUpdateJobStatus(job, decision)}
              testID={decision === "revoke" ? `jobs-revoke-assignment-${job.id}` : `jobs-cancel-${job.id}`}
            />
            <AppButton label="Keep booking" variant="ghost" disabled={!!jobActionLoadingId} onPress={() => review(null)} testID="jobs-keep-booking" />
          </>
        ) : (
          <>
            {primary ? (
              <AppButton
                label={jobActionLoadingId === `${primary}-${job.id}` ? "Updating…" : bookingActions[primary].label}
                disabled={busy}
                onPress={() => void onUpdateJobStatus(job, primary)}
                testID={`jobs-${primary}-${job.id}`}
              />
            ) : null}
            {booking.canRevoke ? <AppButton label="Review revocation" variant="secondary" disabled={busy} onPress={() => review("revoke")} testID={`jobs-review-revoke-${job.id}`} /> : null}
            {booking.canCancel ? <AppButton label="Review cancellation" variant="ghost" disabled={busy} onPress={() => review("cancel")} testID={`jobs-review-cancel-${job.id}`} /> : null}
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
        setJobMediaError("Choose images or videos with readable file sizes.");
        return;
      }
      if (!inferMediaKind(asset.mimeType)) {
        setJobMediaError("Only job photos and videos are supported.");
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
      setJobMediaError("Allow camera access in Settings, or choose a file from this device.");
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
      setJobMediaError("Choose an image or video with a readable file size.");
      return;
    }
    if (!inferMediaKind(mimeType)) {
      setJobMediaError("Only job photos and videos are supported.");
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
    if (jobMediaUploading) return;
    if (pickedJobMediaFiles.length === 0) {
      setJobMediaError("Choose one or more job photos or videos first.");
      return;
    }
    const invalidFile = pickedJobMediaFiles.find((file) => !inferMediaKind(file.mimeType));
    if (invalidFile) {
      setJobMediaError(`Only job photos and videos are supported. Remove ${invalidFile.name}.`);
      return;
    }
    setJobMediaUploading(true);
    setJobMediaError(null);
    setJobMediaSuccess(null);
    let uploadedCount = 0;
    try {
      for (const file of pickedJobMediaFiles) {
        const kind = inferMediaKind(file.mimeType);
        if (!kind) continue;
        const ticket = await createMediaUploadTicket(
          {
            kind,
            purpose: "job",
            jobId,
            contentType: file.mimeType,
            fileSizeBytes: file.size,
            checksumSha256: await mediaChecksum(file.uri),
            originalFileName: file.name
          },
          accessToken
        );
        const uploadResponse = await fetch(ticket.uploadUrl, {
          method: "PUT",
          headers: ticket.requiredHeaders,
          body: {
            uri: file.uri,
            name: file.name,
            type: file.mimeType
          } as unknown as RequestInit["body"]
        });
        if (!uploadResponse.ok) {
          throw new Error(`Upload failed with status ${uploadResponse.status}`);
        }
        const etag = uploadResponse.headers.get("etag")?.replace(/"/g, "");
        const uploaded = await completeMediaUpload(ticket.mediaId, { etag: etag || undefined }, accessToken);
        setOwnMedia((previous) => [uploaded, ...previous.filter((item) => item.id !== uploaded.id)]);
        uploadedCount += 1;
        setPickedJobMediaFiles((previous) => previous.slice(1));
      }
    } catch (requestError) {
      const message = asError(requestError, "Couldn’t upload the remaining files. Try uploading them again.");
      setJobMediaError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (uploadedCount) setJobMediaSuccess(`${uploadedCount} job ${uploadedCount === 1 ? "file" : "files"} uploaded for review.`);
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
      setJobActionSuccess("Member blocked.");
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
          {job.category} · {job.locationText}
        </Text>
        <Text style={styles.dataMeta}>
          Visibility: {job.visibility === "connections_only" ? "Connections only" : "Public"}
        </Text>
        <StatusLabel label={job.status.replaceAll("_", " ")} />
        {application ? (
          <Text style={styles.dataMeta}>
            {isPendingJobApplicationStatus(application.status) ? "Application submitted" : `Your application: ${application.status}`}
          </Text>
        ) : null}
        <Text style={styles.dataMeta}>Posted by: {personName(job.seekerUserId)}</Text>
        <Text style={styles.dataMeta}>{personMeta(job.seekerUserId)}</Text>
        <SafetyActions {...safety} subjectType="member" subjectId={job.seekerUserId} label="Report member"
          disabled={loading || !!jobActionLoadingId} block={memberBlock(job.seekerUserId)} />
        <Text style={styles.dataMeta}>{job.description}</Text>
        <Text style={styles.dataMeta}>Posted: {formatDate(job.createdAt)}</Text>
        {canApply && applyingJobId === job.id ? (
          <View style={styles.stackSmall}>
            <InputField
              label="Message to the job poster (optional)"
              value={applyMessage}
              onChangeText={(message) => { setApplyMessage(message); setApplicationError(null); }}
              multiline
              testID="jobs-apply-message"
            />
            <Text style={styles.dataMeta}>{applicationMessageHint}</Text>
            {applicationError ? <Banner tone="error" message={applicationError} testID="jobs-application-error" /> : null}
            <AppButton
              label={jobActionLoadingId === `apply-${job.id}` ? "Applying..." : "Submit application"}
              onPress={() => void onApply(job.id)}
              disabled={!!jobActionLoadingId}
              testID={`jobs-apply-submit-${job.id}`}
            />
            <AppButton label="Cancel application" variant="ghost" disabled={!!jobActionLoadingId} onPress={() => setApplyingJobId(null)} />
          </View>
        ) : canApply ? (
          <AppButton
            label="Apply for job"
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
          <Text style={styles.dataMeta}>Withdrawal is final for this job.</Text>
          <AppButton
            label={
              jobActionLoadingId === `withdraw-${application.id}`
                ? "Removing..."
                : "Withdraw application"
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
          emptyText={jobMediaLoadError ? "" : loading ? "Loading job media…" : "No approved job media yet."}
          deferVideo
          testID={`jobs-media-${job.id}`}
        />
        <SafetyActions {...safety} subjectType="job" subjectId={job.id} label="Report job" />
      </CardSurface>
    );
  };

  const heading = (
    <>
      <View style={styles.screenHeader}>
        <Text style={styles.pill}>{headerCopy.eyebrow}</Text>
        <Text style={styles.screenTitle}>{focusedJobId ? "Job details" : headerCopy.title}</Text>
        {focusedJobId ? <AppButton label="Go back" variant="ghost" onPress={onBack} testID="jobs-manage-back" /> :
          <Text style={styles.screenSubtitle}>{headerCopy.subtitle}</Text>}
      </View>
      {error ? <Banner tone="error" message={error} testID="jobs-error-banner" /> : null}
      {postedJob && !focusedJobId ? (
        <CardSurface variant="action">
          <Banner tone="success" message="Job posted." testID="jobs-success-banner" />
          <Text style={styles.dataTitle}>{postedJob.title}</Text>
          <AppButton label="Review applicants" variant="secondary" onPress={() => onOpenJob(postedJob.id)} testID="jobs-posted-review" />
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
    <AppButton
      label={loading ? "Refreshing…" : focusedJobId ? "Refresh job details" : "Refresh jobs"}
      onPress={() => void load(shortlistedOnly)}
      variant="ghost"
      disabled={loading || !!jobActionLoadingId}
      testID="jobs-refresh"
    />
  );

  if (selectedOwnJob) {
    const busy = !!jobActionLoadingId || selectedOwnJobLoading || loading;
    const count = applicantPage
      ? `Showing ${applicantPage.items.length} of ${applicantPage.total} ${shortlistedOnly ? "shortlisted " : ""}${applicantPage.total === 1 ? "applicant" : "applicants"}`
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
              <SectionCard title={`Manage job: ${selectedOwnJob.title}`} subtitle={`Status: ${selectedOwnJob.status}`}>
                {selectedOwnJob.assignedProviderUserId ? (
                  <>
                    <Text style={styles.dataTitle} testID="jobs-assigned-provider">
                      Assigned to {personName(selectedOwnJob.assignedProviderUserId)}
                    </Text>
                    <SafetyActions key={selectedOwnJob.assignedProviderUserId} {...safety} subjectType="member"
                      subjectId={selectedOwnJob.assignedProviderUserId} label="Report member"
                      disabled={busy} block={memberBlock(selectedOwnJob.assignedProviderUserId)} />
                  </>
                ) : null}
                {selectedOwnJob.status !== "posted" ? renderBooking(selectedOwnJob, "owner") : null}
                <Text style={styles.cardTitle} accessibilityRole="header">Applicants</Text>
                {selectedOwnJob.status === "posted" ? (
                  <>
                    <Text style={styles.cardBodyMuted}>Only you can see your shortlist. Applicants won’t be notified.</Text>
                    <View style={styles.roleRow}>
                      {[false, true].map(filtered => {
                        const selected = filtered === shortlistedOnly;
                        return (
                          <AppButton
                            key={filtered ? "shortlist" : "all"}
                            label={filtered ? "Shortlist" : "All applicants"}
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
                {!applicantPage && (loading || selectedOwnJobLoading) ? <Text style={styles.cardBodyMuted}>Loading applicants…</Text> : null}
                {applicantPage?.total === 0 ? (
                  <Text style={styles.cardBodyMuted} testID="jobs-applicants-empty">
                    {shortlistedOnly ? "Your shortlist is empty. Choose All applicants to add someone." : "No applicants yet."}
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
                {application.status === "shortlisted" ? <StatusLabel label="Shortlisted" /> : null}
                <Text style={styles.dataMeta}>
                  Applied {formatDate(application.createdAt)}{isPendingJobApplicationStatus(application.status) ? "" :
                    application.status === "cancelled" ? " · Job cancelled" : ` · ${application.status}`}
                </Text>
                {application.message ? <Text style={styles.cardBody}>{application.message}</Text> : null}
                {profileErrorId === application.providerUserId ? (
                  <Banner tone="error" message="Couldn’t open this profile. Try again." />
                ) : null}
                <AppButton
                  label="View profile"
                  loading={jobActionLoadingId === `applicant-profile-${application.providerUserId}`}
                  onPress={() => void onViewApplicantProfile(application.providerUserId)}
                  variant="ghost"
                  disabled={busy}
                  testID={`jobs-applicant-profile-${application.id}`}
                />
                <SafetyActions {...safety} subjectType="interaction" subjectId={application.id} label="Report application"
                  disabled={busy} block={application.providerUserId === selectedOwnJob.assignedProviderUserId
                    ? undefined : memberBlock(application.providerUserId)} />
                {pendingDecision && assigningId !== application.id ? (
                  <>
                    {shortlistErrorId === application.id ? (
                      <Banner tone="error" message="Couldn’t confirm this change. Check your connection and try again." />
                    ) : null}
                    <AppButton
                      label={application.status === "shortlisted" ? "Remove from shortlist" : "Add to shortlist"}
                      variant="secondary"
                      loading={jobActionLoadingId === `shortlist-${application.id}`}
                      disabled={busy}
                      onPress={() => void onShortlistApplicant(application)}
                      testID={`jobs-applicant-shortlist-${application.id}`}
                    />
                    <AppButton
                      label="Review assignment"
                      onPress={() => {
                        setAssigningId(application.id);
                        setAssignmentError(null);
                      }}
                      disabled={busy}
                      testID={`jobs-applicant-review-${application.id}`}
                    />
                    <AppButton
                      label={jobActionLoadingId === `reject-${application.id}` ? "Rejecting…" : "Reject applicant"}
                      onPress={() => void onRejectApplicant(application.id)}
                      variant="secondary"
                      disabled={busy}
                      testID={`jobs-applicant-reject-${application.id}`}
                    />
                  </>
                ) : null}
                {pendingDecision && assigningId === application.id ? (
                  <View style={styles.stackSmall}>
                    <Text style={styles.cardBody}>Assign this job to {member}? Other pending applications for this job will close.</Text>
                    {assignmentError ? <Banner tone="error" message={assignmentError} /> : null}
                    <AppButton
                      label={jobActionLoadingId === `accept-${application.id}` ? "Assigning…" : "Assign job"}
                      onPress={() => void onAcceptApplicant(application)}
                      disabled={busy}
                      testID={`jobs-applicant-accept-${application.id}`}
                    />
                    <AppButton label="Keep reviewing" variant="ghost" disabled={busy} onPress={() => setAssigningId(null)} />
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
                <AppButton
                  label={!applicantPage ? "Refresh applicants" : applicantError ? "Retry loading more applicants" : "Load more applicants"}
                  variant="secondary"
                  loading={selectedOwnJobLoading}
                  disabled={busy}
                  onPress={() => void loadSelectedOwnJobApplications(selectedOwnJob.id, applicantPage ?? undefined, shortlistedOnly)}
                  testID="jobs-applicants-more"
                />
              ) : null}
              {selectedOwnJob.status === "posted" ? (
                <>
                  <InputField
                    label="Decision reason (optional)"
                    value={decisionReason}
                    onChangeText={setDecisionReason}
                    placeholder="You can add a reason for the record."
                    multiline
                    testID="jobs-decision-reason"
                  />
                  {renderBooking(selectedOwnJob, "owner")}
                </>
              ) : null}
              <CardSurface variant="action">
                <MediaUploadPanel
                  title="Job photos and videos"
                  description="Add photos or videos of the work. Only people who can view this job can see them after approval."
                  pickLabel="Choose job photos or videos"
                  cameraLabel="Take a job photo or video"
                  uploadLabel="Upload for review"
                  pickedFiles={pickedJobMediaFiles}
                  pendingItems={pendingReviewMedia(ownMedia.filter((asset) => asset.jobId === selectedOwnJob.id && asset.state !== "uploaded"))}
                  rejectedItems={ownMedia.filter((asset) => asset.jobId === selectedOwnJob.id && asset.state === "rejected")}
                  onRequestReview={async (mediaId) => {
                    if (!accessToken) throw new Error("Sign in to request a review.");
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
                <Text style={styles.cardTitle} accessibilityRole="header">Approved media</Text>
                <MediaPreviewList
                  items={approvedMedia(jobMediaByJobId[selectedOwnJob.id] ?? [])}
                  emptyText={jobMediaLoading ? "Loading job media…" : "No approved job photos or videos yet."}
                  testID={`jobs-selected-media-${selectedOwnJob.id}`}
                  deferVideo
                />
                <AppButton
                  label={jobMediaLoading ? "Refreshing media…" : "Refresh job media"}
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
                <AppButton label="Back to applicants" variant="ghost" onPress={closeProfile} />
                <SectionCard title="Applicant profile" subtitle={`Member ID: ${selectedApplicantProfile.userId}`}>
                  <Text style={styles.dataTitle}>{selectedApplicantProfile.displayName}</Text>
                  <Text style={styles.cardBody}>
                    Location: {[selectedApplicantProfile.city, selectedApplicantProfile.area].filter(Boolean).join(", ") || "Not provided"}
                  </Text>
                  <Text style={styles.cardBody}>
                    Services: {selectedApplicantProfile.serviceCategories.join(", ") || "Not provided"}
                  </Text>
                  <Text style={styles.cardBody}>Phone: {selectedApplicantProfile.phone}</Text>
                  <SafetyActions key={selectedApplicantProfile.userId} {...safety} subjectType="member"
                    subjectId={selectedApplicantProfile.userId} label="Report member"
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
              <SectionCard title="Create job">
                {submitError ? <Banner tone="error" message={submitError} testID="jobs-submit-error-banner" /> : null}
                <InputField
                  label="Category"
                  value={category}
                  onChangeText={(value) => {
                    latestDraftRef.current.category = value;
                    setCategory(value);
                  }}
                  placeholder="plumber"
                  testID="jobs-category"
                />
                <InputField
                  label="Title"
                  value={title}
                  onChangeText={(value) => {
                    latestDraftRef.current.title = value;
                    setTitle(value);
                  }}
                  placeholder="Kitchen sink leakage repair"
                  testID="jobs-title"
                />
                <InputField
                  label="Description"
                  value={description}
                  onChangeText={(value) => {
                    latestDraftRef.current.description = value;
                    setDescription(value);
                  }}
                  placeholder="Describe the work you need done."
                  multiline
                  testID="jobs-description"
                />
                <InputField
                  label="Location"
                  value={locationText}
                  onChangeText={(value) => {
                    latestDraftRef.current.locationText = value;
                    setLocationText(value);
                  }}
                  placeholder="Area and city, town or village"
                  testID="jobs-location"
                />
                <InputField label="Public city or district (optional)" value={locationLabel} onChangeText={setLocationLabel}
                  placeholder="Shown on Discover. Leave out street addresses." testID="jobs-public-location" />
                <Text style={styles.fieldLabel}>Visibility</Text>
                <View style={styles.roleRow}>
                  <Pressable
                    style={[styles.roleChip, visibility === "public" ? styles.roleChipSelected : null]}
                    onPress={() => {
                      latestDraftRef.current.visibility = "public";
                      setVisibility("public");
                    }}
                    testID="jobs-visibility-public"
                    accessibilityRole="radio"
                    accessibilityLabel="Make job visible to everyone"
                    accessibilityState={{ selected: visibility === "public" }}
                  >
                    <Text
                      style={[
                        styles.roleChipLabel,
                        visibility === "public" ? styles.roleChipLabelSelected : null
                      ]}
                    >
                      Public
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.roleChip,
                      visibility === "connections_only" ? styles.roleChipSelected : null
                    ]}
                    onPress={() => {
                      latestDraftRef.current.visibility = "connections_only";
                      setVisibility("connections_only");
                    }}
                    testID="jobs-visibility-connections"
                    accessibilityRole="radio"
                    accessibilityLabel="Make job visible to connections only"
                    accessibilityState={{ selected: visibility === "connections_only" }}
                  >
                    <Text
                      style={[
                        styles.roleChipLabel,
                        visibility === "connections_only" ? styles.roleChipLabelSelected : null
                      ]}
                    >
                      Connections only
                    </Text>
                  </Pressable>
                </View>
                <Text style={styles.cardBodyMuted}>
                  {visibility === "public" ? "Members can find this job." : "Only accepted connections can find this job."}
                </Text>
                <AppButton
                  label={submitting ? "Posting..." : "Post job"}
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
            <SectionCard title="Find open jobs">
              <InputField label="Keywords" value={filterDraft.q} onChangeText={q => setFilterDraft({ ...filterDraft, q })} testID="jobs-filter-keywords" />
              <InputField label="Trade" value={filterDraft.category} onChangeText={category => setFilterDraft({ ...filterDraft, category })} testID="jobs-filter-trade" />
              <InputField label="City or district" value={filterDraft.area} onChangeText={area => setFilterDraft({ ...filterDraft, area })} testID="jobs-filter-area" />
              <Text style={styles.cardBodyMuted}>Leave the city blank to search across India.</Text>
              {recommendedAvailable && <>
                <Text style={styles.dataMeta}>Sort jobs</Text>
                <SegmentedButtons value={filters.sort ?? "newest"}
                  onValueChange={value => { Keyboard.dismiss(); setFilters(current => ({ ...current, sort: value === "recommended" ? "recommended" : "newest" })); }}
                  buttons={[{ value: "newest", label: "Newest" }, { value: "recommended", label: "Recommended" }]} />
              </>}
              <AppButton label="Find jobs" onPress={() => { Keyboard.dismiss(); setFilters({ ...filterDraft, sort: filters.sort }); }} testID="jobs-filter-submit" />
            </SectionCard>
          )}
          <View style={styles.stackSmall}>
            {showDiscoverSection && !loading && !error && partial && <Text style={styles.cardBodyMuted}>Some jobs couldn’t load. Tap Find jobs to try again.</Text>}
            {loading && <Text style={styles.cardBodyMuted}>Loading jobs…</Text>}
            {!loading && !error && !nextCursor && !entries.length && <Text style={styles.cardBodyMuted}>{
              showDiscoverSection ? "No matching jobs. Try another trade or city, or clear the filters." :
              section === "applications" ? "No applications yet." : showPostedSection ? "You have not posted any jobs yet." : "No assigned jobs."
            }</Text>}
            {entries.map(({ id, job, applicantCount, applicationStatus, submittedAt }) => (
              <CardSurface key={id} variant="record" testID={`jobs-inventory-${id}`}>
                <Text style={styles.dataTitle}>{job?.title ?? "Job unavailable"}</Text>
                {job && <>
                  <Text style={styles.dataMeta}>{[job.category, job.locationLabel].filter(Boolean).join(" · ")}</Text>
                  <Text style={styles.dataMeta}>{job.visibility === "connections_only" ? "Connections only" : "Public"} · {formatDate(job.createdAt)}</Text>
                  {showDiscoverSection && filters.sort === "recommended" && job.reason && <Text style={styles.dataMeta}>{job.reason}</Text>}
                  <StatusLabel label={job.status.replaceAll("_", " ")} />
                </>}
                {showPostedSection && <Text style={styles.dataMeta}>{applicantCount == null ? "Applicant count unavailable. Refresh jobs to retry." : `Applicants: ${applicantCount}`}</Text>}
                {applicationStatus && <Text style={styles.dataMeta}>
                  {applicationStatus === "cancelled" ? "Job cancelled" :
                    `Application ${applicationStatus === "applied" ? "submitted" : applicationStatus}`}
                  {submittedAt ? ` · ${formatDate(submittedAt)}` : ""}
                </Text>}
                {applicationStatus === "applied" && <>
                  <Text style={styles.dataMeta}>Withdrawal is final for this job.</Text>
                  <AppButton label="Withdraw application" disabled={loading || !!jobActionLoadingId} onPress={() => void onWithdraw(id)} />
                </>}
                {job && <AppButton label={showPostedSection ? "Manage job" : "View job details"} variant="secondary"
                  testID={`jobs-${showPostedSection ? "manage" : "details"}-${job.id}`} onPress={() => { position.remember(); resumeDepth.current = pages.current; onOpenJob(job.id); }} />}
                {job && !showPostedSection && <SafetyActions {...safety} subjectType="job" subjectId={job.id} label="Report job" />}
              </CardSurface>
            ))}
          </View>
        </>
      ) : null}

      {focusedJobId && loading && !focusedJob ? <Text style={styles.cardBodyMuted}>Loading job details…</Text> : null}
      {focusedJob ? renderJobDetail(focusedJob) : null}
      {showDiscoverSection && !focusedJobId && filters.sort === "recommended" && !nextCursor && !loading && !error && (
        <AppButton variant="secondary" label="Browse all by newest" onPress={() => setFilters(current => ({ ...current, sort: "newest" }))} />
      )}
      {nextCursor ? (
        <AppButton
          label={loading ? "Loading jobs" : error ? "Retry loading more jobs" : "Load more jobs"}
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
