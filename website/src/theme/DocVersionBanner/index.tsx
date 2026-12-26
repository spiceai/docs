import React, { type ReactNode } from 'react'
import clsx from 'clsx'
import DocVersionBanner from '@theme-original/DocVersionBanner'
import type DocVersionBannerType from '@theme/DocVersionBanner'
import type { WrapperProps } from '@docusaurus/types'
import useBaseUrl from '@docusaurus/useBaseUrl'
import useDocusaurusContext from '@docusaurus/useDocusaurusContext'
import { useDocsVersion } from '@docusaurus/plugin-content-docs/client'
import { ThemeClassNames } from '@docusaurus/theme-common'
import Admonition from '@theme/Admonition'

type Props = WrapperProps<typeof DocVersionBannerType>

// In the snapshot of the archived versions, the latest version that the original banner links to
// is the newest archived one. This banner links to the live site instead, with a full page load.
function ArchivedVersionBanner({ className }: Props): ReactNode {
  const { siteConfig } = useDocusaurusContext()
  const version = useDocsVersion()
  const latestDocs = useBaseUrl('/docs')

  return (
    <div
      className={clsx(
        className,
        ThemeClassNames.docs.docVersionBanner,
        'alert alert--warning margin-bottom--md'
      )}
      role='alert'
    >
      <div>
        This is documentation for {siteConfig.title} <b>{version.label}</b>, which is no longer
        actively maintained.
      </div>
      <div className='margin-top--md'>
        For up-to-date documentation, see the{' '}
        <b>
          <a href={latestDocs}>latest version</a>
        </b>
        .
      </div>
    </div>
  )
}

export default function DocVersionBannerWrapper(props: Props): ReactNode {
  const { siteConfig } = useDocusaurusContext()
  const version = useDocsVersion()

  // Show enterprise support message for unmaintained versions
  const isUnmaintained = version?.banner === 'unmaintained'
  const isArchive = siteConfig.customFields?.docsArchive === true

  return (
    <>
      {isArchive ? <ArchivedVersionBanner {...props} /> : <DocVersionBanner {...props} />}
      {isUnmaintained && (
        <Admonition type='tip' title='Enterprise Support Available'>
          <a href='https://spice.ai/pricing' target='_blank' rel='noopener noreferrer'>
            Spice.ai Enterprise
          </a>{' '}
          provides full support for up to 3 years from the release date.
        </Admonition>
      )}
    </>
  )
}
