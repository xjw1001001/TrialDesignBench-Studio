import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  plugins: [tailwindcss()],
  server: {
    host: '127.0.0.1',
    cors: false,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (req, incoming) => {
            const origin = incoming.headers.origin
            if (origin && origin === 'http://' + incoming.headers.host) {
              req.setHeader('origin', 'http://127.0.0.1:8765')
            }
          })
        },
      },
    },
  },
})
