import { test, expect } from '@playwright/test'
test('图片加载、放大中心、缩放和移出',async({page})=>{
 await page.goto('/login')
 const art=page.locator('.anatomy-art')
 await expect(page.locator('.auth-card')).toHaveCSS('opacity','1')
 const image=await art.evaluate(el=>getComputedStyle(el,'::before').backgroundImage.slice(5,-2))
 expect((await page.request.get(image)).ok()).toBe(true)
 for(const size of [{width:1280,height:800},{width:1024,height:700}]){
  await page.setViewportSize(size)
  const r=(await art.boundingBox())!
  expect(r).toEqual({x:0,y:0,...size})
  expect(await art.evaluate(el=>getComputedStyle(el,'::before').filter)).toBe('blur(3.5px)')
  const x=r.x+r.width*.65,y=r.y+r.height*.53
  await page.mouse.move(x,y)
  await expect(art).toHaveAttribute('data-active','')
  await expect.poll(async()=>art.evaluate(el=>{
   const r=el.getBoundingClientRect(),s=getComputedStyle(el)
   return Math.abs(parseFloat(s.getPropertyValue('--lens-x'))-r.width*.65)+Math.abs(parseFloat(s.getPropertyValue('--lens-y'))-r.height*.53)
  })).toBeLessThan(1)
  const lens=await page.locator('.anatomy-lens').evaluate(el=>({base:getComputedStyle(el.parentElement!,'::before').backgroundSize,zoom:getComputedStyle(el,'::before').backgroundSize,transform:getComputedStyle(el,'::before').transform,pointer:getComputedStyle(el.parentElement!).pointerEvents}))
  expect(lens.base).toBe(lens.zoom);expect(lens.transform).toContain('1.85');expect(lens.pointer).toBe('none')
 }
 await page.mouse.move(5,5)
 await expect(art).toHaveAttribute('data-active','')
 await page.locator('html').dispatchEvent('pointerout', { pointerType: 'mouse', relatedTarget: null })
 await expect(art).not.toHaveAttribute('data-active','')
})
test('触屏不显示放大镜',async({browser})=>{
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 const page=await context.newPage();await page.goto('/login')
 await page.locator('.auth-story').tap()
 await expect(page.locator('.anatomy-art')).not.toHaveAttribute('data-active','')
 await expect(page.getByLabel('手机号')).toBeVisible()
 await context.close()
})
