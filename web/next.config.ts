import type { NextConfig } from 'next'
import { paths } from './lib/routes'

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  reactStrictMode: true,
  skipTrailingSlashRedirect: true,
  // Keep the registered 127.0.0.1 OAuth callback intact in NextRequest.
  skipProxyUrlNormalize: true,
  experimental: { cpus: 3 },
  async redirects() {
    return [
      {source:'/index.html',destination:'/',permanent:true},
      ...paths.map(path=>(
        {source:'/'+path+'/index.html',destination:'/'+path+'/',permanent:true}
      ))
    ]
  },
  async headers(){
    return [{source:'/:path*',headers:[
      {key:'Referrer-Policy',value:'no-referrer'},
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'X-Frame-Options',value:'DENY'},
      {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=(), usb=(), payment=()'},
    ]}]
  }
}
export default config
