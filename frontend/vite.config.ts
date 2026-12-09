import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // during development the Laravel API runs on :8000 (php artisan serve)
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
