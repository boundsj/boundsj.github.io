# bounds.dev - Hugo Blog Project

## Project Overview

- The bounds-ascii Hugo theme offers light, dark and holiday in the header. An explicit `localStorage["bounds-crt"]` choice (including migrated values) always wins. Otherwise use holiday until January 2, 2027 at 00:00 local time, then follow system appearance. Never persist an automatic choice. GitHub Pages uses Hugo Extended 0.154.5.
- Personal blog with AI-generated and manual content
- Built-in photo posting tool (FastAPI/Uvicorn app)
- Deployed to GitHub Pages

## Architecture & Key Files

### Hugo Structure

- `config.toml` - Site configuration
- `content/posts/` - Blog posts (directories with index.md)
- `themes/bounds-ascii/` - All themes share `css/main.css`. Only holiday loads the fingerprinted `css/holiday.css` and `js/holiday.js`. Inline `theme-init.js` applies the theme before paint. The deferred bundle contains `theme.js`, `analytics.js` and `site.js`. Only `/arcade/` adds `games.js`.
- `scripts/sprites.mjs` generates the committed `themes/bounds-ascii/assets/sprites.svg` and `sprites.json` with `make sprites`. The cabinet uses `partial "sprite.html"` for static sprites and the game uses the JSON on canvas.
- `content/arcade/_index.md` + `themes/bounds-ascii/layouts/arcade/list.html` - `/arcade/` (Bounds Invaders), in every theme: its cabinet is always dark (`css/arcade-cabinet.css`, scoped to `#cabinet`), the page around it follows the theme. A section page, not a post: `outputs: ["html"]`, so no feed and no listing; it embeds the newest 30 posts per channel as a JSON island
- `themes/bounds-ascii/assets/js/games/invaders.js` runs only on `/arcade/`. **Lazy-loading rule** — keep the game out of the bundle and static script tags. Put its fingerprinted URL in `data-game-src`. The loader `js/games.js` handles high scores and fetches the game on a start press. Preserve keyboard and touch input, silent startup and pause on blur, hidden tab and scroll-away.
- `themes/LoveIt/` - Vendored theme (NEVER modify directly)
- `layouts/` - Root overrides that take precedence over theme templates
- `/gallery/` - `layouts/gallery/list.html` in the theme shows one row per `data/gallery/<id>.json`, with `assets/gallery/<id>.jpg`, which is also the picture of a shared link (the publisher writes the tags into each gallery's page). The galleries are finished builds in `static/gallery/<id>/`. Never edit those by hand: they come from Gallery Builder through [tools/gallery-publisher](tools/gallery-publisher/README.md), one pull request per gallery. `params.gallery.enabled` controls the header and footer links
- `static/` - Static assets
- `public/` - Generated site (gitignored)

### Development Tools

- `Makefile` - Common tasks
  - `make serve` - Draft-enabled Hugo dev server on :1313, bound to 0.0.0.0, writing to ignored `.preview/` (makes missing GIF-hero WebPs first)
  - `make preview` - Draft-enabled tailnet/LAN preview on :1314 under `/bounds-preview/`, writing to ignored `.preview/`
  - `make post SLUG=…` - Scaffold a writing post from `archetypes/writing/`
  - `make test` - Production build plus the small Python/Node contract suite (setup: `scripts/tests/README.md`)
  - `make check` - Private hosts, GIF-hero WebPs, a fresh sprite sheet, and a production build with post checks
  - `make webp` - Make or refresh animated WebPs for GIF heroes (libwebp)
  - `make sprites` - Regenerate the sprite sheet after editing `scripts/sprites.mjs` (Node), then commit both outputs
  - `make photo-poster` - FastAPI/Uvicorn app on :8000; first kills processes on that port and installs Python requirements
- `tools/photo-poster/` - FastAPI app for creating photo posts with EXIF
- `tools/gallery-publisher/` - Node program that Gallery Builder runs to publish a gallery here as a pull request. This repository is public: no secrets, private paths or hosts in it (its tests check)

## Development Workflow

### Starting Development

```bash
make serve           # Hugo development server
make photo-poster    # Photo posting tool
```

### Hugo Commands

```bash
hugo --cleanDestinationDir    # Build site
hugo server -D --destination .preview  # Dev server with drafts; keep public/ for production
python3 scripts/compare-site-builds.py BASELINE_DIR NEW_BUILD_DIR  # Check every generated file
```

### New post checklist

Every post is a bundle: `content/posts/<slug>/index.md` plus its images. Every build runs post checks (`themes/bounds-ascii/layouts/partials/post-checks.html`) and prints a `[post-check]` line for each finding. **Missing content only warns, even in production and deploys**: a missing description, hero alt text, or social card. Fix these before asking for review; they never block a deploy. **Only broken references fail a production build** (`hugo`, `make check`, the Pages deploy): a `resources` or `images` entry naming a file that isn't in the bundle, or a GIF/WebP/SVG file used as the social card. `hugo server` and drafts only warn about those too, so drafting is never blocked. The 292 generated limericks (category `generated`) are exempt.

#### Writing posts

1. **Scaffold:** `make post SLUG=my-post-slug` creates `content/posts/my-post-slug/index.md` from `archetypes/writing/index.md`, with every field explained. Keep `draft: true` until it's ready.
2. **Front matter:**

   | Field | Required? | Notes |
   | --- | --- | --- |
   | `title` | yes | |
   | `date` | yes | With a timezone offset, e.g. `2026-10-17T09:00:00-07:00` |
   | `description` | **yes** (warns if missing) | One or two plain sentences, about 160 characters at most. Used for search results, social previews and `~/writing` |
   | `tags` | yes (warning) | Lowercase; reuse existing tags (`/tags/`) |
   | `categories` | yes | `["dev"]` usually. Anything but `photos`/`generated` puts the post in `~/writing` |
   | `summary` | optional | One-line RSS teaser. Without it, Hugo uses the opening text (or everything before `<!--more-->`, so don't put `<!--more-->` first) |
   | `resources` → `featured-image` | optional | The hero shown on the post, home and archive: `- name: featured-image` / `src: hero.png` |
   | `featuredImageAlt` | **yes if there's a hero** (warns if missing) | What the image shows, for screen readers |
   | `featuredImageCaption` | optional | Shown under the hero on the post page |
   | `featuredImageStill` | optional, GIF heroes only | A PNG/JPEG frame for reduced motion. Without it, the GIF's first frame is used |
   | `featuredImageMobile` | optional | A separate hero composition for screens up to 600px wide (art direction), e.g. a portrait GIF whose labels stay readable on a phone. A GIF gets its own WebP like the main hero |
   | `featuredImageMobileStill` | optional, with a GIF `featuredImageMobile` | The phone hero's reduced-motion frame. Without it, the phone GIF's first frame is used |
   | `images` | see step 4 | Social card. The first entry is used for Open Graph, Twitter/X and structured data |

   Don't add `lightgallery` or `featuredImagePreviewCrop`: those are LoveIt-only, ignored, and warned about.
3. **Hero image** (optional): JPEG, PNG, SVG or GIF in the bundle, named in `resources`. Hugo makes responsive WebP sizes of JPEG/PNG heroes, so keep a sensible original (about 2,000 px wide is plenty).
   - **GIF heroes:** `make serve` and `make preview` create `<hero>.webp` next to the GIF automatically when libwebp is installed (`brew install webp`); `make webp` does it on demand. **Commit the `.webp` and `scripts/gif-heroes.lock`** with the GIF. The site serves the WebP (typically 25–65% of the GIF), with the GIF as fallback. If you forget, the Pages deploy makes it and flags it, and `make check` fails until it's committed.
4. **Social card:**
   - Hero is GIF or SVG → add a dedicated card: a 1200×627 PNG/JPEG in the bundle, listed as `images: ["social-card.png"]`. Without one, previews fall back to the site card and the build warns. A GIF, WebP or SVG file listed as the card fails the build, because those don't unfurl reliably.
   - Hero is JPEG/PNG and no `images` → the build frames the whole hero into a 1200×627 card automatically (never cropped), so routine posts need nothing.
   - No hero and no `images` → the site card (`static/social-default.png`).
   - Make a dedicated card for posts meant for Hacker News, LinkedIn or another launch, for major or evergreen technical articles, and whenever the hero is a poor preview. Card rules: PNG or JPEG, exactly 1200×627 (warned otherwise), under 5 MB (warned), legible at feed size, exact spelling and punctuation in any rendered text. Keep it separate from the hero when their ideal aspect ratios differ.
5. **Large diagrams** (optional): `{{< zoom-figure src="summary.svg" full="detail.svg" fullMobile="detail-mobile.svg" alt="…" fullAlt="…" label="…" caption="…" >}}` shows a compact image at the prose width that opens the detailed one in a viewer (fitted to the screen, with an actual-size toggle; a plain link without JavaScript). Bundle files only.
6. **Verify locally** (step-by-step below), then ask Jesse to review on the preview.

#### Photo posts

1. Create them with the photo tool (`make photo-poster`). It writes the bundle: `featured-image.jpeg`, `featured-image-preview.jpeg`, any gallery images, the caption, an EXIF table and a map. The caption goes in front matter as `description` and in the body before `<!--more-->`.
2. Check the front matter it wrote: `title`, a caption-based `description` (required), `tags` (warned if empty; e.g. `sf`, `street`, `nature`, `travel`) and `categories: ["photos"]`. No `images` is needed: the photo is framed into the social card automatically. `featuredImageAlt` is optional for photo posts, since the caption serves as alt text.
3. If you edit a photo post by hand: keep the caption as the first paragraph followed by `<!--more-->` (the lightbox and contact sheet use it), and keep the `resources` names matching real files (a missing file fails a production build).
4. Verify locally as below.

#### Verify locally before asking Jesse

1. `make check`: private-host scan, GIF-hero WebPs, and a production build with the post checks. It must end with "All checks passed".
2. `make preview` — open the tailnet link on a phone and on desktop. Check the post in light, dark and holiday, the hero (animated normally, a static poster or first frame under reduced motion, even without JavaScript, with no playback controls), the home page (the newest post shows once, with its hero), and `~/writing` or `~/photos`.
3. Run `make test PYTHON_BIN=/path/to/test-venv/bin/python` for contract coverage (setup and coverage: `scripts/tests/README.md`). It builds production output and checks all published posts; no browser/server is needed. Do not restore fixed post/count assertions, screenshot matrices, DOM layout snapshots or dev-analytics event/path classification checks.
4. Social preview: the built page's `og:image` should be the card you expect; check it in the page source of the `make preview` build.

## Code Patterns & Conventions

### Theme Customization

- Keep light and dark looking and behaving like production. Change them in `main.css` and the templates. Keep ambient motion and tilt out of `.post-content`.
- Holiday uses the dark base (including maps and the magazine). Keep its lights, snow, sleigh and tree out of the shared bundle and static markup. Pause hidden effects, provide still versions under reduced motion and remove decorations on exit.
- Reserve Jersey 25 for the `/arcade/` cabinet at **18 px and up**. Keep its dark palette scoped to `#cabinet` in `arcade-cabinet.css` and check WCAG AA contrast for any new color pairs.

**CRITICAL:** Never modify files in `themes/LoveIt/`
- Override in `layouts/` instead
- Hugo merges overrides automatically
- Preserves ability to update theme

### Testing

- Use `make test` for API and built-output contracts; see `scripts/tests/README.md` for dependencies and coverage.
- Keep tests focused on public contracts and derive post membership/order from published content, without fixed titles or counts.
- Use visual-debug for frontend issues and manual preview review for layout/theme changes.
- Run `make check` and always build before committing: `hugo --cleanDestinationDir`

### Photo Posts

- Generated via photo-poster tool
- Include EXIF data, GPS coordinates
- Active templates display post images inline; older lightgallery frontmatter is inactive
- Maps rendered below EXIF table

## AI Assistant Guidelines

### When Working on Content

1. Follow existing post structure in content/posts/
2. Use proper Hugo frontmatter
3. Run the contract suite (`make test`; see `scripts/tests/README.md`)
4. Verify build succeeds

### When Modifying Theme/Layout

1. Create overrides in layouts/, never modify themes/LoveIt/
2. Test responsive design
3. Check with visual-debug skill
4. Verify dark mode compatibility

### When Working on Tools

- photo-poster is a Python FastAPI/Uvicorn app
- Uses virtual environment (.venv/)
- Install deps from requirements.txt

### Common Pitfalls

- DON'T modify themes/LoveIt/ - use layouts/ overrides
- Hugo caches aggressively - use --cleanDestinationDir if issues
- The local Hugo version can differ from Pages 0.154.5 and currently warns about languageCode deprecation
- Port 1313 must be free for server
- photo-poster kills port 8000 before starting (see Makefile)
- Previews for other devices: use `make preview` (port 1314, `/bounds-preview/`, ignored `.preview/` output). Keep all dev/preview output out of `public/` so production builds and tests stay isolated. It prints a tailnet HTTPS link and a LAN link, and removes the tailnet path when stopped. If a phone can't open the tailnet link, check iCloud Private Relay first.
- Never commit tailnet hostnames or IPs; `make check-private-hosts` runs in the Pages workflow and fails the deploy.

## Available Skills

- **smoke-test** - Build Hugo site, start server, test key pages with Playwright MCP
- **visual-debug** - Debug frontend issues with browser automation
- **figma-implementer** - Convert Figma designs to code (agent, not skill)

## Project Context

- Personal blog: mix of manual posts and AI-generated content
- Some posts are limericks from NYT headlines
- Photo posts feature GPS maps and EXIF data
- Content license: CC BY-NC 4.0
