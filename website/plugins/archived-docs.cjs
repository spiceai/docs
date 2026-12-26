// Fails the build when a version in archived-versions.json has no snapshot in static/docs, so that
// archiving a version cannot remove its pages. See "Archived versions" in the repository README.

const fs = require('fs')
const path = require('path')

module.exports = function archivedDocsPlugin(context, options) {
  for (const version of options.versions) {
    const page = path.join('static', 'docs', `v${version.replace('.x', '')}.html`)
    if (!fs.existsSync(path.join(context.siteDir, page))) {
      throw new Error(
        `archived-docs: ${version} is in archived-versions.json but ${page} does not exist. ` +
          'Run ./archive-docs.sh to build the snapshot.'
      )
    }
  }
  return { name: 'archived-docs' }
}
