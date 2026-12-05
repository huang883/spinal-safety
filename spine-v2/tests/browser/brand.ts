import { expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const logoSha256 = '8587198af7759822c07027d41c8bf4df03ff0b0e97795366ca7aa55a51227d64'

export async function checkBrand(page: Page, capture?: string) {
  const previous = page.viewportSize()
  const logo = page.locator('header .brand img')
  await expect(logo).toBeVisible()
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/brand-icon.svg')
  await expect(logo).toHaveCSS('object-fit', 'contain')
  await expect(logo).toHaveCSS('filter', 'none')
  await logo.evaluate(el => (el as HTMLImageElement).decode())
  const dir = process.env.SPINE_CAPTURE_DIR
  for (const width of [1280, 390, 360, 861, 985]) {
    await page.setViewportSize({ width, height: 844 })
    const box = (await logo.boundingBox())!
    expect(box.width / box.height).toBeCloseTo(1726 / 2022, 2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    if (capture && dir && [390, 1280].includes(width)) {
      await mkdir(dir, { recursive: true })
      await page.screenshot({ path: join(dir, capture+'-'+width+'.png'), fullPage: true, animations: 'disabled' })
    }
  }
  if (previous) await page.setViewportSize(previous)
}

export async function checkBrandBytes(page: Page) {
  const src = await page.locator('.brand img').evaluate(el => (el as HTMLImageElement).currentSrc)
  const bytes = await (await page.request.get(src)).body()
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(logoSha256)
  const icon = await (await page.request.get('/brand-icon.svg')).text()
  expect(icon.includes('preserveAspectRatio="xMidYMid meet"')).toBe(true)
  expect(icon.includes('data:image/webp;base64,' + bytes.toString('base64'))).toBe(true)
  // Decode and render the self-contained icon. Detect a blank nested image at tab sizes.
  const rendered = await page.evaluate(async () => {
    const image = new Image()
    image.src = '/brand-icon.svg'
    await image.decode()
    return [16, 32, 64].map(size => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0, size, size)
      const pixels = ctx.getImageData(0, 0, size, size).data
      let green = false, blue = false
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 1] - pixels[i + 2] > 40) green = true
        if (pixels[i + 2] - pixels[i] > 70) blue = true
      }
      return green && blue
    })
  })
  expect(rendered).toEqual([true, true, true])
}
