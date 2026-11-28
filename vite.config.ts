import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// منفذ مختلف عن التطبيق القديم لضمان أصل (origin) مستقل (قرار D12).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5273, strictPort: true },
  preview: { port: 5274, strictPort: true },
});
