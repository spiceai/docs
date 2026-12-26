// Reports the peak memory of the build, and fails the build when BUILD_MEMORY_BUDGET_MIB is set
// and the peak is over it. See "Build memory" in the repository README.

module.exports = function buildMemoryPlugin() {
  return {
    name: 'build-memory',
    async postBuild() {
      const peakMiB = Math.round(process.resourceUsage().maxRSS / 1024)
      const budget = process.env.BUILD_MEMORY_BUDGET_MIB
      if (budget === undefined || budget === '') {
        console.log(`[INFO] Peak build memory: ${peakMiB} MiB`)
        return
      }
      const budgetMiB = Number(budget)
      if (!Number.isFinite(budgetMiB) || budgetMiB <= 0) {
        throw new Error(
          `build-memory: BUILD_MEMORY_BUDGET_MIB must be a positive number, not ${budget}`
        )
      }
      console.log(`[INFO] Peak build memory: ${peakMiB} MiB (budget ${budgetMiB} MiB)`)
      if (peakMiB > budgetMiB) {
        throw new Error(
          `build-memory: the build peaked at ${peakMiB} MiB, over the ${budgetMiB} MiB budget. ` +
            'The Cloudflare Pages build runs out of memory near this level. ' +
            'See "Build memory" in the repository README.'
        )
      }
    }
  }
}
