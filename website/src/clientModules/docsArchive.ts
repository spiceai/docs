// Registered only by docusaurus.config.archive.ts. The snapshot of the archived versions is an app
// that has only those versions as routes. Every other path belongs to the live site, so the
// browser loads it from the server. See "Archived versions" in the README.
import type { ClientModule } from '@docusaurus/types'
import ExecutionEnvironment from '@docusaurus/ExecutionEnvironment'
import globalData from '@generated/globalData'

const docsData = globalData['docusaurus-plugin-content-docs'].default as {
  versions: { path: string }[]
}
const versionPaths = docsData.versions.map((version) => version.path)

const isArchived = (pathname: string) =>
  versionPaths.some((path) => pathname === path || pathname.startsWith(`${path}/`))

// Keeps a click on a link to a live page from the router, so that the browser follows the link.
function onClick(event: MouseEvent) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return
  }
  const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
  const target = anchor?.getAttribute('target')
  if (!anchor || (target && target !== '_self')) {
    return
  }
  const url = new URL(anchor.getAttribute('href') ?? '', window.location.href)
  if (url.origin === window.location.origin && !isArchived(url.pathname)) {
    event.stopPropagation()
  }
}

if (ExecutionEnvironment.canUseDOM) {
  document.addEventListener('click', onClick, true)
}

const clientModule: ClientModule = {
  // A navigation to a live page that did not start from a link.
  onRouteUpdate({ location, previousLocation }) {
    if (!previousLocation || isArchived(location.pathname)) {
      return
    }
    // The router has already put the live URL in the session history, in an entry that shares
    // this document. A reload would keep that sharing, and Back would then stay in the live app,
    // on a path it does not have. Replacing the entry gives the live page its own document.
    // Restoring the previous URL first makes the replacement a page load when the live URL has
    // a fragment.
    const liveUrl = window.location.href
    const { pathname, search, hash } = previousLocation
    window.history.replaceState(window.history.state, '', `${pathname}${search}${hash}`)
    window.location.replace(liveUrl)
  }
}

export default clientModule
