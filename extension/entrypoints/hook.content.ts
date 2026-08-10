import { installHook } from '@/utils/hook-core';
import { SITES } from '@/utils/sites';

/**
 * 主世界拦截脚本。必须在 document_start 执行，
 * 否则 SPA 首屏发出的那次订单请求就漏掉了。
 */
export default defineContentScript({
  matches: SITES.flatMap((s) => s.matches),
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    installHook({ needles: SITES.flatMap((s) => s.apiIncludes) });
  },
});
