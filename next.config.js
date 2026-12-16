/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 城鎮正式路由 /town 對應城鎮頁本體；舊 /town-test.html 連結保留可用。
  async rewrites() {
    return [{ source: '/town', destination: '/town-test.html' }];
  },
};
module.exports = nextConfig;
