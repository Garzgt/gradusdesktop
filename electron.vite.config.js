import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // Expose VITE_* and BREVO_* from .env to the main process via import.meta.env
    // (renderer only ever sees VITE_* — Brevo keys stay server-side)
    envPrefix: ['VITE_', 'BREVO_'],
    build: {
      outDir: 'out/main',
      lib: {
        entry: resolve('electron/main/index.js')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/preload',
      lib: {
        entry: resolve('electron/preload/index.js')
      }
    }
  },
  renderer: {
    root: 'src',
    plugins: [react()],
    build: {
      outDir: 'out/renderer',
      rollupOptions: {
        input: resolve('src/index.html')
      }
    },
    resolve: {
      alias: {
        '@': resolve('src')
      }
    }
  }
})
