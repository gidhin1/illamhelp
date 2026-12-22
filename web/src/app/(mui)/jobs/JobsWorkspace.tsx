"use client";

import { refreshAlertCount } from "@/lib/use-alerts";

import { readListPages, type JobCard, type JobListSection, type JobListEntry, type JobFilters, applicationMessageHint, formatUiError, jobPostConfirmation, needsPageRestart, validateApplicationMessage } from "@illamhelp/shared-types";

import { Dialog } from "@illamhelp/ui-web/dialog";

import { rememberList, returningList, restoreListPosition } from "@/lib/list-return";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { MediaPreviewGrid } from "@/components/media/MediaPreviewGrid";
import { PageShell } from "@/components/PageShell";
import { SafetyActions } from "@/components/SafetyActions";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import {
  applyToJob,
  createJob,
  formatDate,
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

function jobPrivacyLabel(job: Pick<JobRecord, "visibility">): string {
  return job.visibility === "connections_only" ? "Connections only" : "Public";
}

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
      if (!cancelled) setError(formatUiError(requestError, "Couldn’t load approved job media. Close and try again."));
    });
    return () => { cancelled = true; };
  }, [accessToken, jobId]);

  if (error) return <Banner tone="error">{error}</Banner>;
  if (!items) return <p className="muted-text" role="status">Loading approved media…</p>;
  return <MediaPreviewGrid reportable={reportable} items={items} emptyText="No approved job media yet." testId={`job-media-${jobId}`} />;
}

