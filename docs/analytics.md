# Analytics (GA4) on bounds.dev

Property: `G-LT0HKHY2J5` (`config.toml` → `params.analytics.google.id`). This branch changes code only. Nothing here needs a GA admin change to work; the admin steps at the end are optional and make the custom parameters show up in standard reports.

## When analytics runs

`layouts/partials/google-analytics.html` emits the GA snippet only in **production builds** (`hugo`, not `hugo server`) with `params.analytics.enable = true`. Even then, at runtime the snippet does nothing unless `location.hostname` is in `params.analytics.hosts` (`www.bounds.dev`, `bounds.dev`). So:

| Where | `gtag.js` requested? | Events |
| --- | --- | --- |
| www.bounds.dev (GitHub Pages) | yes | sent to GA4 |
| `hugo server`, `make serve`, `make preview` (LAN or tailnet) | no (the snippet isn't in the page) | dev mode |
| A local production build served from `localhost` or a LAN IP, or any mirror | no (blocked by the host check) | dev mode |

**Dev mode** means `themes/bounds-ascii/assets/js/analytics.js` still classifies every interaction but keeps it in the browser. Each event is logged to the console as `[analytics:dev] <name> {params}` and appended to `window.__boundsAnalytics`. The first entry is a `page_view` showing the sanitized page context the live snippet would send.

## Privacy rules

- **The URL is cleaned before `gtag.js` loads.** Only the `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` and `utm_id` campaign parameters survive, and only if their value has no `@`. Everything else in the query is removed from `page_location` **and from the address bar** (`history.replaceState`; the fragment stays). This matters because Enhanced Measurement reads the raw query itself: a visit to `/?q=jane@example.com` would otherwise send a `view_search_results` event with `search_term: jane@example.com`. The earlier production check found exactly that on the M4 build; the current contract suite checks the sanitized configuration handed to gtag. The site is static and uses no query parameters, so nothing breaks. Keeping `utm_*` preserves campaign attribution.
- `page_location` is therefore `origin + pathname` plus any kept `utm_*` parameters; fragments are never sent. On the 404 page it is the fixed `https://www.bounds.dev/404.html`, with `page_title` `404`. `page_referrer` is `origin + pathname` for same-site referrers and the origin alone for other sites.
- The 404 page sets `<meta name="referrer" content="origin">`, so a mistyped URL doesn't travel on as the next page's referrer.
- Events never carry email addresses (`email_click` has no address), visitor-typed text, query strings or fragments. `link_path` on outbound links is the path of a link Jesse wrote, with the query and fragment removed.
- Parameter values are capped at 100 characters, GA4's limit. Parameters with an empty value are dropped before sending (`clean()` in `analytics.js`). For example, `content_id` is left out of `photo_open`, `code_copy` or `native_video_start` when no post ID can be found.
- GA4 doesn't log or store IP addresses, so the old `anonymizeIP` setting was dead config and has been removed.

## Page-level context

| Field | Set by | Values |
| --- | --- | --- |
| `content_group` | `gtag('config')` on every page | `home`, `writing`, `gallery`, `photos`, `bots`, `archive`, `about`, `taxonomy`, `error`, `page` |
| user property `site_theme` | `gtag('set', 'user_properties')` before `config` and whenever the applied theme changes through the control, seasonal cutoff or system appearance | `light`, `dark` or `holiday`. Without a saved choice, holiday applies through January 1, 2027 in local time. Before the first report, saved `green`, `amber`, `crt` and `arcade` map to `dark`, and `paper` maps to `light`. |

`content_group` is passed to `gtag('config')`, so gtag attaches it to **every** event on the page (`page_view`, every custom event below, and Enhanced Measurement events like `scroll`), not just the page view. Any event can therefore be broken down by channel. On Hugo pages it comes from `themes/bounds-ascii/layouts/partials/content-group.html` (also on `<body data-content-group>`). Single posts follow their channel: `photos` category → `photos`; `generated` → `bots`; any other category → `writing`.

## Events

The Hugo site has 12 custom events. The [Gallery](#gallery) has separate simulator events. All names and parameters are snake_case. Reused parameters mean the same thing in every event.

| Event | Fires on | Parameters |
| --- | --- | --- |
| `select_content` (GA4 recommended) | Choosing a specific post: listing rows, the latest-post title or hero, writing entries, galleries, older/newer links, the lightbox's "open post", and links to `/posts/<slug>/` inside article text | `content_type` (`writing`, `photo`, `bots`, `gallery`, or `post` when a link inside article text doesn't say), `content_id` (post slug), `ui_location` |
| `nav_click` | Index-level navigation: header nav, status-bar footer, channel chips, back links, door buttons, 404 buttons, tag/category chips, "all posts", pager, "↑ top", other internal links | `nav_item` (`home`, `writing`, `issues`, `gallery`, `photos`, `posts`, `about`, `bots`, `tags`, `categories`, `top`, `page`), `ui_location` |
| `theme_change` | A theme control press that changes the applied theme | `theme_from`, `theme_to` (`light`, `dark` or `holiday`) |
| `outbound_click` | A link to another site, except the social profiles | `link_domain` (no `www.`), `link_path`, `ui_location` |
| `social_click` | GitHub, X/Twitter, LinkedIn profile links | `social_network` (`github`, `x`, `linkedin`), `ui_location` |
| `email_click` | Any `mailto:` link | `ui_location` |
| `rss_click` | Any link to an `index.xml` feed | `ui_location` |
| `read_progress` | The article body reaches 25, 50, 75 and 100% read, once each per page view | `percent` (number), `content_type`, `content_id`, `engaged_seconds` (number) |
| `photo_open` | The lightbox opens, pages to another photo, or a modified/middle click on a photo-post hero opens the image file itself | `content_id`, `ui_location` (where it opened, or `lightbox` when paging), `method` (`click`, `next`, `prev`, `key`, `new_tab`) |
| `native_video_start` | First play of each `<video>` in a post, per page view | `content_id`, `video_name` (file name), `video_trigger` (`user`, `autoplay`) |
| `code_copy` | A code block's copy button | `content_id`, `code_language` |
| `page_not_found` | The 404 page loads | none |

`ui_location` comes from the nearest `data-ui` attribute in the templates: `header`, `footer`, `home_profile`, `door`, `home_latest`, `home_list`, `archive_latest`, `archive`, `chips`, `pager`, `writing_list`, `gallery_list`, `photo_grid`, `post_body` (default inside article text), `post_nav`, `post_crosslink`, `post_hero`, `back_link`, `about`, `terms`, `404`, `lightbox`, `page` (anything else). The photo strips use `data-photo-group` for the same purpose (`home_door`, `photo_grid`, `post_crosslink`, `post_hero`). `photo_open` also has a fallback, `ui_location: "photo"`, for a photo link that sits outside any `data-photo-group` (`site.js`, `openLightbox`). No current template produces it, because the post hero, the strips and the contact sheet are all grouped; if `photo` ever shows up in reports, a new template is missing its `data-photo-group`.

**Classification order.** A click is classified once, in this order: `mailto:` → `email_click`; an `index.xml` feed → `rss_click`; `data-social` → `social_click`; another host → `outbound_click`. On this site: a same-page anchor (only `#top` is reported, as `nav_click`); then a photo link (a plain click is left to the lightbox; a modified click goes by destination, so a post page is `select_content` with `content_type: photo`, and an image file is `photo_open` with `method: new_tab`); then a post page → `select_content`; `data-nav` → `nav_click`; the pager; and any other page → `nav_click` with `page`. Keyboard Enter on a link produces a click, so it is classified the same way.

**Read depth.** The reference is the article body (`.post-content`), not the page. Progress is `(viewport bottom − body top) / body height`, clamped to 0–100%. 100% means the bottom of the body has reached the bottom of the viewport. A post that fits on one screen reports every milestone at load. `engaged_seconds` counts only time with the tab visible.

**Video.** `video_trigger` is `user` when the play happened during a user activation (the native controls, a click or a key), and `autoplay` otherwise. The cmux post's demo video autoplays, so its plays mostly show up as `autoplay`. If a video starts before the deferred script loads, its first play isn't reported.

## Gallery

`/gallery/` is a Hugo page that lists the galleries. Choosing one sends `select_content` with `content_type=gallery`, the gallery's name as `content_id` (`mac-studio`, `xerox-alto`) and `ui_location=gallery_list`. The galleries themselves are finished sites under `/gallery/<id>/`, made with Gallery Builder. Their code is not in this repository.

Only the Mac Studio counts its own visits. It initializes `G-LT0HKHY2J5` before loading the simulator, and only on `https://www.bounds.dev` and `https://bounds.dev`. Everywhere else its events stay in `window.__boundsAnalytics` and the debug console. Keep these hosts in sync with `params.analytics.hosts`.

It applies the query and referrer rules above. It reads `analytics_debug=1` before cleaning the address with `history.replaceState`. If that fails, tracking stays local. To verify a live visit, open [the Mac Studio in debug mode](https://www.bounds.dev/gallery/mac-studio/?analytics_debug=1) and check GA4 DebugView for the page view and simulator events.

`content_group=gallery` covers the index and the Mac Studio. Tell them apart by page path: until the index page arrived, the Mac Studio was at `/gallery/`. A single config generates one page view, even when a coarse-pointer visitor declines the download. Compare visits with `sim_ready` and `sim_error` to distinguish startup outcomes. The simulator has a fixed dark presentation and leaves the Hugo theme preference alone.

Hugo sends `nav_click` with `nav_item=gallery` from `header` or `footer`. The simulator's return link sends the same from `sim_shell`, `sim_menu` or `sim_error`. Each `sim_*` event carries `content_id=mac-studio` and current `mode` (loading, title, tour, flight or voyage).

| Event | Trigger and extra parameters |
| --- | --- |
| `sim_ready` | Session opens after graphics warmup. Missing individual assets can still have placeholders. |
| `sim_error` | Fatal screen with fixed `reason` of `load`, `init` or `lost`. No exception text. |
| `sim_mode_change` | Entered a different mode after startup, with `mode_from`. |
| `sim_chapter_view` | Tour chapter changed, including initial entry and jumps. Same-chapter seeking is silent. `chapter_id` from the film and `chapter_number` from 1 to 7. |
| `sim_tour_complete` | First arrival at the interactive finale per session, including via seeking. |
| `sim_workload` | User starts or explicitly stops a job. `job_id` is llm, render or prores. `action` is start or stop. Switching counts a start. |
| `sim_part_inspect` | Opened a different part, with canonical `part_id`. |
| `sim_zone_jump` | Flight destination selected, with fixed `zone_id`. |
| `sim_wonder_jump` | Chose a voyage destination, with fixed `wonder_id`. |
| `sim_quality_change` | Changed `quality_from` to `quality_to` (high, ultra or overdrive). |
| `sim_audio_toggle` | Mute changed via keyboard or mixer, with `audio_state` muted or unmuted. |

Register the event fields you want to analyze as event-scoped dimensions. Shader warmup, repeated frames, automatic job loops, sliders and saved defaults do not count as feature choices. Never send Places search text, device measurements, raw keys, pointer coordinates or custom visitor IDs.

## Overlap with Enhanced Measurement

The production check on 2026-10-17 saw the live property's tag emit `scroll` and `user_engagement` by itself, so Enhanced Measurement is **on**. Read these pairs together:

| Enhanced Measurement | This site | Use |
| --- | --- | --- |
| `click` with `outbound: true` (and its `link_url`) | `outbound_click` / `social_click` | EM for raw totals; ours for `ui_location` and network. EM's `link_url` is the full href. The content has no outbound links with query strings or `@` (checked 2026-10-17), so it carries only Jesse's own URLs. |
| `view_search_results` (site search from `q`, `s`, `search`, `query`, `keyword`) | none | The site has no search, and the URL cleaning above means EM never sees those parameters |
| `scroll` (90% of the **page**) | `read_progress` (the **article body**) | Ours for reading; EM counts footers and short pages too |
| `video_start` (YouTube embeds only) | `native_video_start` (the site's own `<video>`) | Different names, no double count |
| `page_view` | `page_view` | The same event; ours adds `content_group` and the sanitized location |

No custom event reuses an Enhanced Measurement or reserved name.

## Where the code lives

- `layouts/partials/google-analytics.html`: guard, sanitized page context, `content_group`, `site_theme`, and `?analytics_debug=1`.
- `themes/bounds-ascii/assets/js/analytics.js`: dev/live event layer, link classification (capture phase), video starts, `page_not_found`.
- `themes/bounds-ascii/assets/js/theme.js`: `window.boundsTrack(name, params)`, the hook every module reports through (it dispatches a `bounds:track` DOM event), plus `theme_change`.
- `themes/bounds-ascii/assets/js/site.js`: `photo_open`, `read_progress`, `code_copy`.
- Templates mark links with `data-nav`, `data-content-id`, `data-kind`, `data-social`, `data-ui` and `data-photo-group`. A new link only needs the right attribute to be classified.

## Verifying

- **Automated privacy contracts:** run `make test` (setup: [contract tests](../scripts/tests/README.md)). `scripts/tests/analytics.test.cjs` executes the built production snippet and event layer in Node, records gtag calls, and checks query/email stripping and safe campaign attribution. It uses no browser or network and does not load Google's tag or test Enhanced Measurement behavior.
- **Manual inspection:** local events are visible in `__boundsAnalytics` and the console. Use a local server to verify navigation and UI selections in the browser.
- **GA DebugView (live site, optional):** visit `https://www.bounds.dev/?analytics_debug=1`. The query string is not sent, but it turns on `debug_mode` for that page view, so events appear in Admin → DebugView.

## Optional GA admin steps (Jesse)

Custom event parameters and user properties don't appear in reports or Explorations until they are registered as custom dimensions or metrics (Admin → Custom definitions). Registration isn't retroactive, and new definitions can take 24–48 hours to show data. Until then the raw values are visible only in DebugView. Suggested:

| Scope | Name | Parameter | Notes |
| --- | --- | --- | --- |
| Event | UI location | `ui_location` | All click events and `photo_open` |
| Event | Content type | `content_type` | `select_content`, `read_progress` |
| Event | Content ID | `content_id` | Post slug on the Hugo site or `mac-studio` on simulator events |
| Event | Nav item | `nav_item` | `nav_click` |
| Event | Social network | `social_network` | `social_click` |
| Event | Link domain | `link_domain` | `outbound_click` |
| Event | Theme (to) | `theme_to` | `theme_change` |
| Event | Photo open method | `method` | `photo_open` |
| Event | Read percent | `percent` | `read_progress`. Register it as a **dimension**, not a metric: GA sums metrics, and a summed percentage means nothing. As a dimension, reads split into 25/50/75/100. |
| Event metric | Engaged seconds | `engaged_seconds` | Unit: **seconds**. Visible-tab time when each read milestone fired. Filtered to `percent = 100`, its sum ÷ event count is the average time to finish an article. |
| User | Site theme | `site_theme` | |

Optional, lower-value event dimensions: `link_path`, `theme_from`, `video_name`, `video_trigger`, `code_language`.

Already built in, so no registration: `content_group` (Content group dimension; see Page-level context above for why it's on every event), and `page_location`, `page_referrer`, `page_title`.
