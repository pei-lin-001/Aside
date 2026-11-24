import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// electron-vite already knows where main / preload / renderer live.
// electron-vite only builds the sections declared here; empty objects mean
// "use the default entry" (src/main/index.ts, src/preload/index.ts).
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()]
  }
})