export function JobsWorkspace({
  section = "discover"
}: {
  section?: JobListSection;
}): JSX.Element {
  const { user } = useSession();
  return <MemberJobs key={section + (user?.publicUserId ?? "")} section={section} />;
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
      if (generation === listGeneration.current) setListError(formatUiError(requestError, "Couldn’t load jobs. Refresh the list to try again."));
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
      setListError(formatUiError(requestError, "Couldn’t load more jobs. Try again."));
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

  const headerCopy = useMemo(() => {
    if (section === "applications") return { title: "My applications", subtitle: "Track your applications and open the jobs you can still view." };
    if (section === "posted") {
      return {
        title: "Jobs posted by me",
        subtitle: "Post jobs, review applicants, and manage your bookings."
      };
    }
    if (section === "assigned") {
      return {
        title: "Jobs assigned to me",
        subtitle: "Track your assigned jobs, progress, and payment status."
      };
    }
    return {
      title: "Discover jobs",
      subtitle: "Browse public jobs and jobs from your connections."
    };
  }, [section]);

  const sectionLinks = useMemo(
    () => [
      {
        key: "discover" as const,
        label: "Discover",
        href: "/jobs/discover"
      },
      {
        key: "posted" as const,
        label: "Posted by me",
        href: "/jobs/posted"
      },
      {
        key: "assigned" as const,
        label: "Assigned to me",
        href: "/jobs/assigned"
      },
      { key: "applications", label: "My applications", href: "/jobs/applications" }
    ],
    []
  );

  useEffect(() => {
    if (section !== "posted" || !accessToken || listLoading || window.location.hash !== "#post-new-job") return;
    const frame = requestAnimationFrame(() => document.getElementById("post-new-job")?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [section, accessToken, listLoading]);

  const onCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken || createLoading) return;
    setCreateLoading(true);
    setCreateError(null);
    setPostedJob(null);
    try {
      const created = await createJob(form, accessToken);
      setPostedJob(created);
      setForm(initialCreateJobForm);
      // A list request started before the write can still return the old list.
      void loadJobs();
    } catch (requestError) {
      setCreateError(formatUiError(requestError, "Couldn’t confirm the job post. Check your posted jobs before trying again."));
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
      void loadJobs();
      setJobActionSuccess("Application submitted.");
      setApplyingJob(null);
      setApplicationMessage("");
    } catch (requestError) {
      setApplicationError(
        formatUiError(requestError, "Couldn’t send your application. Check that the job is still open and try again.")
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
      setJobActionSuccess("Application withdrawn.");
      invalidateList();
      await loadJobs();
    } catch (error) {
      if (error instanceof ApiRequestError && [403, 404, 409].includes(error.statusCode)) {
        invalidateList();
        refreshAlertCount();
        await loadJobs();
        setJobActionError("This application changed. Check its latest status in My applications.");
        return;
      }
      setJobActionError(formatUiError(error, "Couldn’t withdraw your application. Refresh and try again."));
    } finally {
      setJobActionLoadingId(null);
    }
  };

  const renderJobs = (items: JobListEntry[]): JSX.Element => (
    <div className="job-record-list">
      {items.map(({ id, job, applicantCount, applicationStatus, submittedAt }) => {
        const mediaOpen = openMediaJobId === job?.id;
        const application = applicationStatus && (
          <div className="stack">
            <p>{applicationStatus === "cancelled" ? "Job cancelled" : `Application ${applicationStatus === "applied" ? "submitted" : applicationStatus}`}{submittedAt ? ` · ${formatDate(submittedAt)}` : ""}</p>
            {applicationStatus === "applied" && (
              <div><p className="field-hint">Withdrawal is final for this job.</p>
                <Button variant="secondary" disabled={!!jobActionLoadingId} onClick={() => void onWithdraw(id)}>Withdraw application</Button>
              </div>
            )}
          </div>
        );
        if (!job) return <Card as="article" variant="record" key={id}><h3>Job unavailable</h3>{application}</Card>;
        return (
          <Card as="article" className="job-record stack" id={`job-row-${id}`} key={id} variant="record">
            <div className="card-record-heading">
              <h3><Link onNavigate={() => remember(id, job.id)} href={`/jobs/${job.id}`} className="job-story-title">{job.title}</Link></h3>
              <StatusLabel tone={jobStatusTone(job.status)}>{job.status.replaceAll("_", " ")}</StatusLabel>
            </div>
            <p className="job-story-meta">{[job.category, job.locationLabel, formatDate(job.createdAt).split(",")[0]].filter(Boolean).join(" · ")}</p>
            {section === "discover" && job.reason && filters.sort === "recommended" && <p className="job-story-meta">{job.reason}</p>}
            <span>Visibility: {jobPrivacyLabel(job)}</span>
            {section === "posted" && <p>{applicantCount == null ? "Applicant count unavailable. Refresh jobs to retry." : `Applicants: ${applicantCount}`}</p>}
            {application}
            <div className="job-story-actions">
              {section !== "posted" && <SafetyActions subjectType="job" subjectId={job.id} label="job" />}
              {section === "posted"
                ? <Button variant="ghost" onClick={() => { remember(id, job.id); router.push(`/jobs/${job.id}`); }}>Manage job</Button>
                : <Link className="button ghost" onNavigate={() => remember(id, job.id)} href={`/jobs/${job.id}`}>View details</Link>}
              {section === "discover" && <Button disabled={!!jobActionLoadingId} onClick={() => { setApplyingJob(job); setApplicationMessage(""); setApplicationError(null); }}>Apply for job</Button>}
            </div>
            {accessToken ? (
              <div>
                <Button variant="ghost" type="button" aria-expanded={mediaOpen} onClick={() => setOpenMediaJobId(mediaOpen ? null : job.id)}>
                  {mediaOpen ? "Hide approved media" : "View approved media"}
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
    <PageShell>
      <section className="section">
        <div className="container stack">
          <SectionHeader
            eyebrow="Jobs"
            title={headerCopy.title}
            subtitle={headerCopy.subtitle}
            actions={signedIn ? (
              <Button type="button" variant="ghost" onClick={() => void loadJobs()}>
                Refresh jobs
              </Button>
            ) : null}
          />
          {signedIn ? (
            <nav
              aria-label="Job workspace sections"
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
                      padding: "0 18px",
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
          <RequireSession>
            <div className="stack">
              {section === "posted" ? (
                <section className="media-section-stack" aria-labelledby="posted-jobs-heading">
                  <div className="media-section-title">
                    <div>
                      <p className="surface-label">Your job posts</p>
                      <h2 id="posted-jobs-heading">Jobs posted by me</h2>
                    </div>
                    <a className="button ghost" href="#post-new-job">Create job</a>
                  </div>
                  {jobs.length > 0 ? (
                    renderJobs(jobs)
                  ) : !listLoading && !listError ? (
                    <ActionEmptyState
                      title="No jobs posted"
                      body="Post a job and choose who can view it."
                      action={<a className="button ghost" href="#post-new-job">Create job</a>}
                    />
                  ) : null}
                </section>
              ) : null}

              {section === "posted" ? (
                <Card variant="action" className="media-composer-card stack" id="post-new-job">
                  <div className="media-section-title">
                    <div>
                      <p className="surface-label">Job details</p>
                      <h2>Post a new job</h2>
                    </div>
                    <StatusLabel tone="info">{form.visibility === "public" ? "Public" : "Connections only"}</StatusLabel>
                  </div>
                  {createError ? <Banner tone="error">{createError}</Banner> : null}
                  {postedJob && confirmation ? (
                    <div className="stack">
                      <Banner tone="success">{confirmation.message}</Banner>
                      <p>{postedJob.title} · {jobPrivacyLabel(postedJob)}</p>
                      <div><Link className="button secondary" href={`/jobs/${postedJob.id}${postedJob.status === "posted" ? "#job-applicants" : ""}`}>{confirmation.action}</Link></div>
                    </div>
                  ) : null}
                  <form className="grid two" onSubmit={onCreate}>
                    <Field label="Category" hint="e.g. plumber, electrician">
                      <TextInput
                        value={form.category}
                        onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
                        required
                      />
                    </Field>
                    <Field label="Location" hint="Enter your area and city, town or village.">
                      <TextInput
                        value={form.locationText}
                        onChange={(e) => setForm((prev) => ({ ...prev, locationText: e.target.value }))}
                        required
                      />
                    </Field>
                    <Field label="Public city or district (optional)" hint="Shown on Discover. Leave out street addresses.">
                      <TextInput maxLength={160} value={form.locationLabel} onChange={(e) => setForm(prev => ({ ...prev, locationLabel: e.target.value }))} />
                    </Field>
                    <Field label="Title" hint="e.g. Fix a leaking kitchen tap">
                      <TextInput
                        value={form.title}
                        onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                        required
                      />
                    </Field>
                    <Field label="Description" hint="Describe the work you need done.">
                      <TextArea
                        value={form.description}
                        onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                        required minLength={10}
                      />
                    </Field>
                    <Field label="Visibility" hint="Public jobs can be found by members. Connections-only jobs are limited to your accepted connections.">
                      <SelectInput
                        value={form.visibility}
                        onChange={(e) => setForm((prev) => ({ ...prev, visibility: e.target.value as "public" | "connections_only" }))}
                      >
                        <option value="public">Public</option>
                        <option value="connections_only">Connections only</option>
                      </SelectInput>
                    </Field>
                    <div style={{ display: "flex", alignItems: "flex-end" }}>
                      <Button type="submit" disabled={createLoading}>
                        {createLoading ? "Posting job" : "Post job"}
                      </Button>
                    </div>
                  </form>
                </Card>
              ) : null}

              {listError ? <Banner tone="error">{listError}</Banner> : null}
              {jobActionError ? <Banner tone="error">{jobActionError}</Banner> : null}
              {jobActionSuccess ? <Banner tone="success">{jobActionSuccess}</Banner> : null}
              {listLoading ? <JobsLoadingSkeleton label={`Loading ${headerCopy.title.toLowerCase()}`} /> : null}

              {section === "discover" && (
                <form className="grid two" onSubmit={event => { event.preventDefault(); setFilters({ ...draft, sort: filters.sort }); }}>
                  <Field label="Keywords"><TextInput value={draft.q} onChange={e => setDraft({ ...draft, q: e.target.value })} /></Field>
                  <Field label="Trade"><TextInput value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })} /></Field>
                  <Field label="City or district" hint="Leave blank to search across India."><TextInput value={draft.area} onChange={e => setDraft({ ...draft, area: e.target.value })} /></Field>
                  {recommendedAvailable && <Field label="Sort jobs">
                    <SelectInput value={filters.sort ?? "newest"} onChange={event =>
                      setFilters(current => ({ ...current, sort: event.target.value === "recommended" ? "recommended" : "newest" }))}>
                      <option value="newest">Newest</option>
                      <option value="recommended">Recommended</option>
                    </SelectInput>
                  </Field>}
                  <div><Button type="submit">Find jobs</Button></div>
                </form>
              )}
              {section === "discover" && partial && <Banner tone="info">Some jobs couldn’t load. Select Find jobs to try again.</Banner>}
              {section !== "posted" && (jobs.length ? renderJobs(jobs) : !nextCursor && !listLoading && !listError && (
                <ActionEmptyState title={section === "applications" ? "No applications yet" : section === "assigned" ? "No assigned jobs" : "No matching jobs"}
                  body={section === "discover" ? "Try a different trade or city, or clear the filters to browse all open jobs." : "Find open work on Discover."} />
              ))}
              {section === "discover" && filters.sort === "recommended" && !nextCursor && !listLoading && !listError && (
                <div><Button variant="secondary" onClick={() => setFilters(current => ({ ...current, sort: "newest" }))}>Browse all by newest</Button></div>
              )}
              {nextCursor ? (
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <Button type="button" variant="secondary" disabled={listLoading} onClick={() => void loadMoreJobs()}>
                    {listLoading ? "Loading jobs" : listError ? "Retry loading more jobs" : "Load more jobs"}
                  </Button>
                </div>
              ) : null}

              {applyingJob ? (
                <Dialog open onClose={() => { if (!jobActionLoadingId) setApplyingJob(null); }} titleId="application-dialog-title">
                  <h2 id="application-dialog-title">Apply for {applyingJob.title}</h2>
                  <form className="stack" onSubmit={(event) => {
                    event.preventDefault();
                    void onApply(applyingJob.id, applicationMessage);
                  }}>
                    <Field label="Message to the job poster (optional)" hint={applicationMessageHint} error={applicationError ?? undefined}>
                      <TextArea
                        autoFocus
                        value={applicationMessage}
                        readOnly={jobActionLoadingId === applyingJob.id}
                        onChange={(event) => { setApplicationMessage(event.target.value); setApplicationError(null); }}
                      />
                    </Field>
                    <div className="job-mobile-actions">
                      <Button type="submit" disabled={jobActionLoadingId === applyingJob.id}>
                        {jobActionLoadingId === applyingJob.id ? "Submitting..." : "Submit application"}
                      </Button>
                      <Button type="button" variant="secondary" disabled={!!jobActionLoadingId} onClick={() => setApplyingJob(null)}>Cancel</Button>
                    </div>
                  </form>
                </Dialog>
              ) : null}
            </div>
          </RequireSession>
        </div>
      </section>
    </PageShell>
  );
}
