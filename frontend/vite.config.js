import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the dashboard runs on :5173 and proxies API calls to the
// backend, so the session cookie stays same-origin.
const backend = process.env.GATPAY_API || 'http://localhost:5000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/v1': backend,
      '/pay': backend,
      '/static': backend,
    },
  },
});
