# musik.gallery

Source code for [musik.gallery](https://musik.gallery), a static blog built with Astro. Articles are written in Markdown and MDX, and gallery metadata is stored in YAML.

## Getting started

The development server URL is printed on startup. The default port is `4321`.

| Command | Description |
| --- | --- |
| `npm run astro -- dev status` | Check the background development server status |
| `npm run astro -- dev logs` | View development server logs |
| `npm run astro -- dev stop` | Stop the development server |
| `npm run build` | Build the static site into `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run deploy` | Build and deploy to the server (requires `.env.deploy`) |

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

Use the image button, paste an image, or drop files into the editor. Choose
individual `<Img />` blocks or an `<ImgCollage />` for multiple images. The editor
accepts up to 10 JPEG, PNG, WebP, GIF, or AVIF files at a time (10 MiB each).
It stores original bytes under `~/.musik-admin/uploads/` and reuses identical files.
Expand the attachment list to jump to an image in a saved draft.
Removing a reference keeps the file. The publication helper copies referenced
uploads to `src/assets/imgs/` and rewrites their MDX paths to `imgs/...`.
Private originals remain available to other drafts. The editor has no publish
button yet.

Right-click a standalone `<Img />`, `<ImgCollage />`, or `<YouTube />` block
or place the cursor inside it and choose **블록 수정**. Edit expressions and
custom markup directly in MDX. **YouTube** accepts a video ID or a share URL.
**인용** inserts a formatted citation at the cursor.

**미리보기** renders the current editor contents on demand, including unsaved
changes. Switch to **모바일** for a 390px viewport. Press Escape or choose
**편집으로** to return. The preview shares article styles and Markdown plugins
with the blog and renders literal media blocks. It sanitizes HTML and never
evaluates draft JavaScript. It uses local image originals without build-time
compression and skips YouTube poster requests. No public files are generated.

Use `MUSIK_ADMIN_DATA` to relocate the key, drafts, and uploads together, or
`MUSIK_CONTENT_DIR` to select another content tree. Use absolute paths outside
public web roots. Run `npm --prefix admin test` for the file storage tests.
The editor is loopback-only. Keep it off public networks until the private
subdomain and Cloudflare Access checks are configured.

## Project structure

```text
src/
├── components/         # Shared UI and page layouts in layouts/
├── content/
│   ├── post/           # Markdown and MDX articles
│   ├── gallery/        # Regular galleries
│   ├── minor-gallery/  # Minor galleries
│   ├── minor-gallery-groups.yaml  # Groups for the minor gallery directory
│   └── quotes.yaml    # Quotes
├── content.config.ts  # Content schemas
├── pages/             # Pages and routes
├── lib/               # Shared logic
├── styles/            # Shared styles and theme colors
└── assets/            # Images and other build assets
public/                # Static files served as-is
```

An article's `categories` and `mcategories` reference regular and minor gallery IDs, respectively. Minor gallery IDs are filenames without extensions, using lowercase English words separated by hyphens.

`src/content/`, `src/assets/`, and environment files are excluded from Git and must be provided separately.
