import { defineConfig } from 'vite'

export default defineConfig({
  // Relative asset URLs so dist/ works both at the server root (stand-alone
  // zip) and under a sub-path (such as a GitHub Pages project site).
  base: './',
})
