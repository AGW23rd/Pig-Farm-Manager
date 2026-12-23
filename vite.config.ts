import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative paths, so the built app works from any folder or web address.
export default defineConfig({ base: './', define: { __BUILT__: JSON.stringify(process.env.BUILT || new Date().toISOString()) }, plugins: [react()] })
