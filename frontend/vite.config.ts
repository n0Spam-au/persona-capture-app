import fs from 'fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const httpsConfig =
  fs.existsSync('/mnt/mybook2/persona-capture-app/certs/key.pem') &&
  fs.existsSync('/mnt/mybook2/persona-capture-app/certs/cert.pem')
    ? {
        key: fs.readFileSync('/mnt/mybook2/persona-capture-app/certs/key.pem'),
        cert: fs.readFileSync('/mnt/mybook2/persona-capture-app/certs/cert.pem'),
      }
    : undefined;

export default defineConfig({
  plugins: [react()],
  server: { https: httpsConfig },
  preview: { https: httpsConfig },
});
