import { defineConfig } from 'electron-vite'

/** The copy that anyone can download is packed tightly. For work, readable code is worth more. */
const isPublic = process.env.ZAP_PUBLIC === '1', minify = isPublic, sourcemap = false

export default defineConfig({
  main: { define: { __PUBLIC__: JSON.stringify(isPublic) }, build: { minify, sourcemap } },
  // Sandboxed preload scripts have to be CommonJS.
  preload: {
    build: {
      minify, sourcemap,
      rollupOptions: {
        input: { index: 'src/preload/index.ts', page: 'src/preload/page.ts', room: 'src/preload/room.ts', toolbar: 'src/preload/toolbar.ts', board: 'src/preload/board.ts', pick: 'src/preload/pick.ts', library: 'src/preload/library.ts' },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  // The character art and interface text live outside app/, shared with the design work.
  renderer: {
    server: { fs: { allow: ['..'] } },
    build: { minify, sourcemap, rollupOptions: { input: { index: 'src/renderer/index.html', browser: 'src/renderer/browser.html', board: 'src/renderer/board.html', pick: 'src/renderer/pick.html', library: 'src/renderer/library.html' } } },
  },
})
