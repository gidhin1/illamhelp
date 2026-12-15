import type { AnalyticsEventName } from "@illamhelp/shared-types";

let frame: HTMLIFrameElement | undefined;
let channel: MessageChannel | undefined;

// The tag runs without access to the member DOM, URL, storage, history or form fields.
// A new opaque frame and message queue are created for each consent/session boundary.
const frameDocument = `<!doctype html><html><head>
<meta name="referrer" content="no-referrer"><base href="about:blank"><title>Usage measurement</title>
</head><body><script>
addEventListener("message", function connect(event) {
  if (event.source !== parent || event.ports.length !== 1) return;
  removeEventListener("message", connect);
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
    gtag("config", measurement, { send_page_view: false, page_location: event.origin + "/",
      page_referrer: "", page_title: "IllamHelp", allow_google_signals: false,
      allow_ad_personalization_signals: false, debug_mode: debug });
  }
  event.ports[0].onmessage = ({data}) => {
    const {name, params} = data;
    const context = { ...params, page_location: event.origin + (params.route || "/"),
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
});
</script></body></html>`;

export function resetCollector(): void {
  channel?.port1.close();
  channel?.port2.close();
  channel = undefined;
  frame?.remove();
  frame = undefined;
}

export function collect(name: AnalyticsEventName, params: Record<string, string | number>): void {
  const measurement = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;
  const container = process.env.NEXT_PUBLIC_GTM_ID;
  if (!measurement && !container) return;
  try {
    if (!channel) {
      const next = new MessageChannel();
      const sandbox = document.createElement("iframe");
      sandbox.title = "Usage measurement";
      sandbox.hidden = true;
      sandbox.referrerPolicy = "no-referrer";
      sandbox.setAttribute("sandbox", "allow-scripts");
      sandbox.srcdoc = frameDocument;
      sandbox.onload = () => {
        if (frame !== sandbox) return;
        sandbox.onload = null;
        // Opaque origins require "*". Transfer the dedicated port only to this local frame.
        sandbox.contentWindow?.postMessage({
          measurement, container,
          debug: process.env.NEXT_PUBLIC_GA4_DEBUG_MODE === "true" || process.env.NODE_ENV !== "production"
        }, "*", [next.port2]);
      };
      channel = next;
      frame = sandbox;
      document.body.appendChild(frame);
    }
    channel.port1.postMessage({ name, params });
  } catch {
    resetCollector();
  }
}
