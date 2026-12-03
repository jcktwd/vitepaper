import fs from 'node:fs/promises'
import path from 'node:path'
import { transformHeadMeta } from '@nolebase/vitepress-plugin-meta/vitepress'
import tailwindcss from '@tailwindcss/vite'
import { groupIconVitePlugin } from 'vitepress-plugin-group-icons'
import {
  createContentLoader,
  defineConfigWithTheme,
  type DefaultTheme,
  type HeadConfig,
  type UserConfig,
} from 'vitepress'
import siteConfig from '../../vitepaper.config.ts'
import { GOOGLE_FONTS_CSS_URL, loadGoogleFontBuffers } from './lib/fonts.ts'
import { resolveSiteLogo } from './lib/logo.ts'
import { configureMarkdown } from './lib/markdown/index.ts'
import { isMathjaxElement, mathjaxStylesheet } from './lib/markdown/math.ts'
import { buildPostsActiveMatch, getDraftSlugs, getOutlineNavItems } from './lib/nav.ts'
import { generateOgImages } from './lib/og-images.ts'
import { CONTENT_DIR, POSTS_DIR, PUBLIC_DIR } from './lib/paths.ts'
import { buildRssXml } from './lib/rss.ts'
import { renderSearchEntry } from './lib/search.ts'
import { buildSocialMeta, mergeHead } from './lib/social-meta.ts'
import { toThemeSocialLinks } from './lib/socials.ts'
import { createVitePaperThumbnailHashPlugin } from './lib/thumbhash.ts'

/** Default theme config plus the custom keys read by the theme's <PostList /> */
export interface VitePaperThemeConfig extends DefaultTheme.Config {
  intro: string
  postsPerPage: number
  /** IANA timezone post dates are shown in */
  timezone: string
}

type VitePlugins = NonNullable<NonNullable<UserConfig['vite']>['plugins']>

const baseUrl = siteConfig.site.url.replace(/\/+$/, '')
// MathJax's SVG output CSS is the same for every formula, so it's collected once (lib/markdown/math.ts)
const mathjaxCss = await mathjaxStylesheet(CONTENT_DIR)
const { navLogo, faviconHref } = resolveSiteLogo(siteConfig.site.logo)
const outlineNavItems = getOutlineNavItems(POSTS_DIR)

