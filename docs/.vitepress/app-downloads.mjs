// Only published app packages count. The first release predates the current
// installer and portable naming scheme and used a different version number.
const appFile = /^poe2?-price-checker-(?:setup-)?\d+\.\d+\.\d+\.exe$/i
const original = 'Poe2.Price.Checker.0.15.4.exe'
const releases = 'https://api.github.com/repos/CyanBalloon/poe-price-checker/releases'

export async function getAppDownloads(request = fetch) {
  const seen = new Set()
  let total = 0
  for (let page = 1; ; page++) {
    const response = await request(releases + '?per_page=100&page=' + page, {
      signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) throw new Error('GitHub releases returned HTTP ' + response.status)
    const batch = await response.json()
    if (!Array.isArray(batch)) throw new Error('Invalid GitHub releases response')
    for (const release of batch) {
      if (release.draft) continue
      for (const asset of release.assets) {
        if (asset.state !== 'uploaded' || seen.has(asset.id)) continue
        if (asset.name !== original && !appFile.test(asset.name)) continue
        if (!Number.isSafeInteger(asset.download_count) || asset.download_count < 0) {
          throw new Error('Invalid download count for ' + asset.name)
        }
        seen.add(asset.id)
        total += asset.download_count
      }
    }
    if (batch.length < 100) break
  }
  if (!seen.size) throw new Error('No published app packages found')
  return total
}

export function formatDownloads(count) {
  return count.toLocaleString('en-US')
}
