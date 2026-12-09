import { copyFileSync } from "node:fs"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { viteSingleFile } from "vite-plugin-singlefile"

// 에디터와 MTX-5 시뮬레이터(--mode virtual)를 각각 파일 하나로 만들어 상위 폴더에 복사한다. 두 파일 모두 밖으로 아무것도 보내지 않는다.
const standalone = (page: string, output: string, policy: string): Plugin => ({
  name: "standalone",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" + policy },
      injectTo: "head-prepend",
    },
  ],
  closeBundle: () => copyFileSync(resolve(import.meta.dirname, `dist/${page}`), resolve(import.meta.dirname, `../${output}`)),
})

// 개발 서버의 첫 화면은 시뮬레이터이다. 에디터만 열 때는 mtx5_editor.html로 연다(없는 주소라서 index.html이 열린다).
const simulatorPage: Plugin = {
  name: "simulator-page",
  configureServer: (server) =>
    void server.middlewares.use((request, _response, next) => {
      request.url = request.url?.replace(/^\/(mtx5_simulator\.html)?(?=$|\?)/, "/virtual.html")
      next()
    }),
}

export default defineConfig(({ mode }) => {
  const virtual = mode === "virtual"
  const page = virtual ? "virtual.html" : "index.html"
  return {
    plugins: [react(), tailwindcss(), simulatorPage, viteSingleFile(), virtual ? standalone(page, "mtx5_simulator.html", "; frame-src 'self' file:") : standalone(page, "mtx5_editor.html", "")],
    publicDir: false,
    build: { rollupOptions: { input: resolve(import.meta.dirname, page) } },
    resolve: { alias: { "@": resolve(import.meta.dirname, "./src") } },
  }
})