export default defineConfigWithTheme<VitePaperThemeConfig>({
  title: siteConfig.site.title,
  description: siteConfig.site.description,
  cleanUrls: true,
  ignoreDeadLinks: true,
  // The public build has no drafts (scripts/sync.ts), so it gets no `/drafts` page either
  srcExclude: getDraftSlugs(POSTS_DIR).size ? [] : ['drafts.md'],

  sitemap: {
    hostname: siteConfig.site.url,
    // Drafts are built for `/drafts` previews (and marked noindex) but never advertised
    transformItems(items) {
      const draftSlugs = getDraftSlugs(POSTS_DIR)
      return items.filter((item) => {
        const url = item.url.replace(/^\/+/, '').replace(/\.html$/, '')
        return url !== 'drafts' && !(url.startsWith('posts/') && draftSlugs.has(url.slice('posts/'.length)))
      })
    },
  },

  head: [
    ...(faviconHref ? [['link', { rel: 'icon', type: 'image/svg+xml', href: faviconHref }] satisfies HeadConfig] : []),
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    [
      'link',
      {
        rel: 'stylesheet',
        href: GOOGLE_FONTS_CSS_URL,
      },
    ],
    [
      'link',
      {
        rel: 'alternate',
        type: 'application/rss+xml',
        title: `${siteConfig.site.title} RSS Feed`,
        href: `${baseUrl}/rss.xml`,
      },
    ],
    ['style', { id: 'mathjax-styles' }, mathjaxCss],
  ],

  vue: {
    template: { compilerOptions: { isCustomElement: isMathjaxElement } },
  },

  async transformHead(context) {
    const head = await transformHeadMeta({
      handleExcerpt: async (excerpt, ctx) => {
        const fmDesc = ctx.pageData.frontmatter?.description
        if (typeof fmDesc === 'string' && fmDesc.trim()) {
          return fmDesc.trim()
        }
        return excerpt || siteConfig.site.description
      },
    })([...context.head], context)
    // VitePress appends what this returns to the page head, which already holds the site and
    // frontmatter entries, so return only what the meta plugin added (not the whole head again)
    const added = (head ?? []).filter((entry) => !context.head.includes(entry))
    return mergeHead(
      added,
      buildSocialMeta({
        relativePath: context.pageData.relativePath,
        frontmatter: context.pageData.frontmatter,
        baseUrl,
        siteTitle: siteConfig.site.title,
      })
    )
  },

  vite: {
    // These plugins are typed against a newer Vite major than VitePress 1.x bundles; they work at runtime
    plugins: [tailwindcss(), createVitePaperThumbnailHashPlugin(PUBLIC_DIR), groupIconVitePlugin()] as unknown as VitePlugins,
    optimizeDeps: {
      exclude: [
        '@nolebase/vitepress-plugin-inline-link-preview/client',
        '@nolebase/vitepress-plugin-thumbnail-hash/client',
        '@nolebase/ui',
      ],
    },
    ssr: {
      noExternal: [
        '@nolebase/vitepress-plugin-inline-link-preview',
        '@nolebase/vitepress-plugin-highlight-targeted-heading',
        '@nolebase/vitepress-plugin-thumbnail-hash',
        '@nolebase/ui',
      ],
    },
  },

  markdown: {
    theme: {
      light: 'github-light',
      dark: 'github-dark',
    },
    languageAlias: {
      asl: 'c',
      aml: 'c',
      conf: 'ini',
    },
    config: configureMarkdown,
  },

  themeConfig: {
    ...(navLogo ? { logo: navLogo } : {}),
    intro: siteConfig.site.intro,
    postsPerPage: siteConfig.site.postsPerPage,
    timezone: siteConfig.site.timezone,

    nav: [
      { text: 'Posts', link: '/posts', activeMatch: buildPostsActiveMatch(outlineNavItems) },
      { text: 'Tags', link: '/tags', activeMatch: '^/tags' },
      // Only the preview build has drafts, so the public site never links here
      ...(getDraftSlugs(POSTS_DIR).size ? [{ text: 'Drafts', link: '/drafts', activeMatch: '^/drafts' }] : []),
      ...outlineNavItems,
    ],

    search: {
      provider: 'local',
      options: {
        miniSearch: {
          searchOptions: {
            fuzzy: 0.2,
            prefix: true,
            boost: {
              title: 8,
              titles: 5,
              text: 1,
            },
          },
        },
        _render: renderSearchEntry,
      },
    },

    socialLinks: toThemeSocialLinks(siteConfig.site.socials),

    footer: {
      message:
        'Published with <a href="https://www.getoutline.com/" target="_blank" rel="noopener">Outline</a> &amp; <a href="https://vitepress.dev/" target="_blank" rel="noopener">VitePress</a> • Theme inspired by <a href="https://github.com/satnaing/astro-paper" target="_blank" rel="noopener">AstroPaper</a>',
      copyright: `Copyright © ${new Date().getFullYear()} ${siteConfig.site.author}`,
    },
  },

  async buildEnd(site) {
    const posts = await createContentLoader('posts/*.md').load()

    const listedPosts = posts
      .filter((p) => !p.frontmatter.excludeFromPosts)
      .sort(
        (a, b) =>
          new Date(b.frontmatter.date || 0).getTime() - new Date(a.frontmatter.date || 0).getTime()
      )

    const rssXml = buildRssXml({
      title: siteConfig.site.title,
      description: siteConfig.site.description,
      baseUrl,
      items: listedPosts.map((post) => ({
        title: post.frontmatter.title || 'Untitled',
        url: `${baseUrl}${post.url.replace(/\.html$/, '')}`,
        date: post.frontmatter.date || Date.now(),
        description: post.frontmatter.description || '',
      })),
    })
    await fs.writeFile(path.join(site.outDir, 'rss.xml'), rssXml, 'utf8')

    await generateOgImages(site, posts, {
      baseUrl,
      siteTitle: siteConfig.site.title,
      author: siteConfig.site.author,
      fontBuffers: await loadGoogleFontBuffers(GOOGLE_FONTS_CSS_URL, site.cacheDir),
    })
  },
})
