import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { copyFileSync, createReadStream, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

// Cheque / passbook OCR (tesseract.js) runs fully in the browser. Its worker, engine and English data
// are served from our own site under /ocr/, so no outside CDN is needed.
const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'eng.traineddata.gz': 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
}

function ocrAssets(): Plugin {
  return {
    name: 'ocr-assets',
    configureServer(server) {
      server.middlewares.use('/ocr/', (req, res, next) => {
        const src = OCR_FILES[(req.url ?? '').replace(/^\//, '').split('?')[0]]
        if (!src) return next()
        res.setHeader('Content-Type', src.endsWith('.js') ? 'application/javascript' : 'application/octet-stream')
        createReadStream(resolve(src)).pipe(res)
      })
    },
    writeBundle(options) {
      const out = resolve(options.dir ?? 'dist', 'ocr')
      mkdirSync(out, { recursive: true })
      for (const [name, src] of Object.entries(OCR_FILES)) copyFileSync(resolve(src), resolve(out, name))
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), ocrAssets()],
  server: {
    // during development the Laravel API runs on :8000 (php artisan serve)
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
