import { installHook } from '@/utils/hook-core';
import { SITES } from '@/utils/sites';

/**
 * 备用注入脚本。
 * 少数浏览器/版本不支持 manifest 里的 world: 'MAIN'，
 * 此时由桥接层用 <script src> 的方式把这份代码塞进页面。
 * installHook 内部有幂等标记，两条路径同时生效也不会重复劫持。
 */
export default defineUnlistedScript(() => {
  installHook({ needles: SITES.flatMap((s) => s.apiIncludes) });
});
