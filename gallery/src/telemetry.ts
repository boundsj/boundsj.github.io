import type { Mode } from './ui/model';

const HOSTS = ['www.bounds.dev', 'bounds.dev'];
const ID = 'G-LT0HKHY2J5';
type Params = Record<string, string | number>;
type Send = (name: string, params: Params) => void;

declare global {
  interface Window {
    __boundsAnalytics?: { name: string; params: Params }[];
    boundsAnalyticsLive?: boolean;
    dataLayer?: IArguments[];
    gtag?: (...args: unknown[]) => void;
  }
}

// Keep the page contract in sync with layouts/partials/google-analytics.html.
export function pageContext({ prod, url, referrer }: { prod: boolean; url: URL; referrer: string }) {
  const live = prod && url.protocol === 'https:' && HOSTS.includes(url.host);
  const keep = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id']) {
    const value = url.searchParams.get(key);
    if (value && !value.includes('@') && value.length <= 100) keep.set(key, value);
  }
  let from = '';
  try {
    const ref = new URL(referrer);
    if (ref.protocol === 'http:' || ref.protocol === 'https:') {
      from = ref.origin + (ref.origin === url.origin ? ref.pathname : '/');
    }
  } catch { /* absent or invalid referrer */ }
  const search = keep.size ? '?' + keep.toString() : '';
  const page = { page_location: url.origin + url.pathname + search, page_referrer: from };
  return { live, page, search, debug: url.searchParams.get('analytics_debug') === '1' };
}

let send: Send = () => {};

function liveSender(w: Window, url: URL, context: ReturnType<typeof pageContext>): Send {
  const { search, page, debug } = context;
  // Enhanced Measurement reads the address bar directly, even with page_location set.
  if (url.search !== search) w.history.replaceState(w.history.state, '', url.pathname + search + url.hash);
  if (w.location.search !== search) throw new Error('Unclean page URL');
  w.dataLayer ??= [];
  w.gtag = function () { w.dataLayer!.push(arguments); };
  w.gtag('js', new Date());
  w.gtag('set', page);
  w.gtag('config', ID, { ...page, content_group: 'gallery', ...(debug ? { debug_mode: true } : {}) });
  const script = w.document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
  w.document.head.appendChild(script);
  w.boundsAnalyticsLive = true;
  return (name, params) => w.gtag?.('event', name, params);
}

export function initTelemetry(w = window, prod = import.meta.env.PROD): void {
  const url = new URL(w.location.href);
  const context = pageContext({ prod, url, referrer: w.document.referrer });
  if (context.live) {
    try {
      send = liveSender(w, url, context);
      return;
    } catch { /* Stay local when the URL cannot be cleaned or the tag is blocked. */ }
  }
  const log = w.__boundsAnalytics ??= [];
  send = (name, params) => {
    log.push({ name, params });
    console.debug('[analytics:dev]', name, params);
  };
  send('page_view', { page_location: url.origin + url.pathname, content_group: 'gallery' });
}

function record(name: string, fields: Params): void {
  const params: Params = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'number') params[key] = value;
    else if (value) params[key] = value.slice(0, 100);
  }
  try { send(name, params); } catch { /* A blocked tag must never interrupt a frame. */ }
}

export type ReturnLocation = 'sim_shell' | 'sim_menu' | 'sim_error';
export function returnHome(location: ReturnLocation): void {
  record('nav_click', { nav_item: 'home', ui_location: location });
}

export function sim(name: `sim_${string}`, mode: Mode, fields: Params = {}): void {
  record(name, { ...fields, content_id: 'mac-studio', mode });
}
