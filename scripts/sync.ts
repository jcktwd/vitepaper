import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import config from '../vitepaper.config.ts'
import { downloadAttachment, rewriteAttachments } from './sync/attachments.ts'
import { parseDocumentFrontmatter, serializePost, type SyncedPost } from './sync/frontmatter.ts'
import {
  collectPostNodes,
  createOutlineClient,
  findFolderNode,
  resolveCollectionId,
  type OutlineDocNode,
  type OutlineDocument,
} from './sync/outline-api.ts'
import { copySiteSource, preparePosts, type PostInput } from './sync/prepare.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const CONTENT_DIR = path.join(ROOT_DIR, 'content')
const POSTS_DIR = path.join(CONTENT_DIR, 'posts')
const ATTACHMENTS_DIR = path.join(CONTENT_DIR, 'public', 'attachments')
/** Draft-inclusive copy of the site, built for previews; a sibling of `content/` so imports resolve */
export const PREVIEW_DIR = path.join(ROOT_DIR, 'preview-content')

/**
 * Syncs the Published folder into `content/` for the public site. Drafts (the Drafts folder, or
 * `draft: true` in a post's metadata) never go there: they are only synced when `previewDir` is
 * given, into that separate copy of the site, which `scripts/server.ts` serves only to signed-in
 * previewers. Draft attachments are kept there too, so they never reach the public build.
 */
export async function syncOutline(options: { previewDir?: string } = {}) {
  console.log(
    `
[VitePaper Sync] Connecting to ${config.outline.url} (Collection: "${config.outline.collection}")...`
  )

  const client = createOutlineClient(config.outline.url, process.env.OUTLINE_API_KEY)
  const collectionId = await resolveCollectionId(client, config.outline.collection)
  const tree = await client.rpc<OutlineDocNode[]>('collections.documents', {
    id: collectionId,
  })

  const publishedNode = findFolderNode(tree, config.outline.publishedFolder)
  const draftsNode = findFolderNode(tree, config.outline.draftsFolder)

  if (!publishedNode && !draftsNode) {
    const topFolders = tree.map((n) => `"${n.title}"`).join(', ')
    console.warn(
      `[VitePaper Sync] Neither "${config.outline.publishedFolder}" nor "${config.outline.draftsFolder}" found in collection "${config.outline.collection}". Top-level documents: ${topFolders || '(none)'}`
    )
    return { syncedCount: 0 }
  }

  const publishedCandidates = publishedNode
    ? collectPostNodes(publishedNode.children || []).map((n) => ({ ...n, isDraft: false }))
    : []
  const draftCandidates = draftsNode
    ? collectPostNodes(draftsNode.children || []).map((n) => ({ ...n, isDraft: true }))
    : []
  const { previewDir } = options

  console.log(
    `[VitePaper Sync] Found ${publishedCandidates.length} published document(s) and ${draftCandidates.length} draft(s)` +
      (previewDir ? ' (drafts go to the preview build only).' : ' (drafts skipped).')
  )

  const inputs: PostInput[] = []
  for (const item of previewDir ? [...publishedCandidates, ...draftCandidates] : publishedCandidates) {
    const doc = await client.rpc<OutlineDocument>('documents.info', { id: item.id })

    const rawText = (doc.text || '').trim()
    if (!rawText) {
      console.log(`  - Skipping empty container document: "${doc.title}"`)
      continue
    }

    // Checked before downloading, so a draft's attachments land only in the preview copy
    const isDraft = parseDocumentFrontmatter(rawText, doc, item.inheritedTags, { isDraft: item.isDraft }).frontmatter.draft
    if (isDraft && !previewDir) {
      console.log(`  - Skipping draft (draft: true in metadata): "${doc.title}"`)
      continue
    }

    console.log(`  * Processing${isDraft ? ' [DRAFT]' : ''}: "${doc.title}"`)
    const attachmentsDir = isDraft ? path.join(previewDir!, 'public', 'attachments') : ATTACHMENTS_DIR
    const text = await rewriteAttachments(rawText, (id) => downloadAttachment(client, attachmentsDir, id))
    inputs.push({ text, doc, inheritedTags: item.inheritedTags, isDraft: item.isDraft })
  }

  const defaultAuthor = config.site.author
  const posts = preparePosts(inputs, { defaultAuthor })
  await writePosts(posts, POSTS_DIR)

  if (previewDir) {
    await copySiteSource(CONTENT_DIR, previewDir, { attachments: true })
    const previewPosts = preparePosts(inputs, { includeDrafts: true, defaultAuthor })
    await writePosts(previewPosts, path.join(previewDir, 'posts'))
    console.log(`[VitePaper Sync] Preview copy: ${previewPosts.length} document(s) in ${path.relative(ROOT_DIR, previewDir)}/.`)
  }

  // Touch config.ts so a running `vitepress dev` server hot-reloads dynamic `nav` items
  const vpConfigPath = path.join(CONTENT_DIR, '.vitepress', 'config.ts')
  if (existsSync(vpConfigPath)) {
    const now = new Date()
    await fs.utimes(vpConfigPath, now, now).catch(() => {})
  }

  console.log(`[VitePaper Sync] Successfully synced ${posts.length} document(s) to content/posts/.
`)
  return { syncedCount: posts.length }
}

/** Writes each post to `content/posts/<slug>.md` and prunes files for posts no longer synced. */
async function writePosts(posts: SyncedPost[], postsDir: string) {
  await fs.mkdir(postsDir, { recursive: true })
  const activeFilenames = new Set<string>()

  for (const post of posts) {
    const filename = `${post.slug}.md`
    activeFilenames.add(filename)
    await fs.writeFile(path.join(postsDir, filename), serializePost(post), 'utf8')
  }

  for (const file of await fs.readdir(postsDir)) {
    if (file.endsWith('.md') && !activeFilenames.has(file)) {
      await fs.unlink(path.join(postsDir, file))
      console.log(`  - Removed unpublished/moved post: ${file}`)
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `--drafts`: also write the preview copy (preview-content/), e.g. for `pnpm docs:dev:drafts`
  syncOutline({ previewDir: process.argv.includes('--drafts') ? PREVIEW_DIR : undefined }).catch((err) => {
    console.error('[VitePaper Sync Error]', err.message || err)
    process.exit(1)
  })
}
