/**
 * The site in Chromium for the browser checks of its Mounts: the Vite dev server on a free port in
 * 4184-4189. Each check opens a fresh page and closes everything it started.
 */
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import { createServer, type ViteDevServer } from "vite"

const site = join(import.meta.dirname, "..", "..")

const listen = async (port: number): Promise<ViteDevServer> => {
  const server = await createServer({ configFile: join(site, "vite.config.ts"), root: site, logLevel: "error", server: { port, strictPort: true, host: "127.0.0.1" } })
  // A server that could not listen closes before the error goes on.
  return server.listen().catch((error: unknown) => server.close().then(() => Promise.reject(error)))
}

// A taken port rejects: try the next one. The last one's error is the check's.
const devServer = (port = 4184): Promise<ViteDevServer> => (port >= 4189 ? listen(port) : listen(port).catch(() => devServer(port + 1)))

/** Opens `path` on a fresh dev server in Chromium and runs `f` on the page. */
export const withPage = async (path: string, f: (page: Page) => Promise<void>, viewport = { width: 1280, height: 900 }) => {
  const server = await devServer()
  const browser = await chromium.launch({ args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] })
  try {
    const page = await browser.newPage({ viewport })
    const base = server.resolvedUrls?.local[0] ?? "http://127.0.0.1:4184/"
    await page.goto(new URL(path, base).toString())
    await f(page)
  } finally {
    await browser.close()
    await server.close()
  }
}
