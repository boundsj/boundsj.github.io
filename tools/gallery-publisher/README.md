# Gallery publisher

This puts a gallery made with Gallery Builder on this site. Gallery Builder builds the gallery and checks it. This program takes the result and opens a pull request here. Merging it puts the gallery online.

## Use it

Link it once, in the folder of Gallery Builder:

```sh
npm run gallery -- publishers --link <this folder>
```

Then press **Publish** in the app, or run `npm run gallery -- publish <gallery>`.

It needs `git`, `gh` (signed in) and `mise`, which gets the Hugo version that `.github/workflows/hugo.yml` names. It uses the sign-in that is already on your Mac. It never reads, stores or prints a token.

## What a gallery is here

| Place | What |
| --- | --- |
| `data/gallery/<id>.json` | title, description, the day it was first published, and a hash of what it was built from |
| `assets/gallery/<id>.jpg` | the picture on [the index page](https://www.bounds.dev/gallery/), and the one a shared link shows |
| `static/gallery/<id>/` | the finished gallery. Don't edit it. Change it in Gallery Builder and publish again |

To take a gallery down, delete these three.

## What it does

1. It gets a fresh copy of `main` in a temporary folder. Your own checkout is never touched.
2. It looks through every file for keys, private addresses and paths of a computer.
3. It adds the tags for shared links to the gallery's page: title, description and the picture of the index page.
4. It builds the whole site the way the deploy does and checks that the gallery is there.
5. It pushes a branch called `gallery/<id>-` and eight random letters and opens a pull request. If one is open already, it adds to that one.

It never merges, never force-pushes and never pushes to `main`. If nothing has changed, it says so and does nothing.

## Test it

```sh
node --test 'tools/gallery-publisher/test/*.test.mjs'
```

The tests use a temporary repository and stand-ins for GitHub and Hugo. Node 24 or newer.
