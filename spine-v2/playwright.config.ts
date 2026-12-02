import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir:'./tests/browser',
  use:{baseURL:'http://127.0.0.1:5173',launchOptions:{executablePath:process.env.CHROMIUM,args:['--no-sandbox']}},
  webServer:{command:'npm run db:migrate && npm run dev',url:'http://127.0.0.1:5173/api/health',timeout:90000,reuseExistingServer:false}
})
