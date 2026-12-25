import { appendFile, writeFile } from 'node:fs/promises'
import { getAppDownloads, formatDownloads } from '../.vitepress/app-downloads.mjs'

const token = process.env.GITHUB_TOKEN
const count = await getAppDownloads((url, options) => fetch(url, {
  ...options,
  headers: token ? { Authorization: 'Bearer ' + token } : {}
}))
const value = formatDownloads(count)
const width = 124 + Math.max(44, 18 + value.length * 8)
const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" role="img" aria-label="${value} app downloads">
  <title>${value} app downloads across all GitHub releases</title>
  <rect width="${width}" height="24" rx="5" fill="#efc98e"/>
  <path fill="#2c2822" d="M5 0H124V24H5Q0 24 0 19V5Q0 0 5 0Z"/>
  <path stroke="#efc98e" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none" d="M15 6v8m-3-3 3 3 3-3m-8 4v3h10v-3"/>
  <g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">
    <text x="73" y="16" fill="#f5efe5">App downloads</text>
    <text x="${(124 + width) / 2}" y="16" font-weight="bold" fill="#231a10">${value}</text>
  </g>
</svg>
`

// Scheduled checks should not redeploy the entire site for an unchanged badge.
let deploy = true
if (process.env.GITHUB_EVENT_NAME === 'schedule') {
  try {
    const current = await fetch('https://poe2pricechecker.com/app-downloads.svg', {
      signal: AbortSignal.timeout(10000), cache: 'no-cache'
    })
    deploy = !current.ok || (await current.text()).trim() !== badge.trim()
  } catch {
    console.warn('Could not check the published badge. Rebuilding the site.')
  }
}
await writeFile(new URL('../public/app-downloads.svg', import.meta.url), badge)
console.log(value + ' app downloads. ' + (deploy ? 'Badge ready.' : 'Badge unchanged.'))
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, `count=${count}\ndeploy=${deploy}\n`)
}
