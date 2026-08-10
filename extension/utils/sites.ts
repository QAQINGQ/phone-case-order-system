import type { SiteConfig } from './types';

/**
 * 两个目标站点的采集配置。
 * apiIncludes 用「URL 子串」匹配而不是全等，因为这两个接口都带查询参数，
 * 而且 hosonshop 的 current/size 每次翻页都会变。
 */
export const SITES: SiteConfig[] = [
  {
    key: 'obrase',
    name: '多鸿订单',
    matches: ['https://fx.obrase.com/*', 'https://shell.obrase.com/*'],
    loginUrl: 'https://shell.obrase.com/hpiApp/web-isure/security/login/login2.html?loginType=dh',
    pageUrl: 'https://fx.obrase.com/hpiApp/web-shell/home2.html#/orderV6',
    apiIncludes: ['/web-module/mobileShell/queryMobileShellCustomOrder.do'],
    paging: {
      pageKeys: ['pageNo', 'pageNum', 'page', 'current', 'pageIndex', 'start'],
      sizeKeys: ['pageSize', 'size', 'limit', 'rows', 'length'],
      pageStart: 1,
      pageSize: 100,
      maxPages: 300,
    },
    loginPathIncludes: ['/hpiApp/web-isure/security/login', '/login2.html', 'shell.obrase.com'],
    readySelector: '.order-list, .table-order, #orderList',
    dismissSelectors: ['.mask-layer', '.popup-close', '.modal-close', '.dialog-close', '.close-btn'],
  },
  {
    key: 'hosonshop',
    name: '汉森订单',
    matches: ['https://hosonshop.com/*'],
    loginUrl: 'https://hosonshop.com/gray/#/login',
    pageUrl: 'https://hosonshop.com/gray/#/orderManagement',
    apiIncludes: ['/customer-order/order/page'],
    paging: {
      pageKeys: ['current', 'page', 'pageNo', 'pageNum'],
      sizeKeys: ['size', 'pageSize', 'limit'],
      pageStart: 1,
      pageSize: 500,
      maxPages: 300,
    },
    loginPathIncludes: ['#/login', 'login?redirect'],
    readySelector: '.order-management-wrapper, .order-table, #orderManagement',
    dismissSelectors: ['.ant-modal-close', '.el-dialog__close', '.popup-close', '.mask', '.overlay'],
  },
];

export function findSiteByUrl(url: string): SiteConfig | undefined {
  return SITES.find((site) =>
    site.matches.some((pattern) => {
      const host = pattern.replace('https://', '').replace('/*', '');
      try {
        return new URL(url).host === host;
      } catch {
        return false;
      }
    }),
  );
}

export function matchApi(site: SiteConfig, url: string): boolean {
  return site.apiIncludes.some((needle) => url.includes(needle));
}
