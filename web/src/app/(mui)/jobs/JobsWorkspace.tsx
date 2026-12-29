"use client";

import { jobPostError } from "@illamhelp/shared-types/job-post";
import { jobCommon } from "@illamhelp/shared-types/messages/jobCommon";
import { jobDetails } from "@illamhelp/shared-types/messages/jobDetails";
import { jobLists } from "@illamhelp/shared-types/messages/jobLists";
import { navigation } from "@illamhelp/shared-types/messages/navigation";
import {
  applicationOutcome,
  applyForTitle,
  formatJobDate,
  jobApplicantCount,
  jobError,
  jobRecommendation,
  jobStatusLabel,
  jobVisibilityLabel,
  safeJobText
} from "@illamhelp/shared-types/job-copy";
import { RequireJobMessages } from "@/components/session/RequireJobMessages";
import { refreshAlertCount } from "@/lib/use-alerts";

import { readListPages, type JobCard, type JobListSection, type JobListEntry, type JobFilters, applicationMessageHint, jobPostConfirmation, needsPageRestart, validateApplicationMessage } from "@illamhelp/shared-types";

import { Dialog } from "@illamhelp/ui-web/dialog";

import { rememberList, returningList, restoreListPosition } from "@/lib/list-return";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { MediaPreviewGrid } from "@/components/media/MediaPreviewGrid";
import { PageShell } from "@/components/PageShell";
import { SafetyActions } from "@/components/SafetyActions";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import {
  applyToJob,
  createJob,
  ApiRequestError,
  JobRecord,
  listJobMediaPage,
  listJobInventory,
  PublicMediaAssetRecord,
  withdrawJobApplication
} from "@/lib/api";
import {
  Banner,
  Button,
  Card,
  Field,
  SectionHeader,
  Skeleton,
  SelectInput,
  StatusLabel,
  TextArea,
  TextInput
} from "@/components/ui/primitives";

interface CreateJobFormState {
  category: string;
  title: string;
  description: string;
  locationText: string;
  locationLabel: string;
  visibility: "public" | "connections_only";
}

const initialCreateJobForm: CreateJobFormState = {
  category: "",
  title: "",
  description: "",
  locationText: "",
  locationLabel: "",
  visibility: "public"
};

function jobStatusTone(status: JobRecord["status"]): "info" | "success" | "warning" | "neutral" {
  if (status === "posted") return "info";
  if (status === "accepted" || status === "completed") return "success";
  if (status === "cancelled") return "warning";
  return "neutral";
}

function JobsLoadingSkeleton({ label }: { label: string }): JSX.Element {
  return (
    <div className="job-loading-list" aria-busy="true" aria-label={label}>
      {[0, 1, 2].map((item) => (
        <Card soft variant="record" className="job-loading-row" key={item}>
          <Skeleton lines={3} />
        </Card>
      ))}
    </div>
  );
}

function ActionEmptyState({
  title,
  body,
  action
}: {
  title: string;
  body: string;
  action?: JSX.Element;
}): JSX.Element {
  return (
    <Card soft variant="action" className="stack">
      <h3>{title}</h3>
      <p className="muted-text">{body}</p>
      {action}
    </Card>
  );
}

function ApprovedJobMedia({ jobId, accessToken, reportable }: { jobId: string; accessToken: string; reportable: boolean }): JSX.Element {
  const [items, setItems] = useState<PublicMediaAssetRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listJobMediaPage(jobId, accessToken).then((page) => {
      if (!cancelled) {
        setItems(page.items.filter((asset) => asset.purpose === "job"));
        setError(null);
      }
    }).catch((requestError) => {
      if (!cancelled) setError(jobError(requestError, jobLists.mediaError));
    });
    return () => { cancelled = true; };
  }, [accessToken, jobId]);

  if (error) return <Banner tone="error">{error}</Banner>;
  if (!items) return <p className="muted-text" role="status">{jobLists.loadingMedia}</p>;
  return <MediaPreviewGrid reportable={reportable} items={items} emptyText={jobLists.noMedia} testId={`job-media-${jobId}`} />;
}

