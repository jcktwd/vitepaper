import fs from 'node:fs/promises'
import path from 'node:path'
import { parseDocumentFrontmatter, type SyncedPost } from './frontmatter.ts'
import { assignPrevNext, resolveCrossDocumentLinksAndBacklinks } from './links.ts'
import type { OutlineDocument } from './outline-api.ts'

export interface PostInput {
  /** Document Markdown, with attachments already rewritten */
  text: string
  doc: OutlineDocument
  inheritedTags: string[]
  /** Came from the Outline Drafts folder */
  isDraft?: boolean
}

/**
 * Turns Outline documents into posts: frontmatter, newest first, cross-links and prev/next.
 * Without `includeDrafts` (the public build), drafts (Drafts folder or `draft: true`) are dropped
 * before links are resolved, so no published post can mention them.
 */
export function preparePosts(
  inputs: PostInput[],
  { includeDrafts = false, defaultAuthor }: { includeDrafts?: boolean; defaultAuthor?: string } = {}
): SyncedPost[] {
  const posts = inputs
    .map(({ text, doc, inheritedTags, isDraft }) => parseDocumentFrontmatter(text, doc, inheritedTags, { isDraft, defaultAuthor }))
    .filter((post) => includeDrafts || !post.frontmatter.draft)
  posts.sort((a, b) => new Date(b.frontmatter.date).getTime() - new Date(a.frontmatter.date).getTime())
  resolveCrossDocumentLinksAndBacklinks(posts)
  assignPrevNext(posts)
  return posts
}

/**
 * Copies the site source (`content/`) to a sibling folder, without synced posts or build output.
 * The copy must sit next to `content/` so the config's relative imports still resolve.
 */
export async function copySiteSource(contentDir: string, dest: string, { attachments }: { attachments: boolean }) {
  const excluded = [
    'posts',
    '.vitepress/cache',
    '.vitepress/dist',
    '.vitepress/dist-next',
    '.vitepress/dist-old',
    ...(attachments ? [] : ['public/attachments']),
  ].map((p) => path.join(contentDir, p))
  await fs.cp(contentDir, dest, {
    recursive: true,
    filter: (src) => !excluded.some((e) => src === e || src.startsWith(e + path.sep)),
  })
}
