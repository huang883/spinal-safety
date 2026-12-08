import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`账号光效不阻挡 ${viewport.width}px 表单和键盘操作`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: '欢迎回来' })).toBeVisible()
    const light = page.locator('.auth-light')
    const card = page.locator('.auth-card')
    await expect(light).toHaveAttribute('aria-hidden', 'true')
    await expect(light).toHaveCSS('pointer-events', 'none')
    await expect(light.locator('span').first()).toHaveCSS('animation-name', 'auth-drift')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
    const story = (await page.locator('.auth-story').boundingBox())!
    const form = (await card.boundingBox())!
    if (viewport.width < 760) expect(form.y).toBeLessThan(story.y)
    else expect(story.x + story.width).toBeLessThan(form.x)

    const capture = process.env.SPINE_AUTH_CAPTURE_DIR
    if (capture) {
      await mkdir(capture, { recursive: true })
      await expect(card).toHaveCSS('opacity', '1')
      await page.screenshot({ path: join(capture, `login-${viewport.width}.png`), fullPage: true })
    }

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(light.locator('span').first()).toHaveCSS('animation-name', 'none')
    await expect(card).toHaveCSS('animation-name', 'none')
    const phone = page.getByLabel('手机号')
    const password = page.getByLabel('密码')
    await phone.focus()
    await page.keyboard.press('Tab')
    await expect(password).toBeFocused()
    await password.fill('test-only')
    await page.getByRole('button', { name: '显示输入内容' }).click()
    await expect(password).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: '隐藏输入内容' }).click()
    await expect(password).toHaveAttribute('type', 'password')
    await expect(password).toHaveValue('test-only')
    const register = page.getByRole('link', { name: '去注册' })
    await expect(register).toHaveClass(/\bbutton\b/)
    await expect(page.locator('.auth-switch p')).toHaveText('首次使用？先创建一个账号。')
    await register.click()
    await expect(page).toHaveURL('/register')
    await expect(page.getByRole('heading', { name: '创建账号' })).toBeVisible()
    await page.getByRole('link', { name: '去登录' }).click()
    await expect(page).toHaveURL('/login')
  })
}
