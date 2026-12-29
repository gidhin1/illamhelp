// Runs only in the dedicated generator pod. The imported modules are the application sources.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { verifyFixtureEmail } from './verify-email.mjs';
import legal from './legal.cjs';
const { CURRENT_LEGAL_VERSIONS } = legal;
import mediaClient from './media-client.cjs';
const { createMediaClient } = mediaClient;

const api = 'http://illamhelp-app-api:4000/api';
const store = 'http://illamhelp-minio:9000';
const trace = new AsyncLocalStorage();
async function trackedFetch(lane, url, options) {
  const span = {lane};
  trace.getStore()?.push(span);
  const start = performance.now();
  try {
    const response = await fetch(url, options);
    span.status = response.status;
    return response;
  } finally {
    span.headersMs = performance.now() - start;
  }
}
const media = createMediaClient({baseUrl: 'http://illamhelp-app-envoy:9091', fetchImpl: (url, options) =>
  trackedFetch('grpcWeb', url, {...options, signal: AbortSignal.timeout(6000)})});
const input = JSON.parse(readFileSync(0, 'utf8'));
const sessionFile = '/tmp/load-members.json';
const sessions = process.argv[2] === 'register' ? [] : JSON.parse(readFileSync(sessionFile, 'utf8'));
function saveSessions() {
  writeFileSync(sessionFile, JSON.stringify(sessions), {mode: 0o600});
}

async function request(path, token, body, timeoutMs = 6000) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = Math.floor(Date.now()/1000) + '.' + randomUUID();
  }
  const response = await trackedFetch(path.startsWith('/auth/') ? 'identity' : 'api', api + path, {method: body ? 'POST' : 'GET', headers,
    body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeoutMs)});
  const expected = path === '/auth/register' ? 202 : body ? 201 : 200;
  if (response.status !== expected) {
    await response.body?.cancel();
    throw Object.assign(new Error('Unexpected HTTP status'), {statusCode: response.status});
  }
  return response.json();
}

async function register() {
  for (let i = 0; i < input.members; i++) {
    const username = 'load_'+input.run+'_'+i;
    const password = randomBytes(24).toString('hex') + 'A1z';
    const email = username + '@example.test';
    const receipt = await request('/auth/register', null, {username, password, email,
      firstName:'Local', lastName:'Member', userType:'both',
      acceptedTermsVersion:CURRENT_LEGAL_VERSIONS.terms, acceptedPrivacyPolicyVersion:CURRENT_LEGAL_VERSIONS.privacyPolicy,
      acceptedLegalAt:new Date().toISOString(), acceptanceSource:'web'}, 45000);
    await verifyFixtureEmail(email, receipt, {kindCluster: true});
    const session = await request('/auth/login', null, {username, password}, 45000);
    assert.ok(session.accessToken && session.refreshToken && session.userId);
    sessions.push(session);
    saveSessions();
  }
  return sessions.map(session => session.userId);
}

async function execute(job, sample) {
  const session = sessions[job.actor];
  const token = session.accessToken;
  switch (job.action) {
    case 'discover':
    case 'people': {
      const path = job.action === 'people' ? '/people/workers?q=plumbing' :
        '/jobs/discover?category=plumbing&sort=' + (input.recommended ? job.sort : 'newest');
      const url = path + '&limit=5&area=' + job.area;
      const first = await request(url, token);
      if (first.partial) { sample.partialPage = true; break; }
      assert.ok(first.items.length > 0);
      if (job.next) {
        assert.ok(first.nextCursor);
        const second = await request(url + '&cursor=' + encodeURIComponent(first.nextCursor), token);
        if (second.partial) { sample.partialPage = true; break; }
        assert.ok(second.items.length > 0);
        const key = job.action === 'people' ? 'userId' : 'id';
        const ids = [...first.items, ...second.items].map(row => row[key]);
        assert.ok(ids.every(Boolean) && new Set(ids).size === ids.length);
      }
      break;
    }
    case 'apply':
    case 'booking':
    case 'contact': {
      const paths = {apply:'/jobs/'+job.target+'/apply', booking:'/jobs/'+job.target+'/booking/cancel',
        contact:'/consent/'+job.target+'/grant'};
      const result = await request(paths[job.action], token, job.action === 'contact' ?
        {grantedFields:['email'], purpose:'Arrange fixture booking'} : {});
      assert.ok(result.id);
      break;
    }
    case 'identity': {
      const renewed = await request('/auth/refresh', null, {refreshToken:session.refreshToken});
      assert.equal(renewed.userId, session.userId);
      sessions[job.actor] = renewed;
      break;
    }
    case 'media': {
      const start = performance.now();
      const page = await media.listJobMediaPage(input.mediaJob, token);
      assert.equal(page.items.length, 1);
      const url = new URL(page.items[0].downloadUrl);
      assert.equal(url.origin, store);
      sample.grpcMs = performance.now() - start;
      const transfer = performance.now();
      const response = await trackedFetch('object', url, {headers:{Range:'bytes=0-65535'}, signal:AbortSignal.timeout(6000)});
      if (response.status !== 206) {
        await response.body?.cancel();
        throw Object.assign(new Error('Range read failed'), {statusCode:response.status});
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      sample.objectMs = performance.now() - transfer;
      sample.bytes = bytes.length;
      assert.equal(bytes.length, 65536);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), input.rangeHash);
      break;
    }
    default: throw new Error('Unknown action');
  }
}

async function measure() {
  // Renew outside the timed interval so setup and idle time do not consume the fixture sessions.
  for (let i=0; i<sessions.length; i++) sessions[i] = await request('/auth/refresh', null, {refreshToken:sessions[i].refreshToken});
  saveSessions();
  const active = new Set();
  const rows = [];
  const utilization = performance.eventLoopUtilization();
  const start = performance.now();
  let peak = 0;
  for (const job of input.jobs) {
    const wait = start + job.atMs - performance.now();
    if (wait > 0) await sleep(wait);
    const dispatched = performance.now();
    const lagMs = Math.max(0, dispatched - start - job.atMs);
    const sample = {n:job.n, action:job.action, atMs:job.atMs, area:job.area, lagMs, calls:[]};
    rows.push(sample);
    if (active.size >= 24 || lagMs > Math.max(125, 1000 / input.rate)) {
      sample.outcome = 'generator_drop';
      continue;
    }
    const task = trace.run(sample.calls, () => execute(job, sample)).then(() => { sample.outcome = sample.partialPage ? 'partial_page' : 'success'; }, error => {
      sample.outcome = error.statusCode ? 'http_' + error.statusCode : error.name;
    }).finally(() => {
      sample.serviceMs = performance.now() - dispatched;
      sample.elapsedMs = sample.serviceMs + lagMs;
      active.delete(task);
    });
    active.add(task);
    peak = Math.max(peak, active.size);
  }
  await Promise.all(active);
  const elapsedMs = performance.now() - start;
  saveSessions();
  return {elapsedMs, peakInFlight:peak, eventLoopUtilization:performance.eventLoopUtilization(utilization).utilization, rows};
}

let result;
switch (process.argv[2]) {
  case 'register': result = await register(); break;
  case 'measure': result = await measure(); break;
  case 'capability': {
    const first = await request('/jobs/discover?limit=1&sort=newest', sessions[0].accessToken);
    result = first.recommendedAvailable;
    break;
  }
  case 'recall': {
    const page = await request('/jobs/discover?sort=newest&category=plumbing&limit=5&area='+input.area, sessions[0].accessToken);
    result = page.items.map(row => row.id);
    break;
  }
  default: throw new Error('Unknown fixture command');
}
console.log(JSON.stringify(result));
