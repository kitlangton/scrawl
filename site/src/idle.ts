// Runs `fn` once the page has loaded and the main thread is idle, so optional
// work (the 3D brush, the wet-ink shader, narration audio) never competes with
// the first paint. Returns a cancel function.
export function afterLoad(fn: () => void, timeout = 3000): () => void {
  let cancelled = false
  let idle: number | undefined
  const call = () => {
    if (!cancelled) fn()
  }
  const schedule = () => {
    idle = typeof requestIdleCallback === "function" ? requestIdleCallback(call, { timeout }) : window.setTimeout(call, 200)
  }
  if (document.readyState === "complete") schedule()
  else window.addEventListener("load", schedule, { once: true })
  return () => {
    cancelled = true
    window.removeEventListener("load", schedule)
    if (idle !== undefined) (typeof cancelIdleCallback === "function" ? cancelIdleCallback : window.clearTimeout)(idle)
  }
}

// Calls `fn` once afterLoad fires and `el` is within 200 px of the viewport, so parts far down the
// page don't render until someone scrolls to them. Returns a cancel function.
export function afterLoadNear(el: Element, fn: () => void): () => void {
  let io: IntersectionObserver | undefined
  const cancel = afterLoad(() => {
    io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io?.disconnect()
        fn()
      },
      { rootMargin: "200px 0px" },
    )
    io.observe(el)
  })
  return () => {
    cancel()
    io?.disconnect()
  }
}
