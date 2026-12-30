import {defineConfig} from '@playwright/test'
export default defineConfig({
  testDir:'tests',testMatch:/.*\.spec\.ts/,
  workers:1,retries:0,timeout:60000,reporter:'line',
  use:{channel:process.env.OP_BROWSER||'chrome',baseURL:'http://127.0.0.1:48760',
    reducedMotion:'reduce',serviceWorkers:'block',trace:'off',screenshot:'off',
    launchOptions:{args:['--disable-gpu','--disable-background-networking']}},
})
