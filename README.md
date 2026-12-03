# VitePaper — Outline Wiki × VitePress Blog

**VitePaper** is a minimalist, self-hosted technical blogging framework that syncs and publishes Markdown articles directly from an [Outline](https://www.getoutline.com/) wiki instance.

## Attribution & Credits

The visual design, color palettes (Warm Parchment Light & Slate/Orange Dark), typography (`IBM Plex Mono`), and layout structure of **VitePaper** are a port and adaptation of **[AstroPaper](https://github.com/satnaing/astro-paper)** created by **[Sat Naing](https://github.com/satnaing)** (MIT License), built on top of [VitePress](https://vitepress.dev/) and [Tailwind CSS v4](https://tailwindcss.com/).

---

## Features

* **Outline Wiki Publishing Pipeline (`scripts/sync.ts`)**:
  * Syncs articles placed inside your configured **Published** parent document. Drafts are only synced into the separate preview build (when `PREVIEW_SECRET` is set, or with `pnpm sync:drafts`), never into the public site.
  * Automatically downloads private `/api/attachments.redirect?id=...` images and file attachments using your `OUTLINE_API_KEY` and caches them locally in `content/public/attachments/`.
  * Recursively syncs nested subfolders and applies subfolder titles as automatic `#tags`.
  * Normalizes Outline ProseMirror Markdown quirks (bold inline code, named Outline icons, `:::warning` / `:::tip` / `:::info` / `:::danger` callouts, and `mermaid` diagrams).
  * Supports Outline image `<figure>` captions (`@mdit/plugin-figure`), resized images (`=WidthxHeight` via `@mdit/plugin-img-size`), `==highlighted text==` (`@mdit/plugin-mark`), and `- [x]` task list checkboxes (`@mdit/plugin-tasklist`).
* **Custom Frontmatter & Navbar Pinning in Outline**:
  * Add an optional ```` ```yaml ```` code block at the very top of any Outline document to configure metadata or pin pages to the top navigation bar (automatically stripped from the rendered article body):
    ````markdown
    ```yaml
    tags: [reverse-engineering, hardware, linux]
    featured: true
    updated: 2026-10-01
    slug: custom-url-slug
    description: Custom SEO summary and post card excerpt.
    nav: About Me
    navOrder: 30
    excludeFromPosts: true
    ```
    ````
* **Cross-Document Links, `@` Mentions & Backlinks**:
  * Links between published Outline documents (`/doc/...`, full Outline URLs, or `@` document mentions) are automatically rewritten to `/posts/<slug>` links.
  * Links pointing to *private/unpublished* Outline notes are gracefully unwrapped to plain text so public readers never hit a broken link or login wall.
  * Automatically computes bidirectional **Referenced In** backlinks displayed at the bottom of referenced articles.
* **Private Draft Previews (`/preview`)**:
  * The public build contains only **Published** posts. Articles in your Outline **Drafts** folder, or marked with `draft: true` in YAML, are left out of it entirely: no page, link, slug, feed entry, sitemap entry or search entry. `pnpm test:site` fails if a draft slug shows up anywhere in it.
  * Set `PREVIEW_SECRET` and the server also builds a second copy of the site that includes drafts. Visit `/preview` and prove you know the secret, and you browse the whole site with your drafts in it, at their normal URLs, with a **Draft Preview** banner and a list at `/drafts`. Everyone else keeps getting the public build. See [Draft Previews](#4-draft-previews-preview).
* **Tabbed Code Blocks (`tab` & `tab-group`)**:
  * Add `[tab: <Tab Title>]` (or a `---` YAML frontmatter header) at the top of consecutive code blocks in Outline to automatically combine them into a VitePress tabbed code group (`::: code-group`).
  * Optionally specify an explicit `tab-group: <name>` (e.g. `[tab-group: request, tab: Request Headers]` or inside `---`) when placing multiple distinct tab groups back-to-back.
* **Brand Logos, Iconify Icons & Social Links in Prose**:
  * Render your configured social links bar anywhere in an Outline document using inline code `` `integration: socials` ``.
  * Embed any [Simple Icons](https://simpleicons.org/) brand logo or [Iconify / Icônes](https://icones.js.org/) icon inline in prose using `` `icon:<brand>` `` (e.g. `` `icon:github` ``, `` `icon:docker` ``, `` `icon:linux` ``, `` `icon:unraid` ``, `` `icon:vue` ``) or `` `icon:<collection>:<name>` `` (e.g. `` `icon:lucide:cpu` ``, `` `icon:majesticons:door-exit` ``).
* **Nólëbase Enhancements (Social Cards, Link Previews & ThumbHash Images)**:
  * **Automatic OpenGraph Social Cards & Meta Tags** (`@nolebase/vitepress-plugin-og-image` + `@nolebase/vitepress-plugin-meta`): Generates custom AstroPaper-branded `1200×630` PNG social cards (`og-*.png` via `content/public/og-template.svg`) and injects `og:*` and `twitter:*` meta tags for every page and post at build time.
  * **Inline Link Hover Previews** (`@nolebase/vitepress-plugin-inline-link-preview`): Hovering over internal `/posts/...` links opens a floating Wikipedia/Obsidian-style preview card of the target article.
  * **ThumbHash Blurred Image Placeholders** (`@nolebase/vitepress-plugin-thumbnail-hash` + `@nolebase/markdown-it-unlazy-img`): Pre-computes compact ThumbHash placeholders at build time (including `.webp`, `.png`, and `.jpg` attachments) and cross-fades smoothly into the full-resolution image as you scroll.
  * **Animated Highlighter Marks & Targeted Heading Flash** (`@nolebase/vitepress-plugin-enhanced-mark` + `@nolebase/vitepress-plugin-highlight-targeted-heading`): Sweeps `==highlighted text==` with an animated marker effect and flashes headings when navigating to `#anchor` links.
* **Zero-Downtime Webhook Rebuilds (`scripts/server.ts`)**:
  * Serves the static site via [`sirv`](https://github.com/lukeed/sirv) with `ETag` and immutable asset caching, alongside a `POST /api/webhook/outline` listener.
  * Verifies Outline's `Outline-Signature` (`HMAC-SHA256`), debounces rapid webhook bursts (3s), builds into a staging directory (`.vitepress/dist-next`), and atomically swaps `.vitepress/dist` with zero downtime.

---

## Outline Folder Structure

In your Outline workspace, create a Collection (e.g. `Blog` or `VitePaper`) with two top-level parent documents:

```text
📁 Blog (Outline Collection)
 ├── 📄 Published          <-- Any child document placed inside here is published live
 │    ├── 📄 About Me      <-- (with `nav: About Me` & `excludeFromPosts: true` in YAML block)
 │    ├── 📁 Homelab       <-- Subfolder name automatically becomes the `#homelab` tag
 │    │    └── 📄 My Post
 │    └── 📄 Another Post
 └── 📄 Drafts             <-- Only in the private preview build (`/preview`)
```

---

## Quick Start (Local Development)

### 1. Create Your Local Config (`vitepaper.local.ts` & `.env`)
Personal branding and Outline credentials live in gitignored files (`vitepaper.local.ts` and `.env`) so you can fork or push this repository cleanly without exposing personal details:

```bash
cp vitepaper.local.example.ts vitepaper.local.ts
cp .env.example .env
```

* Edit `vitepaper.local.ts` to customize your blog title, tagline, Iconify logo (e.g. `'majesticons:door-exit'`), social links, and Outline collection/folder names.
* Edit `.env` and set your `OUTLINE_API_KEY` and `OUTLINE_WEBHOOK_SECRET`.

### 2. Sync & Preview Locally

```bash
# Install dependencies
pnpm install

# Sync from your Outline 'Published' folder (what the public site gets)
pnpm sync

# Start the VitePress dev server (http://localhost:5173)
pnpm docs:dev

# Or preview drafts too: also writes a draft-inclusive copy of the site to preview-content/
pnpm sync:drafts
pnpm docs:dev:drafts
```

### 3. Checks

```bash
pnpm typecheck   # vue-tsc over the config, theme, scripts and tests
pnpm lint        # ESLint (typescript-eslint + eslint-plugin-vue)
pnpm test        # Vitest unit tests in tests/
pnpm check       # all three, as run by CI (.github/workflows/ci.yml)
pnpm test:site   # builds a fixture site and checks its HTML, including that no draft leaks into it
```

### Project Layout

```text
content/.vitepress/
 ├── config.ts            # VitePress config: wires together the modules below
 ├── lib/                 # Build-time helpers (nav, RSS, search, OG images, ThumbHash)
 │    └── markdown/       # Outline Markdown fixes, tabbed code groups, images, inline icons
 └── theme/               # Vue theme (AstroPaper port)
scripts/
 ├── sync.ts              # `pnpm sync` entry point
 ├── sync/                # Outline API client, attachments, frontmatter, cross-links
 ├── server.ts            # `pnpm serve`: static server + webhook rebuilds
 └── server/              # Webhook signature, cache headers, preview sign-in
tests/                    # Vitest suites mirroring the folders above
```

---

## Self-Hosting with Docker Compose

A pre-built generic image is published automatically to GitHub Container Registry (`ghcr.io`) via [.github/workflows/docker-publish.yml](./.github/workflows/docker-publish.yml).

### 1. Prepare Your Homelab Directory
Create a directory on your Docker host containing:
* `docker-compose.yml`
* `.env` (with `OUTLINE_URL`, `OUTLINE_API_KEY`, `OUTLINE_WEBHOOK_SECRET`, plus either `vitepaper.local.ts` mounted as a volume or `SITE_*` environment variables)

```yaml
services:
  vitepaper:
    image: ghcr.io/jcktwd/vitepaper:latest
    container_name: vitepaper-blog
    restart: unless-stopped
    ports:
      - "3000:3000"
    env_file:
      - .env
    volumes:
      # Optional: mount your personal vitepaper.local.ts config
      - ./vitepaper.local.ts:/app/vitepaper.local.ts:ro
      # Persist synced Markdown & downloaded Outline attachments across container restarts
      - ./data/posts:/app/content/posts
      - ./data/attachments:/app/content/public/attachments
```

### 2. Start the Container
```bash
docker compose up -d
```
On startup, the container automatically runs `pnpm sync && pnpm docs:build` against your Outline instance and starts listening on port `3000` (with healthcheck at `GET /api/health`).

### 3. Configure the Outline Webhook
In your Outline workspace (**Settings → Webhooks → New webhook**):
* **Name**: `VitePaper Blog`
* **URL**: `https://<your-blog-domain>/api/webhook/outline` *(or `http://vitepaper-blog:3000/api/webhook/outline` if on the same internal Docker network)*
* **Events**: Select `documents.publish`, `documents.unpublish`, `documents.update`, `documents.move`, `documents.archive`, and `documents.delete`.
* Copy the generated **Signing Secret** into `OUTLINE_WEBHOOK_SECRET` in your `.env`.

### 4. Draft Previews (`/preview`)
Draft previews are off unless you set `PREVIEW_SECRET` (a long random value, for example from `openssl rand -base64 32`). With it set, every rebuild also builds a draft-inclusive copy of the site, after the public one.

To see it, open `https://<your-blog-domain>/preview` and present the secret, in either of two ways:

* **Behind a sign-in proxy** (Pomerium, Authelia, Authentik, oauth2-proxy, Cloudflare Access and so on): route only the `/preview` path through the proxy, and have it add an `X-Preview-Secret: <secret>` header once you have signed in. Also send the proxy's own sign-in paths there, if it has any. The proxy must replace any `X-Preview-Secret` header the visitor sent, not pass it through.
* **Without a proxy:** the browser asks for a user name and password. Type anything as the user name and the secret as the password. Only do this over HTTPS.

The server then sets a signed cookie (valid for 7 days, `HttpOnly`, `Secure`) and sends you to `/drafts`. While it is set, every page you open comes from the preview build. `/preview/exit` signs you out, and changing `PREVIEW_SECRET` signs everyone out. Requests without a valid cookie always get the public build, so if a proxy rule is ever lost, `/preview` asks for the secret instead of opening.

**Example with Traefik and Pomerium.** Add `PREVIEW_SECRET` to `.env`. In Traefik, send `/preview` on the blog's host to Pomerium, and `/.pomerium`, where Pomerium finishes signing you in. The longer rule wins over the blog's own router:

```yaml
http:
  routers:
    blog-preview:
      entryPoints:
        - websecure
      rule: 'Host(`blog.example.com`) && (PathPrefix(`/preview`) || PathPrefix(`/.pomerium`))'
      service: pomerium@docker
```

Then give Pomerium a route for that path, allowing only you, that adds the header:

```yaml
routes:
  - from: https://blog.example.com
    prefix: /preview
    to: http://vitepaper:3000
    policy:
      - allow:
          or:
            - email:
                is: you@example.com
    set_request_headers:
      X-Preview-Secret: <the same value as PREVIEW_SECRET>
```

The preview copy (`preview-content/`) is not kept on a volume. After the container restarts, the server builds it once in the background, and previewers see a "Site is building" message until it finishes.

**Moving an existing install over:** older versions synced drafts into the public site. The next sync removes the draft posts, but attachments downloaded for drafts stay in the attachments folder and are still copied into the public build. Empty that folder once and restart the container; it downloads the attachments of published posts again.
