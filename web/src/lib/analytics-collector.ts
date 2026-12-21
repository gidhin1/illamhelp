import type { AnalyticsEventName } from "@illamhelp/shared-types";

let frame: HTMLIFrameElement | undefined;
let channel: MessageChannel | undefined;
let connectionTimer: ReturnType<typeof setTimeout> | undefined;
let authorized: (() => boolean) | undefined;

// A page has one destination. Sending to a container and a direct measurement
// property together could report one action twice.
export function analyticsDestination(): string | undefined {
  const measurement = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;
  const container = process.env.NEXT_PUBLIC_GTM_ID;
  if (measurement && !container && /^G-[A-Z0-9]+$/.test(measurement)) return measurement;
  if (container && !measurement && /^GTM-[A-Z0-9]+$/.test(container)) return container;
}

// The tag runs without access to the member DOM, URL, storage, history or form fields.
// The opaque frame initiates the connection to the exact site origin. The parent
// only transfers the event stream over a dedicated port from that specific frame.
const frameDocument = `<!doctype html><html><head>
<meta name="referrer" content="no-referrer"><base href="about:blank"><title>Usage measurement</title>
</head><body><script>
const hostOrigin = window.name;
window.name = "";
const handshake = new MessageChannel();
handshake.port1.onmessage = (event) => {
  handshake.port1.close();
  const { measurement, container, debug } = event.data;
  const layer = window.dataLayer = [];
  function gtag() { layer.push(arguments); }
  window.gtag = gtag;
  gtag("consent", "default", {
    analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied"
  });
  if (container) layer.push({event: "gtm.js", "gtm.start": Date.now()});
  if (measurement) {
    gtag("js", new Date());
    gtag("config", measurement, { send_page_view: false, page_location: hostOrigin + "/",
      page_referrer: "", page_title: "IllamHelp", allow_google_signals: false,
      allow_ad_personalization_signals: false, debug_mode: debug });
  }
  event.ports[0].onmessage = ({data}) => {
    const {name, params} = data;
    const context = { ...params, page_location: hostOrigin + (params.route || "/"),
      page_referrer: "", page_title: "IllamHelp" };
    if (measurement) gtag("event", name, { ...context, send_to: measurement });
    if (container) layer.push({ event: name, ...context });
  };
  if (measurement === "G-PLAYWRIGHT") return;
  const tag = document.createElement("script");
  tag.async = true;
  tag.referrerPolicy = "no-referrer";
  tag.src = "https://www.googletagmanager.com/" +
    (container ? "gtm.js?id=" + encodeURIComponent(container) : "gtag/js?id=" + encodeURIComponent(measurement));
  document.head.appendChild(tag);
};
parent.postMessage("illamhelp:measurement-ready", hostOrigin, [handshake.port2]);
</script></body></html>`;

function connect(event: MessageEvent): void {
  if (!frame || !channel || event.origin !== "null" || event.source !== frame.contentWindow ||
      event.data !== "illamhelp:measurement-ready" || event.ports.length !== 1) return;
  window.removeEventListener("message", connect);
  clearTimeout(connectionTimer);
  try {
    // The queue may have been created before another tab withdrew permission
    // or replaced the login. The storage event can arrive after this message.
    if (!authorized?.()) return resetCollector();
    event.ports[0].postMessage({
      measurement: process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID,
      container: process.env.NEXT_PUBLIC_GTM_ID,
      debug: process.env.NEXT_PUBLIC_GA4_DEBUG_MODE === "true" || process.env.NODE_ENV !== "production"
    }, [channel.port2]);
  } catch {
    resetCollector();
  } finally {
    event.ports[0].close();
  }
}

export function resetCollector(): void {
  authorized = undefined;
  clearTimeout(connectionTimer);
  if (typeof window !== "undefined") window.removeEventListener("message", connect);
  channel?.port1.close();
  channel?.port2.close();
  channel = undefined;
  frame?.remove();
  frame = undefined;
}

export function collect(name: AnalyticsEventName, params: Record<string, string | number>, isCurrent: () => boolean): void {
  try {
    if (!analyticsDestination() || !isCurrent()) return;
    if (!channel) {
      authorized = isCurrent;
      const sandbox = document.createElement("iframe");
      sandbox.name = window.location.origin;
      sandbox.title = "Usage measurement";
      sandbox.hidden = true;
      sandbox.referrerPolicy = "no-referrer";
      sandbox.setAttribute("sandbox", "allow-scripts");
      sandbox.srcdoc = frameDocument;
      channel = new MessageChannel();
      frame = sandbox;
      connectionTimer = setTimeout(resetCollector, 5000);
      window.addEventListener("message", connect);
      document.body.appendChild(frame);
    }
    channel.port1.postMessage({ name, params });
  } catch {
    resetCollector();
  }
}
