import { themes as prismThemes } from 'prism-react-renderer'
import type { Config } from '@docusaurus/types'
import type * as Preset from '@docusaurus/preset-classic'

import type * as OpenApiPlugin from 'docusaurus-plugin-openapi-docs'
import type { Options as BlogOptions } from '@docusaurus/plugin-content-blog'
import type { Options as PageOptions } from '@docusaurus/plugin-content-pages'

import tailwindPlugin from './plugins/tailwind-config.cjs'
import agentDiscoveryPlugin from './plugins/agent-discovery.cjs'
import archivedDocsPlugin from './plugins/archived-docs.cjs'
import buildMemoryPlugin from './plugins/build-memory.cjs'
import * as fs from 'fs'
import * as path from 'path'

// Load versions from versions.json if it exists (generated at build time)
const versionsPath = path.join(__dirname, 'versions.json')
const allVersions: string[] = fs.existsSync(versionsPath)
  ? JSON.parse(fs.readFileSync(versionsPath, 'utf-8'))
  : []

// Archived versions are not built. Their pages are the snapshot in static/docs.
// See "Archived versions" in the README.
const archivedVersions: string[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'archived-versions.json'), 'utf-8')
)
const versions = allVersions.filter((version) => !archivedVersions.includes(version))

// Build version configuration dynamically
// Trunk docs (current) are "Next" at /docs/next
// Highest version in versions.json (e.g., 1.11.x) is "Latest" at /docs (default)
// Previous versions are at /docs/v1.10, etc.
// Maintenance policy: latest + 1 previous minor versions are maintained
const hasVersions = versions.length > 0

// Extract major and minor version numbers from versions to determine ordering and maintenance status
const getVersion = (v: string): { major: number; minor: number } => {
  const match = v.match(/^(\d+)\.(\d+)/)
  return match
    ? { major: parseInt(match[1], 10), minor: parseInt(match[2], 10) }
    : { major: 0, minor: 0 }
}

// Sort versions by semver (major desc, then minor desc)
const sortedVersions = [...versions].sort((a, b) => {
  const vA = getVersion(a)
  const vB = getVersion(b)
  if (vB.major !== vA.major) return vB.major - vA.major
  return vB.minor - vA.minor
})

// Highest version is "latest", trunk (current) is "next"
const latestVersion = sortedVersions[0] || null
const latestVer = latestVersion ? getVersion(latestVersion) : { major: 0, minor: 0 }

// Final release of the previous major stays maintained through the transition
// (e.g. v1.11.x remains maintained after v2.0 ships as latest). sortedVersions is
// major-desc, so the first entry below the latest major is that major's newest release.
const prevMajorLatest = sortedVersions.find((v) => getVersion(v).major < latestVer.major) || null

const docsVersionConfig = hasVersions
  ? {
      lastVersion: latestVersion!, // The stable release is the default
      onlyIncludeVersions: [...versions, 'current'],
      versions: {
        current: {
          label: 'Next',
          path: 'next',
          banner: 'unreleased' as const
        },
        ...Object.fromEntries(
          versions.map((version) => {
            const ver = getVersion(version)
            const isLatest = version === latestVersion
            // Maintained (no banner): the latest major's current + previous minor,
            // plus the final release of the previous major (e.g. v1.11.x under v2.0).
            const isMaintained =
              ver.major > latestVer.major ||
              (ver.major === latestVer.major && ver.minor >= latestVer.minor - 1) ||
              version === prevMajorLatest

            return [
              version,
              {
                label: isLatest
                  ? `Latest (v${version.replace('.x', '')})`
                  : `v${version.replace('.x', '')}`,
                path: isLatest ? '' : `v${version.replace('.x', '')}`,
                banner: isMaintained ? ('none' as const) : ('unmaintained' as const)
              }
            ]
          })
        )
      }
    }
  : {
      // No versions generated - use current docs only (for local dev)
      lastVersion: 'current',
      versions: {
        current: {
          label: 'Latest',
          path: '',
          banner: 'none' as const
        }
      },
      onlyIncludeVersions: ['current']
    }

