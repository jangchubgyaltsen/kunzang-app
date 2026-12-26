import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

// 录音和课文图片不预先缓存（约 100 MB）。列一张清单 offline-files.json，
// App 在后台照清单一个个下载，存进下面 runtimeCaching 的缓存，之后断网也能用（src/offline.ts）。
function offlineList() {
  const root = 'public'
  const walk = (d: string): [string, number][] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const f = join(d, e.name)
      return e.isDirectory() ? walk(f) : [[relative(root, f).split('\\').join('/'), statSync(f).size] as [string, number]]
    })
  return {
    name: 'offline-list',
    apply: 'build' as const,
    generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: string }) => void }) {
      const files = [...walk(join(root, 'amdo')), ...walk(join(root, 'verse/w'))].sort()
      this.emitFile({ type: 'asset', fileName: 'offline-files.json', source: JSON.stringify(files) })
    },
  }
}

export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')) },
  plugins: [
    react(),
    offlineList(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: '仪轨偈颂 藏文学习',
        short_name: '偈颂藏文',
        lang: 'zh-CN',
        start_url: './',
        display: 'standalone',
        background_color: '#faf7f0',
        theme_color: '#8a2c1d',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
      workbox: {
        // 颂词库 verses.json 也预先缓存：第一次打开就存好，断网时仪轨页、偈颂课照常能用
        globPatterns: ['**/*.{js,css,html,svg,woff2,m4a,mp3}', 'verse/verses.json'],
        // 会话教材和偈颂词的发音太大，不预先缓存：后台慢慢下载（src/offline.ts），用到的也会先存起来
        globIgnores: ['amdo/**', 'verse/w/**'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            // 安多会话教材的录音和课文图片：用到才下载，下载过的存起来离线可用
            urlPattern: ({ url }) => url.pathname.includes('/amdo/'),
            handler: 'CacheFirst',
            options: { cacheName: 'amdo', expiration: { maxEntries: 5000 }, cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: ({ url }) => url.pathname.includes('/verse/w/'),
            handler: 'CacheFirst',
            options: { cacheName: 'verse-audio', expiration: { maxEntries: 4000 }, cacheableResponse: { statuses: [200] } },
          },
        ],
      },
    }),
  ],
})
