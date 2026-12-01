import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Logic tests run on Node; DOM-dependent files opt in with @vitest-environment.
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
