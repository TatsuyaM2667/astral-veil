import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three'
          if (id.includes('@react-three/rapier') || id.includes('@dimforge')) return 'rapier'
          if (id.includes('postprocessing')) return 'effects'
          return undefined
        },
      },
    },
  },
})
