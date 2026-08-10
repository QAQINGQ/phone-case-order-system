const LIST_KEYS = [
  'records',
  'list',
  'rows',
  'items',
  'content',
  'dataList',
  'resultList',
  'orderList',
  'data',
  'result',
];

const TOTAL_KEYS = [
  'total',
  'totalCount',
  'totalNum',
  'totalElements',
  'count',
  'recordsTotal',
  'totalRow',
];

function isPlainObject(v: any): v is Record<string, any> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isRecordArray(v: any): boolean {
  return Array.isArray(v) && v.length > 0 && v.every((x) => isPlainObject(x));
}

/** 与后端同款逻辑：不写死路径，从任意结构里挖出记录数组 */
export function pickRecords(payload: any, maxDepth = 6): any[] {
  if (!payload) return [];
  if (isRecordArray(payload)) return payload;
  if (!isPlainObject(payload)) return [];

  const queue: Array<{ node: any; depth: number }> = [{ node: payload, depth: 0 }];
  while (queue.length) {
    const { node, depth } = queue.shift()!;
    if (depth > maxDepth || !isPlainObject(node)) continue;
    for (const key of LIST_KEYS) {
      if (isRecordArray(node[key])) return node[key];
    }
    for (const value of Object.values(node)) {
      if (isPlainObject(value)) queue.push({ node: value, depth: depth + 1 });
    }
  }

  let best: any[] = [];
  let bestScore = 0;
  const walk = (node: any, depth: number) => {
    if (depth > maxDepth || !node || typeof node !== 'object') return;
    if (isRecordArray(node)) {
      const avgKeys =
        node.reduce((sum: number, item: any) => sum + Object.keys(item).length, 0) / node.length;
      const score = node.length * avgKeys;
      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
      return;
    }
    if (Array.isArray(node)) return;
    for (const value of Object.values(node)) walk(value, depth + 1);
  };
  walk(payload, 0);
  return best;
}

export function pickTotal(payload: any, fallback = 0): number {
  const queue: any[] = [payload];
  let guard = 0;
  while (queue.length && guard++ < 200) {
    const node = queue.shift();
    if (!isPlainObject(node)) continue;
    for (const key of TOTAL_KEYS) {
      const raw = node[key];
      const num = typeof raw === 'string' ? Number(raw) : raw;
      if (typeof num === 'number' && Number.isFinite(num) && num >= 0) return num;
    }
    for (const value of Object.values(node)) {
      if (isPlainObject(value)) queue.push(value);
    }
  }
  return fallback;
}
