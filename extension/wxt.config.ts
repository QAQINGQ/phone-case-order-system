import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  outDir: 'dist',
  cleanOutputDir: false,
  manifest: {
    name: '订单采集助手',
    description: '自动采集 多鸿 / 汉森 订单数据并同步至管理后台',
    version: '1.0.0',
    permissions: ['storage', 'alarms', 'tabs'],
    options_ui: { open_in_tab: true },
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
    host_permissions: [
      'https://fx.obrase.com/*',
      'https://hosonshop.com/*',
      'http://localhost/*',
      'http://127.0.0.1/*',
    ],
    // 后端如果部署在其它域名，在 Options 页面点「授权」按钮动态申请
    optional_host_permissions: ['*://*/*'],
    web_accessible_resources: [
      {
        resources: ['injected.js'],
        matches: ['https://fx.obrase.com/*', 'https://hosonshop.com/*'],
      },
    ],
  },
});
