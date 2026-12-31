# musik.gallery

Source code for [musik.gallery](https://musik.gallery), a static blog built with Astro. Articles are written in Markdown and MDX, and gallery metadata is stored in YAML.

## Getting started

Run `npm ci` from the repository root. Restore the private content and assets
before building. The default development port is `4321`.

| Command | Description |
| --- | --- |
| `npm run dev` | Start the background development server |
| `npm run astro -- dev status` | Check the background development server status |
| `npm run astro -- dev logs` | View development server logs |
| `npm run astro -- dev stop` | Stop the development server |
| `npm run build` or `npm run build:public` | Build the public edition in `dist/public/` |
| `npm run build:private` | Build the personal edition in `dist/private/` |
| `npm run build:both` | Build both editions sequentially |
| `npm run preview` | Preview the public build locally |
| `npm run preview:private` | Preview the personal build locally |
| `npm --prefix admin test` | Run the editor tests after installing its dependencies |

### Static editions

Wrap private text in `<private>…</private>`. For multiple paragraphs, put each tag on its own line. The public build removes these sections before rendering. Code examples stay literal. A separate personal version takes precedence on the personal site.

The default target uses `musik.gallery`. The personal target uses `my.musik.gallery`,
adds a personal tab title and includes post editing links. Run one build at a time
because Astro shares intermediate files under `.astro/`. Each edition has its own
output and content cache. Keep preview servers on loopback.

Set `private: true` in a post's frontmatter or in a regular or minor gallery's
YAML to hide it from the public edition. Use a boolean. Omitting it or setting
it to `false` allows public display only when **every** gallery the post belongs
to is public. One private membership hides the whole post, including its URL,
listings and statistics. Only the personal edition includes private entries. Drafts stay out of both.

To write two versions at one URL, choose **개인용 추가** in the post settings.
This copies the current title, description, body and thumbnail once. Edit either
version using the buttons above the title. The slug, galleries, visibility,
dates and memo are shared. Both versions are saved and published together.

The default MDX text and metadata are the public version. The optional
`personal` frontmatter mapping holds a separate `title`, `description`, `body`
and optional `image` for the personal build.
Without it, both builds use the same text. Deleting the alternate version
keeps the default version. Visibility rules still apply to the whole post.
Never serve raw source files or include them in a public repository.

Rebuild after changing visibility. Public articles replace links to hidden or
missing posts and galleries with `비공개`, including the link label. Links to
the personal and admin hosts are also hidden. Related sites and quote sources
are filtered before display. Check plain text, code samples and custom scripts
manually. The filter does not infer whether arbitrary text is sensitive.

The public build keeps referenced image files, including responsive variants,
lightbox originals, gallery previews and shared images. It removes unreferenced
images from the generated output only. Using an image in a public article makes
it public, even with `download={false}`. Store article images under `src/assets/`
and keep secrets out of `public/`. Avoid constructing image paths in browser
scripts. Only static image references can be checked at build time.

Keep Access enabled on both sites during migration. Review the public output
and purge previous edge caches before opening the public hostname. Never serve
the parent `dist/`, the working directory or a build in progress. The editor
builds both editions sequentially from one snapshot. It validates edition
markers, post and gallery routes, then switches the pair together. A local
build does not deploy either edition or purge caches.

## Local editor

Install the editor once with `npm ci --prefix admin`. From the repository root, run
`npm run admin:key` to generate or retrieve the local owner's key, then
`npm run admin` to build and serve the editor at [127.0.0.1:4380](http://127.0.0.1:4380/).
Keep the key private. Stop the server with Ctrl+C. In-memory sessions expire after
12 hours or when the process restarts.

The editor reads the blog's `src/content/` and saves private MDX copies under
`~/.musik-admin/drafts/` after 1.5 seconds of inactivity or on Ctrl/Cmd+S.
The original posts and public build remain unchanged. The draft's `_draft`
metadata tracks the intended slug and original file. Drafts can be incomplete.

Use **삭제** on a draft in the post list to move it to **휴지통**.
Trashed drafts stay in `~/.musik-admin/trash/` until you restore or permanently
delete them. **휴지통 비우기** permanently deletes all listed drafts after
confirmation. Existing posts and uploaded files are preserved.

Use the image button, paste an image, or drop files into the editor. Choose
individual `<Img />` blocks or an `<ImgCollage />` for multiple images. The editor
accepts up to 30 JPEG, PNG, WebP, GIF, or AVIF files at a time (50 MiB each
before compression).
Edit the filename before uploading a post image or cover. The extension follows
the stored format. Each new body image uses the saved filename without its
extension as alt text unless you edit or clear it. Use **원본 관리** to change existing filenames.
Choose original, high quality, standard (default), strong compression or
a custom quality from 1 to 100 per file. **비교** compares the original with
two encodes at the same zoom and position. Derivatives stay in the browser
until the dialog closes. The selected file is uploaded without re-encoding.
The editor encodes one file at a time at full resolution, using AVIF for stills
and animated WebP for animated GIFs. It stores only the smaller version.
Still AVIFs, animated WebPs, animated PNGs and inputs above 16 MP across all
frames or 200 frames skip conversion. Inputs above 50 MP are rejected. Choose **원본** to keep the original bytes for download.
A matching name and content reuse the file. Different content gets a suffix
such as `photo-2.png`, including collisions in the publication folder.
Unsafe characters, excessively long names and incorrect extensions are adjusted.
Expand the attachment list to jump to an image in a saved draft.
Removing a reference keeps the file. The publication helper copies referenced
uploads to `src/assets/imgs/` and rewrites their MDX paths to `imgs/...`.
Once the new release is live, the editor removes only the private copies it
just published. A successful gallery save does the same for its thumbnail.
Files still referenced by saved drafts, trash or post sources are retained,
as are uploads refreshed during the build. Failed saves keep the uploads.

Open **사이트 관리 → 미사용 이미지 → 비공개 업로드** to review other uploads on demand.
The editor checks saved drafts, trashed drafts and post sources, then repeats
the check before permanently deleting only selected files. Manual cleanup protects new and repeated
uploads for 24 hours. Save open edits first. Published copies
under `src/assets/imgs/` are independent and never deleted by this tool.

The **블로그 원본** tab lists possible unused files under `src/assets/imgs/`.
It checks literal references in the blog's `src/` tree, saved drafts and trash.
Check for dynamic paths manually. Comments and examples may count as references.
The server rechecks usage before permanently deleting a selected original.

In the server editor, open **원본 관리** on an existing image or cover. Save any
other open tabs first. Review the affected documents before confirming. A rename
updates literal body and cover references across both editions, saved drafts
and trash, including alt text that matches the former filename. The active sites
keep serving the previous files until the next publish or full rebuild.
Drafts stay unpublished. Deletion is blocked when another document needs the file.
Deleting a file leaves the current article and active release untouched.
Remove or replace its references before building again.

Right-click a standalone `<Img />`, `<ImgCollage />`, or `<YouTube />` block
or place the cursor inside it and choose **블록 수정**. Edit expressions and
custom markup directly in MDX. **YouTube** accepts a video ID or a share URL.
**인용** inserts a formatted citation at the cursor. In the image dialog, use
**참고 문헌 삽입** next to **출처** to add a citation to the source field.
Enter an optional title URL or paste a URL into the title field to link the
title. Pasting a Markdown link into an empty title fills both fields.

**미리보기** renders the current editor contents on demand, including unsaved
changes. Switch to **모바일** for a 390px viewport. Press Escape or choose
**편집으로** to return. The preview shares article styles and Markdown plugins
with the blog and renders literal media blocks. It sanitizes HTML and never
evaluates draft JavaScript. It uses local image originals without build-time
compression and skips YouTube poster requests. No public files are generated.

Use `MUSIK_ADMIN_DATA` to relocate the key, drafts, and uploads together, or
`MUSIK_CONTENT_DIR` to select another content tree. Use absolute paths outside
public web roots. Run `npm --prefix admin test` for the editor tests.

## Galleries, quotes, site management and manual

Move the private `src/content/quotes.yaml` file to `src/content/quotes/quotes.yaml`
and move `src/content/minor-gallery-groups.yaml` into `src/content/gallery-groups/`
before upgrading. Recreate the editor with the Access override. Mount only the
individual gallery, minor-gallery, gallery-groups and quotes directories for
these edits. Existing gallery IDs stay fixed. Removing a gallery keeps images
that other entries may share. Rebuild in **사이트 관리** to publish changes.

Quotes marked `private: true` appear only on the personal site. Public quotes appear in both widgets. Rebuild after editing quotes.

**사이트 관리** opens with deployment, backup and storage controls.
Use **참조 검사**, **중복 이미지** or **미사용 이미지** to run each check on demand.
Upload images in the post or gallery editor. Review usage before removing files.
Bulk cleanup protects private uploads for 24 hours. Review unused originals individually.

Under **사이트 관리**, the read-only **매뉴얼** tab loads `src/content/admin-manual.md` on request.
Use level-two headings for its contents. Both files stay outside Git.

## Remote development

Open the `source/` checkout on the server. The three directories share a parent.

```text
blog/
├── source/    # Git checkout, articles, images and editor
├── live/      # Nginx configuration and blue/green releases
└── data/      # Drafts, trash, private uploads, backup status and build cache
```

Only the live configuration and releases are mounted in Nginx. The server
keeps authentication files in `~/.musik-admin/`. The local editor paths above
apply to standalone development. Both Docker modes use `../data/`.
Open the source folder in VS Code with Remote - SSH
and check the SSH host in the status bar before editing.

1. In the remote terminal, run `git status -sb` and `git fetch origin`.
   If the clean branch is behind, run `git pull --ff-only`.
2. Run `npm run dev` or choose **Start Astro in the background** in Run and Debug.
   Forward port 4321 in the VS Code Ports view and open the local address it shows.
   Keep the development server on loopback. Project files and shared images can be accessible there.
3. Stop the preview with **Stop Astro** or `npm run astro -- dev stop`.
   Run `npm --prefix admin test` for editor changes and `npm run build` for a
   local static build. Neither command deploys the site.
4. Review the diff, stage the intended files and commit in the remote window.
   Push `master` to `origin` after reviewing the outgoing commits. GitHub may
   prompt for authentication on the first push from the remote workspace.

Git tracks site code and configuration. Keep posts, images, drafts, secrets and
machine-specific settings out of commits. Back up those files separately.
Use the editor to publish articles. Coordinate dependency updates and editor
rebuilds with the running container as described below.

## Server editor

The static site keeps serving the last deployment. Portainer can monitor the `musik-admin` project.
Manage its Compose files from the server checkout.

The default configuration binds only to server loopback. For initial setup on
Linux (UID/GID 1000), run these commands from the server checkout.

```sh
mkdir -p -m 700 ~/.musik-admin ../data ../data/drafts ../data/trash ../data/uploads
docker compose run --rm --no-deps tools sh -ec 'npm ci && npm ci --prefix admin && npm --prefix admin test && npm --prefix admin run build'
docker compose run --rm --no-deps -v "$HOME/.musik-admin:/data" -e MUSIK_ADMIN_DATA=/data tools node admin/key.mjs >/dev/null
docker compose up -d --wait editor
```

Generate the key only once. Forward port 4382 over SSH and use the server's
`~/.musik-admin/access-key` at [127.0.0.1:4382](http://127.0.0.1:4382/).
Run `docker compose run --rm --no-deps tools` to build the static blog without
deploying. Stop the editor before replacing its dependencies or build output.

### Publishing

The editor publishes to `../live/releases` on the same server. Nginx reads
the active release through `releases/html`. It uses the official image and
mounts both the releases and configuration directories read-only.
Use Nginx 1.30 or newer for header inheritance. To install security updates
within the pinned stable series, run `docker compose pull web` in `../live/`
before the update command below. Reload Nginx after configuration-only changes
with `docker compose exec web nginx -t && docker compose exec web nginx -s reload`.

The web and editor services rotate JSON logs at 10 MB per file and retain
three files each. Keep the same logging options in the separate Portainer
tunnel stack. Do not store the tunnel token in this repository.

When restoring a backup, keep the entire `live/` directory, including the
relative `releases/html` symlink. From that directory, run
`docker compose config -q && docker compose up -d web`.

For a new installation, create `../live/releases/blue/public/` and
`../live/releases/blue/private/`, each with a nonempty placeholder `index.html`,
and link `../live/releases/html` to `blue`. The editor starts with no published
posts. Publish individual articles from the editor.

To install or update the web server configuration from the server checkout, run

```sh
mkdir -p ../data/build/node_modules/.astro ../live/nginx
install -m 644 deploy/nginx/default.conf ../live/nginx/default.conf
install -m 644 deploy/compose.yaml ../live/compose.yaml
(cd ../live && test -s releases/html/public/index.html && test -s releases/html/private/index.html && docker compose config -q && docker compose up -d web)
```

Use **발행** or **수정 발행** after checking the title, slug and gallery.
The editor builds the selected post and the currently live posts with the
server's current theme, galleries and source files. Other drafts stay out. Keep one editor instance and flat kebab-case
post filenames. Use literal MDX props and put code examples in fenced blocks.
The web build rejects JavaScript expressions, imports and exports.

To deploy site changes without changing post visibility, choose **블로그 재빌드**
in **사이트 관리** and confirm **재빌드 및 배포**. This builds the current
server files, including uncommitted edits to the site and published originals.
Drafts stay out. The editor checks the output
before switching the live site. No post or date is rewritten. This action
does not fetch from Git, install dependencies or rebuild the editor itself.

Each slot has a public/ and a private/ directory. The two slots alternate behind the `html` symlink. A failed build
keeps the old site and draft. A successful publish saves the source, switches
nginx to the new site and removes the submitted draft. It does not commit to Git.
Dates use Japan time. Edits preserve the original publication date and URL.

The editor checks for changes to other live articles during a build. It also
omits unreferenced hashed originals from the new release by inspecting rendered
pages, styles and scripts. Source images remain untouched. This output check
is separate from the image usage report, which also considers private drafts.

New posts in the editor default to **비공개**. Publish privately to show a post
only on the personal site, or leave it as a draft to exclude it from both.
To hide a public article, set its visibility to **비공개** and publish the edit.
Restoring a deleted post rebuilds both sites and always restores it privately.
Keep post originals directly in `src/content/post/`.

The first save as an original sets `pubDate`. Later publication preserves it.
Images use the shared asset library. A direct build also omits unreferenced
hashed originals, but shared images are not private.
The collection ignores filenames starting with `_`. The editor also ignores
these files. Keep work in progress in private drafts.

### Backup status

Choose **백업** in **사이트 관리** to check the last backup time (KST)
and whether it includes the current deployment. **지금 백업** also saves changes
that have not been published, including drafts saved on the server. The host
keeps one verified copy. Closing the dialog does not cancel the request.

The backup includes `source/`, the active release and web configuration in `live/`,
and drafts, trash and uploads in `data/`. Build caches and authentication files
are excluded. The host runs `~/.local/bin/musik-backup scheduled` every minute. Its
`../data/backup/status.json` file is the status heartbeat. The editor
creates an empty `request` directory alongside it to queue a manual backup.
The editor has no mount for the backup disk. Keep the host script and its
cron entry when moving the installation. For recovery instructions see
`RECOVERY.txt` in the backup directory.

### Cloudflare Access

Create a [self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
covering all paths on `admin.musik.gallery` with a single Allow policy for the
owner's exact email. Save three values in `~/.musik-admin/access.env` (mode 600).

```dotenv
CF_ACCESS_TEAM=your-team.cloudflareaccess.com
CF_ACCESS_AUD=replace-with-the-app-audience-tag
CF_ACCESS_EMAIL=owner@example.org
```

```sh
docker compose --env-file ~/.musik-admin/access.env -f compose.yaml -f compose.access.yaml up -d --wait editor
```

Use the same flags for later updates in web mode. This removes the host port
and disables key login. The editor checks the signed Access token, application
audience and owner email. Once healthy, route the hostname through the existing
Cloudflare Tunnel to `http://musik-editor:4382` on `cloudflare-tunnel_default`.
Preserve the original Host and HTTPS forwarded protocol. Bypass caching on this
hostname. Verify signed-out visitors cannot reach the editor or its APIs.
The web service also joins `cloudflare-tunnel_default`. Route `musik.gallery` to
`http://musik-web:80` for `html/public/`. Both ports are Docker-only. Route `my.musik.gallery` through the
tunnel to `http://musik-web:8081`, preserving Host. Require the same owner-only
Access application and audience as the web editor. Never publish port 8081 on
the host. Nginx serves `html/private/` only after the editor verifies the
Access assertion for each request. If the editor is offline, the personal site
is unavailable. The public site remains independent. Leave eager cookie
redirects off when sharing an Access application with a redirect-only hostname.

Public images and quote lists require browser revalidation and are excluded
from shared caching. Keep Cloudflare cache rules aligned with the origin.
Purge old cached assets on the public hostname when migrating from immutable
image caching. Existing browser copies cannot be revoked remotely.

To revert, remove the tunnel route and run `docker compose up -d --wait editor`.

## Project structure

```text
src/
├── components/         # Shared UI and page layouts in layouts/
├── content/
│   ├── post/           # Markdown and MDX articles
│   ├── gallery/        # Regular galleries
│   ├── minor-gallery/  # Minor galleries
│   ├── gallery-groups/minor-gallery-groups.yaml  # Groups for the minor gallery directory
│   ├── quotes/quotes.yaml  # Quotes
│   └── admin-manual.md     # Private editor manual
├── content.config.ts  # Content schemas
├── pages/             # Pages and routes
├── lib/               # Shared logic
├── styles/            # Shared styles and theme colors
└── assets/            # Images and other build assets
public/                # Static files served as-is
```

An article's `categories` and `mcategories` reference regular and minor gallery IDs, respectively. Minor gallery IDs are filenames without extensions, using lowercase English words separated by hyphens.

`src/content/`, `src/assets/`, and environment files are excluded from Git and must be provided separately.
