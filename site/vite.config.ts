import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { Result } from "effect"
import { agentFiles, jsonLd } from "./scripts/agent-files.ts"
import { MAP_DIR } from "./scripts/feature-audit.ts"

const TYPES: Record<string, string> = { ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8" }

// llms.txt, llms-full.txt and skill.md at the site root, plus the JSON-LD in index.html.
function forAgents(): Plugin {
  return {
    name: "scrawl-agent-files",
    transformIndexHtml: () => [{ tag: "script", attrs: { type: "application/ld+json" }, children: jsonLd(), injectTo: "head" }],
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split("?")[0]?.slice(1) ?? ""
        const files = agentFiles()
        if (Result.isFailure(files)) return next(files.failure)
        const file = files.success[name]
        if (file === undefined) return next()
        res.setHeader("Content-Type", TYPES[name.slice(name.lastIndexOf("."))] ?? "text/plain; charset=utf-8")
        res.end(file)
      })
    },
    generateBundle() {
      if (this.environment?.config.build.ssr) return
      const files = agentFiles()
      // A missing README section fails the build with its message.
      if (Result.isFailure(files)) return this.error(files.failure.message)
      for (const [fileName, source] of Object.entries(files.success)) this.emitFile({ type: "asset", fileName, source })
    },
  }
}

// The feature map in dev; scripts/prerender.ts writes it for builds.
function featureMap(): Plugin {
  return {
    name: "scrawl-feature-map",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split("?")[0] ?? ""
        if (path !== `/${MAP_DIR}` && path !== `/${MAP_DIR}/`) return next()
        const { audit } = await server.ssrLoadModule("/scripts/feature-audit.ts")
        const { mapPage } = await server.ssrLoadModule("/src/map/page.tsx")
        res.setHeader("Content-Type", "text/html; charset=utf-8")
        res.end(mapPage(audit()))
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), forAgents(), featureMap()],
  // three.js lives in the lazily loaded hero brush chunk.
  build: { chunkSizeWarningLimit: 700 },
  // Previews are shared over Tailscale (studio.*.ts.net).
  server: { allowedHosts: [".ts.net"] },
  preview: { allowedHosts: [".ts.net"] },
})
