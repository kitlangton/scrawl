// The liquid-glass buttons on the stage: the displacement lens their SVG backdrop filter samples,
// and the pressed look while a pointer holds one down.

const supportsSvgBackdrop = () =>
  CSS.supports("backdrop-filter", "url(#scrawl-liquid-glass)") && /Chrome|Chromium|CriOS|Edg/i.test(navigator.userAgent) && !("GestureEvent" in window)

let lens: string | null | undefined

/** The lens as a data URL, or null where the browser can't use an SVG backdrop filter. */
export function lensDataUrl(): string | null {
  if (lens !== undefined) return lens
  lens = null
  if (!supportsSvgBackdrop()) return lens
  const w = 180
  const h = 52
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext("2d")
  if (!ctx) return lens
  const img = ctx.createImageData(w, h)
  const d = img.data
  const r = h / 2
  const bevel = 15
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = Math.max(r, Math.min(w - r, x))
      const dx = x - cx
      const dy = y - r
      const dist = Math.hypot(dx, dy)
      const edgeDist = r - dist
      let nx = 0
      let ny = 0
      if (edgeDist > 0 && edgeDist < bevel && dist > 1e-4) {
        const t = 1 - edgeDist / bevel
        const mag = t * t
        nx = (dx / dist) * mag
        ny = (dy / dist) * mag
      }
      const idx = (y * w + x) * 4
      d[idx] = Math.round(128 - nx * 124)
      d[idx + 1] = Math.round(128 - ny * 124)
      d[idx + 2] = 128
      d[idx + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  lens = canvas.toDataURL()
  return lens
}

/** Marks a liquid-glass button `pressed` while a pointer holds it down. Returns the detach function. */
export function watchPresses(): () => void {
  const down = (e: PointerEvent) => {
    const btn = (e.target as Element | null)?.closest?.(".liquid-glass")
    if (btn) btn.classList.add("pressed")
  }
  const clear = () => {
    for (const el of document.querySelectorAll(".liquid-glass.pressed")) el.classList.remove("pressed")
  }
  window.addEventListener("pointerdown", down, true)
  window.addEventListener("pointerup", clear, true)
  window.addEventListener("pointercancel", clear, true)
  window.addEventListener("blur", clear)
  return () => {
    window.removeEventListener("pointerdown", down, true)
    window.removeEventListener("pointerup", clear, true)
    window.removeEventListener("pointercancel", clear, true)
    window.removeEventListener("blur", clear)
  }
}

const SVG = "http://www.w3.org/2000/svg"

/** Fills `svg` with the liquid-glass filter: blur, refract through the lens, then saturate. */
export function fillGlassFilter(svg: SVGSVGElement, lens: string): () => void {
  const el = (tag: string, attrs: Record<string, string>, ...children: Array<Element>) => {
    const node = document.createElementNS(SVG, tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    node.append(...children)
    return node
  }
  const defs = el(
    "defs",
    {},
    el(
      "filter",
      {
        id: "scrawl-liquid-glass",
        x: "0%",
        y: "0%",
        width: "100%",
        height: "100%",
        filterUnits: "objectBoundingBox",
        primitiveUnits: "objectBoundingBox",
        "color-interpolation-filters": "sRGB",
      },
      el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: "0.06 0.2", edgeMode: "duplicate", result: "preblur" }),
      el("feImage", { href: lens, x: "0", y: "0", width: "1", height: "1", preserveAspectRatio: "none", result: "lens" }),
      el("feDisplacementMap", { in: "preblur", in2: "lens", scale: "0.075", xChannelSelector: "R", yChannelSelector: "G", result: "refracted" }),
      el("feGaussianBlur", { in: "refracted", stdDeviation: "0.015 0.05", edgeMode: "duplicate", result: "blurred" }),
      el("feColorMatrix", { in: "blurred", type: "saturate", values: "2.05", result: "saturated" }),
      el(
        "feComponentTransfer",
        { in: "saturated" },
        el("feFuncR", { type: "linear", slope: "1.22", intercept: "0.02" }),
        el("feFuncG", { type: "linear", slope: "1.22", intercept: "0.02" }),
        el("feFuncB", { type: "linear", slope: "1.24", intercept: "0.025" }),
      ),
    ),
  )
  svg.append(defs)
  return () => defs.remove()
}
