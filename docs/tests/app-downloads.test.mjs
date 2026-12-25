import assert from 'node:assert/strict'
import test from 'node:test'
import { formatDownloads, getAppDownloads } from '../.vitepress/app-downloads.mjs'

const asset = (id, name, downloads) => ({ id, name, download_count: downloads, state: 'uploaded' })
const installer = asset(1, 'poe-price-checker-setup-1.1.21.exe', 12)
const portable = asset(2, 'poe-price-checker-1.1.21.exe', 7)
const serve = (...releases) => async () => Response.json(releases)

test('counts only app executables from all three naming schemes', async () => {
  const count = await getAppDownloads(serve(
    { assets: [installer, portable, asset(3, 'latest.yml', 100), asset(4, 'portable.yml', 100),
      asset(5, installer.name + '.blockmap', 100), asset(6, 'portable-updater.exe', 100),
      asset(7, 'clicker.exe', 100), asset(8, 'source.zip', 100)] },
    { assets: [asset(9, 'Poe2-Price-Checker-Setup-1.0.6.exe', 30), asset(10, 'Poe2-Price-Checker-1.0.6.exe', 9)] },
    { assets: [asset(11, 'Poe2.Price.Checker.0.15.4.exe', 5)] }
  ))
  assert.equal(count, 63)
  assert.equal(formatDownloads(12345), '12,345')
})

test('ignores drafts and unfinished uploads but accepts an actual zero', async () => {
  const count = await getAppDownloads(serve(
    { draft: true, assets: [installer] },
    { assets: [{ ...portable, state: 'starter' }, { ...installer, download_count: 0 }] }
  ))
  assert.equal(count, 0)
})

test('paginates and avoids double counting when releases move between pages', async () => {
  const pages = []
  const count = await getAppDownloads(async url => {
    const query = new URL(url).searchParams
    assert.equal(query.get('per_page'), '100')
    pages.push(query.get('page'))
    return Response.json(pages.length === 1
      ? [...Array(99).fill({ assets: [] }), { assets: [installer] }]
      : [{ assets: [installer, portable] }])
  })
  assert.equal(count, 19)
  assert.deepEqual(pages, ['1', '2'])
})

test('never treats missing or partial API results as a fresh total', async () => {
  await assert.rejects(getAppDownloads(serve()), /No published/)
  await assert.rejects(getAppDownloads(serve({ assets: [{ ...installer, download_count: null }] })), /Invalid download/)
  await assert.rejects(getAppDownloads(async url => url.endsWith('page=1')
    ? Response.json(Array(100).fill({ assets: [installer] }))
    : new Response('', { status: 403 })), /HTTP 403/)
})