const config: Config = {
  title: 'Spice.ai OSS',
  tagline:
    'A portable SQL query and AI compute engine, written in Rust, for data-grounded apps and agents.',
  favicon: 'img/favicon.ico',

  // Set the production url of your site here
  url: 'https://spiceai.org',
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: '/',

  trailingSlash: false,

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'spiceai', // Usually your GitHub org/user name.
  projectName: 'docs', // Usually your repo name.

  onBrokenAnchors: 'throw',
  onBrokenLinks: 'throw',

  markdown: {
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'throw'
    }
  },

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en']
  },

  future: {
    v4: {
      removeLegacyPostBuildHeadAttribute: true // required
    },
    // `faster: true` without the Rspack persistent cache. See "Build memory" in the README.
    faster: {
      swcJsLoader: true,
      swcJsMinimizer: true,
      swcHtmlMinimizer: true,
      lightningCssMinimizer: true,
      mdxCrossCompilerCache: true,
      rspackBundler: true,
      rspackPersistentCache: false,
      ssgWorkerThreads: true,
      gitEagerVcs: true
    }
  },

  // Read by src/clientModules/webmcp.ts to search the latest docs version.
  customFields: {
    latestDocsVersion: latestVersion ?? 'current'
  },

  clientModules: ['./src/clientModules/webmcp.ts'],

  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: '/docs',
          path: 'docs',
          sidebarPath: 'sidebars.ts',
          onInlineTags: 'throw',
          docItemComponent: '@theme/ApiItem',
          editUrl: ({ versionDocsDirPath, docPath }) => {
            return `https://github.com/spiceai/docs/edit/trunk/website/${versionDocsDirPath}/${docPath}`
          },
          ...docsVersionConfig
        },
        blog: {
          path: 'blog',
          showLastUpdateAuthor: true,
          showLastUpdateTime: true,
          onInlineTags: 'throw',
          onUntruncatedBlogPosts: 'ignore',
          editUrl: ({ locale, blogDirPath, blogPath }) => {
            return `https://github.com/spiceai/docs/edit/trunk/website/${blogDirPath}/${blogPath}`
          },
          remarkPlugins: [],
          postsPerPage: 5,
          feedOptions: {
            type: 'all',
            description:
              'Keep up to date with upcoming Spice.ai OSS releases and articles by following our feed!',
            copyright: `Copyright © 2021-2026 Spice AI, Inc.`,
            xslt: true
          },
          blogTitle: 'Spice.ai OSS blog',
          blogDescription: 'Read blog posts about Spice.ai OSS from the team and community',
          blogSidebarCount: 'ALL',
          blogSidebarTitle: 'All Posts'
        } satisfies BlogOptions,
        pages: {
          remarkPlugins: [],
          showLastUpdateAuthor: true,
          showLastUpdateTime: true
        } satisfies PageOptions,
        theme: {
          customCss: ['./src/css/custom.css', './src/css/openapi.css', './src/css/preflight.css']
        },
        gtag: {
          trackingID: 'G-SST0X6NS37',
          anonymizeIP: true
        },
        sitemap: {
          lastmod: 'date',
          changefreq: 'weekly',
          priority: 0.5,
          ignorePatterns: ['/tags/**'],
          filename: 'sitemap.xml'
        }
      } satisfies Preset.Options
    ]
  ],
  themes: ['docusaurus-theme-openapi-docs', '@docusaurus/theme-mermaid'],
  themeConfig: {
    // SEO metadata configuration
    metadata: [
      {
        name: 'keywords',
        content:
          'spice, spice.ai, sql query engine, ai compute engine, data federation, data acceleration, rag, retrieval augmented generation, arrow flight, datafusion, duckdb, rust, llm, openai compatible, mcp server'
      },
      { name: 'author', content: 'Spice AI, Inc.' },
      { name: 'robots', content: 'index, follow' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: 'Spice.ai OSS' },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { property: 'og:image:alt', content: 'Spice.ai - SQL Query and AI Compute Engine' },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:site', content: '@spice_ai' },
      { name: 'twitter:creator', content: '@spice_ai' }
    ],
    announcementBar: {
      content: '<a href="/releases/v2.5.0-rc.1">Spice.ai OSS v2.5.0-rc.1</a> is now available! 🎉',
      backgroundColor: 'var(--announcement-bar-bg)',
      textColor: 'var(--announcement-bar-text)',
      isCloseable: true
    },
    navbar: {
      title: 'Spice.ai OSS',
      logo: {
        alt: 'Spice.ai OSS logo',
        src: 'img/logo.svg'
      },
      hideOnScroll: true,
      items: [
        {
          type: 'doc',
          position: 'left',
          docId: 'index',
          label: 'Docs'
        },
        {
          type: 'docSidebar',
          position: 'left',
          sidebarId: 'api',
          label: 'API'
        },
        { to: 'releases', label: 'Releases', position: 'left' },
        { to: 'cookbook', label: 'Cookbook', position: 'left' },
        { to: 'docs/reference/sql', label: 'SQL Reference', position: 'left' },
        // Version dropdown is only shown when versions exist
        ...(hasVersions
          ? [
              {
                type: 'docsVersionDropdown' as const,
                position: 'right' as const,
                dropdownActiveClassDisabled: true,
                // pathname:// makes a full page load: the archived pages are not routes of this app.
                dropdownItemsAfter: archivedVersions.map((version) => ({
                  to: `pathname:///docs/v${version.replace('.x', '')}`,
                  label: `v${version.replace('.x', '')}`,
                  target: '_self'
                }))
              }
            ]
          : []),
        {
          label: 'Try Spice Cloud',
          href: 'https://spice.ai/login',
          position: 'right'
        },
        {
          type: 'dropdown',
          label: 'Community',
          position: 'right',
          items: [
            { label: 'X', href: 'https://x.com/spice_ai' },
            { label: 'Slack', href: 'https://spice.ai/slack' },
            { label: 'YouTube', href: 'https://www.youtube.com/@spiceai' },
            { label: 'Blog', href: 'https://spice.ai/blog' }
          ]
        },
        {
          href: 'https://github.com/spiceai/spiceai',
          position: 'right',
          className: 'header-github-link',
          'aria-label': 'GitHub repository'
        }
      ]
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            {
              label: 'Getting Started',
              to: '/docs/getting-started'
            },
            {
              label: 'API',
              to: '/docs/api'
            },
            {
              label: 'CLI',
              to: '/docs/cli'
            },
            {
              label: 'SDKs',
              to: '/docs/sdks'
            }
          ]
        },
        {
          title: 'Community',
          items: [
            {
              label: 'Reddit',
              href: 'https://reddit.com/r/spiceai'
            },
            {
              label: 'Slack',
              href: 'https://spice.ai/slack'
            },
            {
              label: 'X',
              href: 'https://x.com/spice_ai'
            },
            {
              label: 'YouTube',
              href: 'https://www.youtube.com/@spiceai'
            }
          ]
        },
        {
          title: 'More',
          items: [
            {
              label: 'Blog',
              href: 'https://spice.ai/blog'
            },
            {
              label: 'GitHub',
              href: 'https://github.com/spiceai/spiceai'
            }
          ]
        }
      ],
      copyright: `Copyright © 2025 Spice AI, Inc.`
    },
    languageTabs: [
      {
        highlight: 'bash',
        language: 'curl',
        logoClass: 'curl'
      }
    ],
    prism: {
      theme: prismThemes.oneLight,
      darkTheme: prismThemes.gruvboxMaterialDark,
      additionalLanguages: ['bash', 'json', 'csharp']
    },
    algolia: {
      appId: '0SP8I8JTL8',
      apiKey: '72f66fe334ccd3c7db696a123d68735c',
      indexName: 'spiceai',
      contextualSearch: true
    }
  } satisfies Preset.ThemeConfig,

  headTags: [
    // Structured data for SEO (JSON-LD)
    {
      tagName: 'script',
      attributes: {
        type: 'application/ld+json'
      },
      innerHTML: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: 'Spice.ai OSS',
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Linux, macOS, Windows',
        description:
          'A portable SQL query and AI compute engine, written in Rust, for data-grounded apps and agents.',
        url: 'https://spiceai.org',
        downloadUrl: 'https://github.com/spiceai/spiceai/releases',
        softwareVersion: '1.10.0',
        author: {
          '@type': 'Organization',
          name: 'Spice AI, Inc.',
          url: 'https://spice.ai'
        },
        license: 'https://github.com/spiceai/spiceai/blob/trunk/LICENSE',
        programmingLanguage: 'Rust',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD'
        }
      })
    },
    {
      tagName: 'script',
      attributes: {
        type: 'application/ld+json'
      },
      innerHTML: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'Spice AI, Inc.',
        url: 'https://spice.ai',
        logo: 'https://spiceai.org/img/logo.svg',
        sameAs: [
          'https://github.com/spiceai',
          'https://x.com/spice_ai',
          'https://www.youtube.com/@spiceai',
          'https://www.linkedin.com/company/spiceai'
        ]
      })
    },
    {
      tagName: 'link',
      attributes: {
        rel: 'preconnect',
        href: 'https://fonts.googleapis.com'
      }
    },
    {
      tagName: 'link',
      attributes: {
        rel: 'preconnect',
        href: 'https://fonts.gstatic.com',
        crossorigin: 'true'
      }
    },
    {
      tagName: 'link',
      attributes: {
        href: 'https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;700&family=Roboto+Mono:ital,wght@0,100..700;1,100..700&display=swap',
        rel: 'stylesheet'
      }
    },
    {
      tagName: 'link',
      attributes: {
        rel: 'icon',
        type: 'image/png',
        sizes: '32x32',
        href: '/favicon-32x32.png'
      }
    },
    {
      tagName: 'link',
      attributes: {
        rel: 'icon',
        type: 'image/png',
        sizes: '16x16',
        href: '/favicon-16x16.png'
      }
    },
    {
      tagName: 'script',
      attributes: {
        type: 'text/javascript',
        id: 'hs-script-loader',
        async: 'true',
        defer: 'true',
        src: '//js.hs-scripts.com/46107967.js'
      }
    },
    // SEO: hreflang for language targeting
    {
      tagName: 'link',
      attributes: {
        rel: 'alternate',
        hreflang: 'en',
        href: 'https://spiceai.org'
      }
    },
    {
      tagName: 'link',
      attributes: {
        rel: 'alternate',
        hreflang: 'x-default',
        href: 'https://spiceai.org'
      }
    }
  ],

  plugins: [
    tailwindPlugin,
    [
      '@docusaurus/plugin-content-blog',
      {
        id: 'releases',
        path: 'releases',
        routeBasePath: 'releases',
        showLastUpdateAuthor: true,
        showLastUpdateTime: true,
        onInlineTags: 'throw',
        onUntruncatedBlogPosts: 'ignore',
        editUrl: ({ locale, blogDirPath, blogPath }) => {
          return `https://github.com/spiceai/docs/edit/trunk/website/${blogDirPath}/${blogPath}`
        },
        remarkPlugins: [],
        postsPerPage: 10,
        feedOptions: {
          type: 'all',
          description: 'Keep up to date with Spice.ai OSS releases by following our feed!',
          copyright: `Copyright © 2025-2026 Spice AI, Inc.`,
          xslt: true
        },
        blogTitle: 'Spice.ai OSS Releases',
        blogDescription: 'Spice.ai OSS release notes and announcements',
        blogSidebarCount: 'ALL',
        blogSidebarTitle: 'All Releases'
      } satisfies BlogOptions
    ],
    [
      'docusaurus-plugin-openapi-docs',
      {
        id: 'api',
        docsPluginId: 'classic',
        config: {
          spice: {
            proxy: 'http://localhost:8090',

            specPath: 'public/openapi.json',
            outputDir: 'docs/api/HTTP',
            sidebarOptions: {
              groupPathsBy: 'tag'
            }
          } satisfies OpenApiPlugin.Options
        }
      }
    ],
    [
      '@docusaurus/plugin-client-redirects',
      {
        redirects: [
          {
            from: '/blog',
            to: 'https://spice.ai/blog'
          },
          {
            from: '/blog/announcing-1.0-stable',
            to: 'https://spice.ai/blog/announcing-spice-ai-open-source-1-0-stable'
          },
          {
            from: '/blog/amazon-s3-vectors-with-spice',
            to: 'https://spice.ai/blog/getting-started-with-amazon-s3-vectors-and-spice'
          },
          {
            from: '/blog/releases/v1.10-0',
            to: '/releases/v1.10.0'
          },
          {
            from: '/query-federation',
            to: '/docs/features/query-federation'
          },
          {
            from: '/docs/next/features/large-language-models/evaluate',
            to: '/docs/next/features/large-language-models/decisions'
          },
          // The duckdb acceleration engine is removed in v2.5 (spiceai/spiceai#16124).
          {
            from: '/docs/next/components/data-accelerators/duckdb/deployment',
            to: '/docs/next/components/data-accelerators/duckdb'
          },
          // The postgres acceleration engine is removed in v2.5 (spiceai/spiceai#16294).
          {
            from: '/docs/next/components/data-accelerators/postgres/deployment',
            to: '/docs/next/components/data-accelerators/postgres'
          },
          // The sqlite acceleration engine is removed in v2.5 (spiceai/spiceai#16745).
          {
            from: '/docs/next/components/data-accelerators/sqlite/deployment',
            to: '/docs/next/components/data-accelerators/sqlite'
          },
          // The arrow acceleration engine is removed in v2.5 (spiceai/spiceai#16898).
          {
            from: '/docs/next/components/data-accelerators/arrow/deployment',
            to: '/docs/next/components/data-accelerators/arrow'
          },
          // Linked from the runtime's Bedrock reasoning_effort messages (spiceai/spiceai#15422).
          // The reasoning guidance is on the vNext page until a release ships it.
          {
            from: '/docs/components/models/aws-bedrock',
            to: '/docs/next/components/models/bedrock'
          },
          // 2021 blog posts
          {
            from: '/blog/a-new-class-of-applications-that-learn-and-adapt',
            to: 'https://spice.ai/blog/a-new-class-of-applications-that-learn-and-adapt'
          },
          {
            from: '/blog/2021/a-new-class-of-applications-that-learn-and-adapt',
            to: 'https://spice.ai/blog/a-new-class-of-applications-that-learn-and-adapt'
          },
          {
            from: '/blog/ai-needs-ai-ready-data',
            to: 'https://spice.ai/blog/ai-needs-ai-ready-data'
          },
          {
            from: '/blog/2021/ai-needs-ai-ready-data',
            to: 'https://spice.ai/blog/ai-needs-ai-ready-data'
          },
          {
            from: '/blog/making-apps-that-learn-and-adapt',
            to: 'https://spice.ai/blog/making-apps-that-learn-and-adapt'
          },
          {
            from: '/blog/2021/making-apps-that-learn-and-adapt',
            to: 'https://spice.ai/blog/making-apps-that-learn-and-adapt'
          },
          {
            from: '/blog/q-learning-reward-is-all-you-need',
            to: 'https://spice.ai/blog/q-learning-reward-is-all-you-need'
          },
          {
            from: '/blog/spiceais-approach-to-time-series-ai',
            to: 'https://spice.ai/blog/spiceais-approach-to-time-series-ai'
          },
          {
            from: '/blog/2021/spiceais-approach-to-time-series-ai',
            to: 'https://spice.ai/blog/spiceais-approach-to-time-series-ai'
          },
          {
            from: '/blog/spicepods-from-zero-to-hero',
            to: 'https://spice.ai/blog/spicepods-from-zero-to-hero'
          },
          {
            from: '/blog/2021/spicepods-from-zero-to-hero',
            to: 'https://spice.ai/blog/spicepods-from-zero-to-hero'
          },
          {
            from: '/blog/teaching-apps-how-to-learn-with-spicepods',
            to: 'https://spice.ai/blog/teaching-apps-how-to-learn-with-spicepods'
          },
          // 2022 blog posts
          {
            from: '/blog/adding-soft-actor-critic',
            to: 'https://spice.ai/blog/adding-soft-actor-critic'
          },
          {
            from: '/blog/building-on-apache-arrow-and-flight',
            to: 'https://spice.ai/blog/building-on-apache-arrow-and-flight'
          },
          {
            from: '/blog/what-data-informs-ai-driven-decision-making',
            to: 'https://spice.ai/blog/what-data-informs-ai-driven-decision-making'
          },
          {
            from: '/blog/2022/what-data-informs-ai-driven-decision-making',
            to: 'https://spice.ai/blog/what-data-informs-ai-driven-decision-making'
          },
          // 2024 blog posts
          {
            from: '/blog/adding-spice',
            to: 'https://spice.ai/blog/adding-spice-the-next-generation-of-spice-ai-oss'
          },
          {
            from: '/blog/2024/adding-spice',
            to: 'https://spice.ai/blog/adding-spice--the-next-generation-of-spice-ai-oss'
          },
          {
            from: '/federated-queries',
            to: '/docs/features/query-federation'
          },
          {
            from: '/data-ingestion',
            to: '/docs/features/data-ingestion'
          },
          {
            from: '/data-acceleration',
            to: '/docs/features/data-acceleration'
          },
          {
            from: '/monitoring',
            to: '/docs/features/observability'
          }
        ]
      }
    ],
    [
      '@signalwire/docusaurus-plugin-llms-txt',
      {
        siteTitle: 'Spice.ai OSS',
        siteDescription:
          'A portable SQL query and AI compute engine, written in Rust, for data-grounded apps and agents.',
        depth: 2,
        logLevel: 1,
        content: {
          includeBlog: false,
          includePages: true,
          includeDocs: true,
          includeVersionedDocs: false,
          enableLlmsFullTxt: true,
          // Served to agents that request text/markdown (functions/_middleware.js).
          enableMarkdownFiles: true,
          excludeRoutes: ['/tags/**', '/search', '/api/HTTP/**'],
          // The plugin's default selectors, then .main-wrapper for the homepage, which has no <main>
          // element. Without it, the homepage Markdown includes the navbar.
          contentSelectors: [
            '.theme-doc-markdown',
            'main .container .col',
            'main .theme-doc-wrapper',
            'article',
            'main .container',
            'main',
            '.main-wrapper'
          ]
        },
        optionalLinks: [
          {
            title: 'GitHub Repository',
            url: 'https://github.com/spiceai/spiceai',
            description: 'Spice.ai OSS source code and issue tracker'
          },
          {
            title: 'Cookbook',
            url: 'https://github.com/spiceai/cookbook',
            description: 'Ready-to-use recipes and examples for Spice.ai'
          },
          {
            title: 'Spice Cloud Platform',
            url: 'https://spice.ai',
            description: 'Managed cloud platform for Spice.ai'
          }
        ]
      }
    ],
    [
      agentDiscoveryPlugin,
      {
        openApiSpec: 'public/openapi.json',
        skillsRepository: 'spiceai/skills',
        // The commit of the spiceai/skills v2.3.2 release. A commit, unlike a tag, cannot be moved to
        // different content. Update it when a new skills release ships.
        skillsCommit: 'b9bab4ec4d6d4d046d550c9866a784c0e952c0e0'
      }
    ],
    [archivedDocsPlugin, { versions: archivedVersions }],
    buildMemoryPlugin
  ]
}

export default config
