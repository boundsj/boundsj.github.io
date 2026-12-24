# Gallery

[Mac Studio: Inside the Silicon](https://www.bounds.dev/gallery/) ships with bounds.dev in one GitHub Pages deployment. Gallery owns its dark HTML shell, simulator, runtime files and analytics. Hugo mounts the contents of `gallery/dist/` at `static/gallery` alongside the site's regular static files. The trailing slash matters. Vite uses `base: './'`, and the shell, title and recovery views all use `../` to return home.

## Local demo

From the repository root, run

```sh
mise exec hugo-extended@0.154.5 node@26 -- make gallery-demo
```

Open [the homepage](http://127.0.0.1:1313/) and choose Gallery after Issues, or open [the exhibit](http://127.0.0.1:1313/gallery/). One Hugo server binds to IPv4 loopback. A busy port stops the demo. Ctrl-C stops the server.

`make gallery-demo`, `make serve`, `make preview`, `make check` and `make test` install locked npm dependencies when needed and build missing or stale Gallery output before Hugo starts. Preview serves the exhibit at `/bounds-preview/gallery/`. After edits with Hugo already running, run `npm --prefix gallery run build` again. For Vite hot reload during simulator work, use `npm --prefix gallery run dev`. Use the Hugo demo to test site navigation.

Desktop Chrome works best. Touch users can choose **Load anyway** before downloading the simulator. In a mode, select Mac Studio to return to the title, then **Back to bounds.dev**. Try keys 1–7 in the tour, F for flight, Tab for Places, G for voyage, M for mute and T for performance and quality. Flight needs a keyboard.

## Build and verify

The Pages workflow runs the first two commands before Hugo on pushes to main. Plain Hugo mounts an existing build and skips the Gallery links when that build is absent. Only `public/` goes to Pages. Keep `gallery/dist/` and `gallery/node_modules/` ignored.

```sh
mise exec hugo-extended@0.154.5 node@26 -- npm --prefix gallery ci
mise exec hugo-extended@0.154.5 node@26 -- npm --prefix gallery run build
mise exec hugo-extended@0.154.5 node@26 -- hugo --cleanDestinationDir
mise exec hugo-extended@0.154.5 node@26 -- npm --prefix gallery run typecheck
mise exec hugo-extended@0.154.5 node@26 -- npm --prefix gallery test
(cd gallery && mise exec node@26 -- node --test tests/failures.browser.mjs)
```

The browser tests use installed Chrome and a temporary local server to simulate a failed download and graphics device loss. Check model and texture requests in the network panel too. The renderer can substitute placeholders and still reach ready. Local analytics stay in `window.__boundsAnalytics` and the debug console. See [Gallery events and privacy](../docs/analytics.md#gallery).

## Refresh the runtime files

The repository includes the MacStudioTour source snapshot, `assets/spec/nano.json` and all 39 runtime files (about 82 MiB). Keep the original project backed up for authoring files and tools. Review future source changes separately and preserve the site integration and tests.

Vite copies `gallery/runtime/{models,textures,audio}` into the build. Normal builds verify SHA-256 hashes against `gallery/runtime.json` before and after bundling, remove Finder metadata and require no external source directory.

To refresh, review any changed files and update the manifest paths and hashes intentionally. Remove retired files from `gallery/runtime/`. Run the following from the repository root, setting `MST_SOURCE` to the source project containing `public/` if the default below differs.

```sh
MST_SOURCE="$HOME/Developer/MacStudioTour" mise exec node@26 -- npm --prefix gallery run stage -- --sync
mise exec node@26 -- npm --prefix gallery run stage
mise exec node@26 -- npm --prefix gallery run build
```

Sync verifies a temporary copy of every listed source file before replacing local files. Unknown runtime files stop the sync. Review the manifest and runtime changes together before committing.

## Hide or remove Gallery

Set `params.gallery.enabled = false` in `config.toml` and rebuild to hide both navigation links. Direct visits still work.

To retire the exhibit, delete `gallery/` including generated output and rebuild into a clean destination. The Make prerequisites and Pages steps skip a missing Gallery, and Hugo omits its links. For permanent cleanup remove its menu entry, settings and `gallery/dist` mount, the Gallery Make rules, the two Gallery workflow steps and related docs and tests. Keep the regular `static` mount.
