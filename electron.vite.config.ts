import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index:                resolve(__dirname, 'electron/main.ts'),
          bootstrap:            resolve(__dirname, 'electron/bootstrap.ts'),
          'bootstrap-workflows': resolve(__dirname, 'electron/bootstrap-workflows.ts'),
          'bootstrap-replan':    resolve(__dirname, 'electron/bootstrap-replan.ts'),
        },
        output: { entryFileNames: '[name].js' }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'electron/preload.ts') },
        output: { entryFileNames: '[name].js' }
      }
    }
  },
  renderer: {
    root: '.',
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'index.html')
      }
    },
    resolve: {
      alias: {
        '@': resolve('src'),
        '@renderer': resolve('src')
      }
    },
    plugins: [tailwindcss(), react()]
  }
})
