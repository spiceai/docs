// Builds the snapshot of the versions in archived-versions.json. archive-docs.sh runs this
// configuration. See "Archived versions" in the README.
import type { Config } from '@docusaurus/types'
import type * as Preset from '@docusaurus/preset-classic'
import * as fs from 'fs'
import * as path from 'path'

import base from './docusaurus.config'
import buildMemoryPlugin from './plugins/build-memory.cjs'
import tailwindPlugin from './plugins/tailwind-config.cjs'

const archivedVersions: string[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'archived-versions.json'), 'utf-8')
)
const versionPath = (version: string) => `v${version.replace('.x', '')}`

const [presetName, presetOptions] = base.presets![0] as [string, Preset.Options]
const themeConfig = base.themeConfig as Preset.ThemeConfig

const navbarItems = themeConfig.navbar!.items!.map((item) =>
  item.type === 'docsVersionDropdown'
    ? { ...item, dropdownItemsBefore: [{ label: 'Latest', to: '/docs' }], dropdownItemsAfter: [] }
    : item
)

const config: Config = {
  ...base,
  onBrokenLinks: 'ignore',
  onBrokenAnchors: 'ignore',
  customFields: { ...base.customFields, docsArchive: true },
  clientModules: ['./src/clientModules/docsArchive.ts'],
  presets: [
    [
      presetName,
      {
        ...presetOptions,
        docs: {
          ...presetOptions.docs,
          lastVersion: archivedVersions[0],
          onlyIncludeVersions: archivedVersions,
          versions: Object.fromEntries(
            archivedVersions.map((version) => [
              version,
              {
                label: versionPath(version),
                path: versionPath(version),
                banner: 'unmaintained' as const
              }
            ])
          )
        },
        blog: false,
        pages: false,
        sitemap: false
      } satisfies Preset.Options
    ]
  ],
  themeConfig: {
    ...themeConfig,
    announcementBar: undefined,
    navbar: { ...themeConfig.navbar, items: navbarItems }
  } satisfies Preset.ThemeConfig,
  plugins: [
    tailwindPlugin,
    ...base.plugins!.filter(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'docusaurus-plugin-openapi-docs'
    ),
    buildMemoryPlugin
  ]
}

export default config
