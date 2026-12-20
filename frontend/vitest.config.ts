import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue()],
  test: {
    // 独立网页将访客样式内嵌进 HTML，导出测试必须取到实际内容。
    css: { include: [/studio-v2\/runtime\/site\.css/, /p1\/designer\/(canvas|appearance)\.css\?raw/, /delivery\/server\/business\/staff\.css\?raw/] },
    environment: 'node',
    include: ['src/**/*.test.ts', 'p1/**/*.test.ts', 'scripts/*.test.mjs'],
    clearMocks: true,
  },
})
