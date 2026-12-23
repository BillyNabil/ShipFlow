import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
test('OpenAPI documentation and public tracking', async ({ page, browser }) => {
  await page.goto('/')
  const label = await page
    .getByRole('button', { name: /^Detail SF/ })
    .first()
    .innerText()
  const guest = await browser.newPage()
  await guest.goto('http://127.0.0.1:8741/#/lacak/' + label)
  await expect(guest.getByRole('heading', { name: label })).toBeVisible()
  await expect(guest.getByRole('link', { name: 'Gudang', exact: true })).toHaveCount(0)
  await expect(guest.getByText(/Jl. Contoh/)).toHaveCount(0)
  await guest.close()
  await page.goto('/docs/')
  await expect(page.getByRole('heading', { name: /ShipFlow API/ })).toBeVisible()
  await expect(page.locator('.opblock')).toHaveCount(16)
})
test('dashboard and phone layout', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Pengiriman terbaru' })).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(7)
  await expect(page.getByRole('heading', { name: 'Volume pengiriman' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: 'test-results/desktop.png', fullPage: true })
  await page.getByLabel('Rentang waktu').selectOption('30')
  await expect(page.getByRole('group', { name: 'Pengiriman per hari' }).getByRole('button')).toHaveCount(
    30,
  )
  await page.getByLabel('Rentang waktu').selectOption('7')
  await expect(page.getByRole('group', { name: 'Pengiriman per hari' }).getByRole('button')).toHaveCount(
    7,
  )
  for (const width of [1280, 1008, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 845 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width === 390 || width === 1280)
      await page.screenshot({ path: 'test-results/dashboard-' + width + '.png', fullPage: true })
  }
  await page.getByRole('button', { name: 'Buka navigasi' }).click()
  await page.getByRole('link', { name: 'Gudang', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Persediaan' })).toBeVisible()
  expect(errors).toEqual([])
})

test('pack, hand off, fail and return one order', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Buat pesanan' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Nama penerima').fill('Sinta Uji')
  await dlg.getByLabel('Kota tujuan').fill('Bandung')
  await dlg.getByLabel('Alamat lengkap').fill('Jl. Contoh 001')
  await expect(dlg.getByText(/Tersedia .*unit/)).toBeVisible()
  await dlg.getByRole('button', { name: 'Buat pesanan' }).click()
  await expect(dlg.getByText('Sinta Uji')).toBeVisible()
  const awb = await dlg.getByRole('heading', { name: /^SF/ }).innerText()
  await dlg.getByRole('button', { name: 'Lihat label' }).click()
  await expect(dlg.getByText(awb)).toBeVisible()
  await expect(dlg.getByRole('article').locator('svg')).toBeVisible()
  await page.pdf({ path: 'test-results/label.pdf', preferCSSPageSize: true })
  await dlg.getByRole('button', { name: 'Kembali' }).click()
  for (const action of ['Selesai dikemas', 'Serahkan ke kurir', 'Gagal antar', 'Terima retur']) {
    await dlg.getByRole('button', { name: action, exact: true }).click()
    if (action === 'Gagal antar')
      await dlg.getByPlaceholder('Alasan gagal antar').fill('Tidak ada penerima')
    await dlg.getByRole('button', { name: 'Konfirmasi status' }).click()
  }
  await expect(dlg.getByText('Diretur').first()).toBeVisible()
  await dlg.getByRole('button', { name: 'Lacak resi' }).click()
  await expect(page.getByRole('heading', { name: awb })).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveCount(5)
  await page.getByRole('link', { name: 'Gudang', exact: true }).click()
  await expect(page.getByText('Stok kembali ' + awb)).toBeVisible()
  await page.getByRole('button', { name: 'Tambah stok BOX-01' }).click()
  await dlg.getByLabel('Jumlah masuk').fill('12')
  await dlg.getByLabel('Keterangan').fill('Barang uji baru')
  await dlg.getByRole('button', { name: 'Simpan stok' }).click()
  await expect(page.getByText('Barang uji baru')).toBeVisible()
})
test('bulk import, duplicate detection and permissions', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Impor CSV' }).click()
  const store = 'T' + Date.now()
  const csv = readFileSync('../samples/orders.csv', 'utf-8').replaceAll('STORE01', store)
  for (let pass = 0; pass < 2; pass++) {
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'impor.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await page.getByRole('button', { name: 'Mulai impor' }).click()
    await expect(page.getByText('100 dari 100 baris diproses', { exact: false })).toBeVisible({
      timeout: 22000,
    })
    await expect(page.getByRole('heading', { name: pass ? '95' : '90', exact: true })).toBeVisible()
    await page.getByLabel('Hasil impor').selectOption('INVALID')
    await expect(page.getByRole('row')).toHaveCount(6)
    await page.getByRole('button', { name: 'Semua impor' }).click()
  }
  await page.getByRole('button', { name: 'Akun dan peran' }).click()
  await page.getByRole('combobox', { name: 'Peran' }).selectOption('courier')
  await page.getByRole('button', { name: 'Gunakan peran' }).click()
  await page.getByRole('link', { name: 'Pesanan', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Pesanan' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Buat pesanan' })).toHaveCount(0)
})
