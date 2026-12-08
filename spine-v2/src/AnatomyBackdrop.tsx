import { useEffect, useRef } from 'react'

/** Both layers share the same cover crop. Scaling about the pointer keeps that source pixel fixed. */
export function AnatomyBackdrop() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const layer = ref.current
    const region = document.documentElement
    if (!layer || !region) return
    const fine = matchMedia('(any-hover: hover) and (any-pointer: fine)')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, active = false, clientX = 0, clientY = 0, x = 0, y = 0
    function hide() {
      active = false
      cancelAnimationFrame(frame)
      frame = 0
      layer!.removeAttribute('data-active')
    }
    function paint() {
      frame = 0
      const rect = layer!.getBoundingClientRect()
      const tx = clientX - rect.left, ty = clientY - rect.top
      if (!fine.matches || tx < 0 || ty < 0 || tx >= rect.width || ty >= rect.height) return hide()
      const weight = !active || reduced.matches ? 1 : .78
      x += (tx - x) * weight
      y += (ty - y) * weight
      active = true
      layer!.style.setProperty('--lens-x', x + 'px')
      layer!.style.setProperty('--lens-y', y + 'px')
      layer!.setAttribute('data-active', '')
      if (Math.abs(tx-x) + Math.abs(ty-y) > .15) schedule()
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(paint)
    }
    function move(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || !fine.matches) return hide()
      clientX = event.clientX
      clientY = event.clientY
      schedule()
    }
    function leave(event: PointerEvent) { if (!event.relatedTarget) hide() }
    function reposition() { if (active) schedule() }
    const observer = new ResizeObserver(reposition)
    observer.observe(region)
    region.addEventListener('pointermove', move)
    region.addEventListener('pointerout', leave)
    region.addEventListener('pointercancel', hide)
    window.addEventListener('blur', hide)
    window.addEventListener('scroll', reposition, true)
    fine.addEventListener('change', hide)
    return () => {
      hide()
      observer.disconnect()
      region.removeEventListener('pointermove', move)
      region.removeEventListener('pointerout', leave)
      region.removeEventListener('pointercancel', hide)
      window.removeEventListener('blur', hide)
      window.removeEventListener('scroll', reposition, true)
      fine.removeEventListener('change', hide)
    }
  }, [])
  return <div ref={ref} className="anatomy-art" aria-hidden="true"><div className="anatomy-lens"/></div>
}