function sectionHeading(section: JobListSection) {
  switch (section) {
    case "applications": return { title: navigation.myApplications, subtitle: jobLists.applicationsIntro };
    case "posted": return { title: jobLists.postedTitle, subtitle: jobLists.postedIntro };
    case "assigned": return { title: jobLists.assignedTitle, subtitle: jobLists.assignedIntro };
    case "discover": return { title: jobLists.discoverTitle, subtitle: jobLists.discoverIntro };
  }
}

export function JobsWorkspace({
  section = "discover"
}: {
  section?: JobListSection;
}): JSX.Element {
  const { user, loading } = useSession();
  return (
    <PageShell>
      <section className="section">
        <div className="container stack" style={{ overflowWrap: "anywhere" }}>
          {(loading || !user) && <SectionHeader eyebrow={navigation.jobs} {...sectionHeading(section)} />}
          <RequireSession>
            <RequireJobMessages>
              <MemberJobs key={section + (user?.publicUserId ?? "")} section={section} />
            </RequireJobMessages>
          </RequireSession>
        </div>
      </section>
    </PageShell>
  );
}

function MemberJobs({ section }: { section: JobListSection }) {
  const { accessToken, user } = useSession();
  const liveToken = useRef(accessToken);
  useLayoutEffect(() => { liveToken.current = accessToken; }, [accessToken]);
  const signedIn = Boolean(accessToken);
  const [mark] = useState(() => returningList(user?.publicUserId));
  const saved = mark?.state.kind === "jobs" ? mark.state : undefined;
  const initialDepth = useRef(saved?.pages ?? 1);
  const pages = useRef(1);
  const restore = useRef(mark);
  const pending = useRef<AbortController | null>(null);
  const router = useRouter();
  const [jobs, setJobs] = useState<JobListEntry[]>([]);
  const [draft, setDraft] = useState(saved?.draft ?? { q: "", category: "", area: "" });
  const [filters, setFilters] = useState<JobFilters>(saved?.filters ?? {});
  const [openMediaJobId, setOpenMediaJobId] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [recommendedAvailable, setRecommendedAvailable] = useState(false);
  const [partial, setPartial] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const listGeneration = useRef(0);
  const [listError, setListError] = useState<string | null>(null);

  const [form, setForm] = useState<CreateJobFormState>(initialCreateJobForm);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [postedJob, setPostedJob] = useState<JobRecord | null>(null);
  const confirmation = postedJob && jobPostConfirmation(postedJob.status);

  const [jobActionLoadingId, setJobActionLoadingId] = useState<string | null>(null);
  const [jobActionError, setJobActionError] = useState<string | null>(null);
  const [jobActionSuccess, setJobActionSuccess] = useState<string | null>(null);
  const [applyingJob, setApplyingJob] = useState<JobCard | null>(null);
  const [applicationMessage, setApplicationMessage] = useState("");
  const [applicationError, setApplicationError] = useState<string | null>(null);

  const loadJobs = useCallback(async (): Promise<void> => {
    if (!signedIn || !liveToken.current || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const generation = ++listGeneration.current;
    setListLoading(true);
    setListError(null);
    try {
      const jobsResult = await readListPages(
        cursor => listJobInventory(section, liveToken.current!, filters, cursor, controller.signal),
        initialDepth.current, (row: JobListEntry) => row.id, controller.signal);
      if (generation !== listGeneration.current) return;
      initialDepth.current = 1;
      pages.current = jobsResult.pages;
      setRecommendedAvailable(Boolean(jobsResult.recommendedAvailable));
      setPartial(Boolean(jobsResult.partial));
      setJobs(jobsResult.items);
      setNextCursor(jobsResult.nextCursor);
    } catch (requestError) {
      if (generation === listGeneration.current) setListError(jobError(requestError, jobLists.loadError));
    } finally {
      if (generation === listGeneration.current) { pending.current = null; setListLoading(false); }
    }
  }, [signedIn, section, filters]);

  const loadMoreJobs = async (): Promise<void> => {
    if (!accessToken || !nextCursor || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const generation = ++listGeneration.current;
    setListLoading(true);
    setListError(null);
    try {
      const result = await listJobInventory(section, accessToken, filters, nextCursor, controller.signal);
      if (generation !== listGeneration.current) return;
      pages.current++;
      setJobs((previous) => [...previous, ...result.items]);
      setPartial(Boolean(result.partial));
      setNextCursor(result.nextCursor);
    } catch (requestError) {
      if (generation !== listGeneration.current) return;
      if (needsPageRestart(requestError)) {
        setJobs([]);
        setNextCursor(null);
        setPartial(false);
      }
      setListError(jobError(requestError, jobLists.moreError));
    } finally {
      if (generation === listGeneration.current) { pending.current = null; setListLoading(false); }
    }
  };

  const invalidateList = useCallback(() => { listGeneration.current++; pending.current?.abort(); pending.current = null; }, []);

  useEffect(() => {
    setJobs([]);
    setPartial(false);
    setNextCursor(null);
    void loadJobs();
    return invalidateList;
  }, [invalidateList, loadJobs]);

  useEffect(() => {
    if (!restore.current || listLoading || listError || !accessToken) return;
    const frame = requestAnimationFrame(() => {
      if (restore.current) restoreListPosition(restore.current);
      restore.current = undefined;
    });
    return () => cancelAnimationFrame(frame);
  }, [accessToken, listLoading, listError]);

  useEffect(() => {
    if (section === "discover") return;
    const refresh = () => {
      if (document.visibilityState !== "visible" || pending.current) return;
      initialDepth.current = pages.current;
      void loadJobs();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [section, loadJobs]);

  const remember = (id: string, jobId: string) => {
    if (user) rememberList(user.publicUserId, `/jobs/${jobId}`, `job-row-${id}`,
      { kind: "jobs", filters, draft, pages: pages.current });
  };

  const sectionLinks = [
    { key: "discover", label: navigation.discover, href: "/jobs/discover" },
    { key: "posted", label: navigation.postedByMe, href: "/jobs/posted" },
    { key: "assigned", label: navigation.assignedToMe, href: "/jobs/assigned" },
    { key: "applications", label: navigation.myApplications, href: "/jobs/applications" }
  ];

  useEffect(() => {
    if (section !== "posted" || !accessToken || listLoading || window.location.hash !== "#post-new-job") return;
    const frame = requestAnimationFrame(() => document.getElementById("post-new-job")?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [section, accessToken, listLoading]);

  const onCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken || createLoading) return;
    const validationError = jobPostError(form);
    setCreateError(validationError);
    setPostedJob(null);
    if (validationError) return;
    setCreateLoading(true);
    try {
      const created = await createJob(form, accessToken);
      setPostedJob(created);
      setForm(initialCreateJobForm);
      // A list request started before the write can still return the old list.
      invalidateList();
      void loadJobs();
    } catch (requestError) {
      setCreateError(jobError(requestError, jobCommon.postUnconfirmed));
    } finally {
      setCreateLoading(false);
    }
  };

  const onApply = async (jobId: string, message: string): Promise<void> => {
    if (!accessToken || jobActionLoadingId) return;
    const validationError = validateApplicationMessage(message);
    setApplicationError(validationError);
    if (validationError) return;
    setJobActionLoadingId(jobId);
    setJobActionError(null);
    setJobActionSuccess(null);
    try {
      await applyToJob(
        jobId,
        { message: message.trim() || undefined },
        accessToken
      );
      invalidateList();
      void loadJobs();
      setJobActionSuccess(jobCommon.submitted);
      setApplyingJob(null);
      setApplicationMessage("");
    } catch (requestError) {
      setApplicationError(
        jobError(requestError, jobCommon.applyError)
      );
    } finally {
      setJobActionLoadingId(null);
    }
  };

  const onWithdraw = async (id: string): Promise<void> => {
    if (!accessToken || jobActionLoadingId) return;
    setJobActionLoadingId(id);
    setJobActionError(null);
    try {
      await withdrawJobApplication(id, accessToken);
      setJobActionSuccess(jobCommon.withdrawn);
      invalidateList();
      await loadJobs();
    } catch (error) {
      if (error instanceof ApiRequestError && [403, 404, 409].includes(error.statusCode)) {
        invalidateList();
        refreshAlertCount();
        await loadJobs();
        setJobActionError(jobCommon.applicationChanged);
        return;
      }
      setJobActionError(jobError(error, jobCommon.withdrawError));
    } finally {
      setJobActionLoadingId(null);
    }
  };

  const renderJobs = (items: JobListEntry[]): JSX.Element => (
    <div className="job-record-list">
      {items.map(({ id, job, applicantCount, applicationStatus, submittedAt }) => {
        const mediaOpen = openMediaJobId === job?.id;
        const reason = section === "discover" && filters.sort === "recommended" && job?.reason
          ? jobRecommendation(job.reason) : null;
        const application = applicationStatus && (
          <div className="stack">
            <p>{applicationOutcome(applicationStatus)}{submittedAt && <> · <bdi>{formatJobDate(submittedAt)}</bdi></>}</p>
            {applicationStatus === "applied" && (
              <div><p className="field-hint">{jobCommon.withdrawalFinal}</p>
                <Button variant="secondary" disabled={!!jobActionLoadingId} onClick={() => void onWithdraw(id)}>{jobCommon.withdraw}</Button>
              </div>
            )}
          </div>
        );
        if (!job) return <Card as="article" variant="record" key={id}><h3>{jobLists.unavailable}</h3>{application}</Card>;
        return (
          <Card as="article" className="job-record stack" id={`job-row-${id}`} key={id} variant="record">
            <div className="card-record-heading">
              <h3><Link onNavigate={() => remember(id, job.id)} href={`/jobs/${job.id}`} className="job-story-title"><bdi>{safeJobText(job.title)}</bdi></Link></h3>
              <StatusLabel tone={jobStatusTone(job.status)}>{jobStatusLabel(job.status)}</StatusLabel>
            </div>
            <p className="job-story-meta"><bdi>{safeJobText(job.category)}</bdi>{job.locationLabel && <> · <bdi>{safeJobText(job.locationLabel)}</bdi></>} · <bdi>{formatJobDate(job.createdAt, true)}</bdi></p>
            {reason && <p className="job-story-meta">{reason}</p>}
            <span>{jobCommon.visibility({ visibility: jobVisibilityLabel(job.visibility) })}</span>
            {section === "posted" && <p>{jobApplicantCount(applicantCount)}</p>}
            {application}
            <div className="job-story-actions">
              {section !== "posted" && <SafetyActions subjectType="job" subjectId={job.id} reportLabel={jobCommon.reportJob} />}
              {section === "posted"
                ? <Button variant="ghost" onClick={() => { remember(id, job.id); router.push(`/jobs/${job.id}`); }}>{jobLists.manage}</Button>
                : <Link className="button ghost" onNavigate={() => remember(id, job.id)} href={`/jobs/${job.id}`}>{jobLists.view}</Link>}
              {section === "discover" && <Button disabled={!!jobActionLoadingId} onClick={() => { setApplyingJob(job); setApplicationMessage(""); setApplicationError(null); }}>{jobCommon.applyJob}</Button>}
            </div>
            {accessToken ? (
              <div>
                <Button variant="ghost" type="button" aria-expanded={mediaOpen} onClick={() => setOpenMediaJobId(mediaOpen ? null : job.id)}>
                  {mediaOpen ? jobLists.hideMedia : jobLists.showMedia}
                </Button>
                {mediaOpen ? <ApprovedJobMedia key={job.id} jobId={job.id} accessToken={accessToken} reportable={section !== "posted"} /> : null}
              </div>
            ) : null}
          </Card>
        );
      })}
    </div>
  );

  return (
    <>
      <SectionHeader
        eyebrow={navigation.jobs}
        {...sectionHeading(section)}
        actions={signedIn ? (
          <Button type="button" variant="ghost" onClick={() => void loadJobs()}>
            {jobLists.refresh}
          </Button>
        ) : null}
      />
      {signedIn ? (
        <nav
          aria-label={jobLists.sections}
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "12px"
          }}
        >
          {sectionLinks.map((item) => {
            const active = item.key === section;
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={active ? "page" : undefined}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  minHeight: "44px",
                  minWidth: 0,
                  maxWidth: "100%",
                  textAlign: "center",
                  overflowWrap: "anywhere",
                  padding: "6px 18px",
                  borderRadius: "999px",
                  border: `1px solid ${active ? "var(--brand)" : "var(--line)"}`,
                  background: active ? "var(--surface-2)" : "var(--surface)",
                  color: active ? "var(--brand-text)" : "var(--ink)",
                  fontWeight: active ? 700 : 600,
                  textDecoration: "none"
                }}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      ) : null}
      <div className="stack">
        {section === "posted" ? (
          <section className="media-section-stack" aria-labelledby="posted-jobs-heading">
            <div className="media-section-title">
              <div>
                <p className="surface-label">{jobLists.yourPosts}</p>
                <h2 id="posted-jobs-heading">{jobLists.postedTitle}</h2>
              </div>
              <a className="button ghost" href="#post-new-job">{jobLists.create}</a>
            </div>
            {jobs.length > 0 ? (
              renderJobs(jobs)
            ) : !listLoading && !listError ? (
              <ActionEmptyState
                title={jobLists.noPosted}
                body={jobLists.noPostedHint}
                action={<a className="button ghost" href="#post-new-job">{jobLists.create}</a>}
              />
            ) : null}
          </section>
        ) : null}

        {section === "posted" ? (
          <Card variant="action" className="media-composer-card stack" id="post-new-job">
            <div className="media-section-title">
              <div>
                <p className="surface-label">{jobDetails.title}</p>
                <h2>{jobLists.postTitle}</h2>
              </div>
              <StatusLabel tone="info">{jobVisibilityLabel(form.visibility)}</StatusLabel>
            </div>
            {createError ? <Banner tone="error">{createError}</Banner> : null}
            {postedJob && confirmation ? (
              <div className="stack">
                <Banner tone="success">{confirmation.message}</Banner>
                <p><bdi>{safeJobText(postedJob.title)}</bdi> · {jobVisibilityLabel(postedJob.visibility)}</p>
                <div><Link className="button secondary" href={`/jobs/${postedJob.id}${postedJob.status === "posted" ? "#job-applicants" : ""}`}>{confirmation.action}</Link></div>
              </div>
            ) : null}
            <form className="grid two" noValidate onSubmit={onCreate}>
              <Field label={jobLists.category} hint={jobLists.categoryHint}>
                <TextInput
                  value={form.category}
                  onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
                  required
                />
              </Field>
              <Field label={jobLists.location} hint={jobLists.locationHint}>
                <TextInput
                  value={form.locationText}
                  onChange={(e) => setForm((prev) => ({ ...prev, locationText: e.target.value }))}
                  required
                />
              </Field>
              <Field label={jobLists.publicLocation} hint={jobLists.publicLocationHint}>
                <TextInput value={form.locationLabel} onChange={(e) => setForm(prev => ({ ...prev, locationLabel: e.target.value }))} />
              </Field>
              <Field label={jobLists.title} hint={jobLists.titleHint}>
                <TextInput
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  required
                />
              </Field>
              <Field label={jobLists.description} hint={jobLists.descriptionHint}>
                <TextArea
                  value={form.description}
                  onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                  required minLength={10}
                />
              </Field>
              <Field label={jobLists.visibility} hint={jobLists.visibilityHint}>
                <SelectInput
                  value={form.visibility}
                  onChange={(e) => setForm((prev) => ({ ...prev, visibility: e.target.value as "public" | "connections_only" }))}
                >
                  <option value="public">{jobVisibilityLabel("public")}</option>
                  <option value="connections_only">{jobVisibilityLabel("connections_only")}</option>
                </SelectInput>
              </Field>
              <div style={{ display: "flex", alignItems: "flex-end" }}>
                <Button type="submit" disabled={createLoading}>
                  {createLoading ? jobLists.posting : jobLists.post}
                </Button>
              </div>
            </form>
          </Card>
        ) : null}

        {listError ? <Banner tone="error">{listError}</Banner> : null}
        {jobActionError ? <Banner tone="error">{jobActionError}</Banner> : null}
        {jobActionSuccess ? <Banner tone="success">{jobActionSuccess}</Banner> : null}
        {listLoading ? <JobsLoadingSkeleton label={jobLists.loading} /> : null}

        {section === "discover" && (
          <form className="grid two" onSubmit={event => { event.preventDefault(); setFilters({ ...draft, sort: filters.sort }); }}>
            <Field label={jobLists.keywords}><TextInput value={draft.q} onChange={e => setDraft({ ...draft, q: e.target.value })} /></Field>
            <Field label={jobLists.trade}><TextInput value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })} /></Field>
            <Field label={jobLists.area} hint={jobLists.areaHint}><TextInput value={draft.area} onChange={e => setDraft({ ...draft, area: e.target.value })} /></Field>
            {recommendedAvailable && <Field label={jobLists.sort}>
              <SelectInput value={filters.sort ?? "newest"} onChange={event =>
                setFilters(current => ({ ...current, sort: event.target.value === "recommended" ? "recommended" : "newest" }))}>
                <option value="newest">{jobLists.newest}</option>
                <option value="recommended">{jobLists.recommended}</option>
              </SelectInput>
            </Field>}
            <div><Button type="submit">{jobLists.find}</Button></div>
          </form>
        )}
        {section === "discover" && partial && <Banner tone="info">{jobLists.partial}</Banner>}
        {section !== "posted" && (jobs.length ? renderJobs(jobs) : !nextCursor && !listLoading && !listError && (
          <ActionEmptyState title={section === "applications" ? jobLists.noApplications : section === "assigned" ? jobLists.noAssigned : jobLists.noMatches}
            body={section === "discover" ? jobLists.noMatchesHint : jobLists.emptyHint} />
        ))}
        {section === "discover" && filters.sort === "recommended" && !nextCursor && !listLoading && !listError && (
          <div><Button variant="secondary" onClick={() => setFilters(current => ({ ...current, sort: "newest" }))}>{jobLists.browseNewest}</Button></div>
        )}
        {nextCursor ? (
          <div style={{ display: "flex", justifyContent: "center" }}>
            <Button type="button" variant="secondary" disabled={listLoading} onClick={() => void loadMoreJobs()}>
              {listLoading ? jobLists.loading : listError ? jobLists.retryMore : jobLists.loadMore}
            </Button>
          </div>
        ) : null}

        {applyingJob ? (
          <Dialog open onClose={() => { if (!jobActionLoadingId) setApplyingJob(null); }} titleId="application-dialog-title">
            <h2 id="application-dialog-title" style={{ overflowWrap: "anywhere" }}>{applyForTitle(applyingJob.title)}</h2>
            <form className="stack" onSubmit={(event) => {
              event.preventDefault();
              void onApply(applyingJob.id, applicationMessage);
            }}>
              <p className="muted-text">{jobCommon.applicationVerification}</p>
              <Field label={jobCommon.applicationMessage} hint={applicationMessageHint} error={applicationError ?? undefined}>
                <TextArea
                  autoFocus
                  value={applicationMessage}
                  readOnly={jobActionLoadingId === applyingJob.id}
                  onChange={(event) => { setApplicationMessage(event.target.value); setApplicationError(null); }}
                />
              </Field>
              <div className="job-mobile-actions">
                <Button type="submit" disabled={jobActionLoadingId === applyingJob.id}>
                  {jobActionLoadingId === applyingJob.id ? jobCommon.submitting : jobCommon.submit}
                </Button>
                <Button type="button" variant="secondary" disabled={!!jobActionLoadingId} onClick={() => setApplyingJob(null)}>{jobCommon.cancel}</Button>
              </div>
            </form>
          </Dialog>
        ) : null}
      </div>
    </>
  );
}
