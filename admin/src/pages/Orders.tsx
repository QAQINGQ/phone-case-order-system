import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Image,
  Input,
  Modal,
  Pagination,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tabs,
  Tooltip,
  Transfer,
  Typography,
  message,
} from 'antd';
import {
  DownloadOutlined,
  ReloadOutlined,
  SettingOutlined,
  PlusOutlined,
  CloseOutlined,
  HolderOutlined,
  FolderOpenOutlined,
  UploadOutlined,
  DownOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import type { ColumnsType, ColumnType } from 'antd/es/table';
import { api, imgProxy, localImageUrl, type FieldInfo, type FacetResp, type OrderRow } from '../api';

const { RangePicker } = DatePicker;
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'];
const IMAGE_MATCH_IDB_NAME = 'image_match_db';
const IMAGE_MATCH_IDB_STORE = 'gallery_handles';

/** 将浏览器授权的图库句柄与图片匹配页共用，刷新或切换页面后仍可读取预览图。 */
function saveImageMatchGalleryHandle(id: string, handle: any): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IMAGE_MATCH_IDB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IMAGE_MATCH_IDB_STORE)) {
        request.result.createObjectStore(IMAGE_MATCH_IDB_STORE);
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction(IMAGE_MATCH_IDB_STORE, 'readwrite');
      tx.objectStore(IMAGE_MATCH_IDB_STORE).put(handle, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });
}

/** 读取当前浏览器此前授权过的图库目录；不同浏览器的授权彼此独立。 */
function getImageMatchGalleryHandle(id: string): Promise<any | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IMAGE_MATCH_IDB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IMAGE_MATCH_IDB_STORE)) {
        request.result.createObjectStore(IMAGE_MATCH_IDB_STORE);
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction(IMAGE_MATCH_IDB_STORE, 'readonly');
      const getRequest = tx.objectStore(IMAGE_MATCH_IDB_STORE).get(id);
      getRequest.onsuccess = () => resolve(getRequest.result || null);
      getRequest.onerror = () => reject(getRequest.error);
    };
  });
}

/** 兼容旧版候选记录的 similarity 字段与新版 score 字段。 */
const normalizedMatchCandidate = (candidate: any) => ({
  ...candidate,
  score: Number(candidate?.score ?? candidate?.similarity ?? 0),
});
const normalizedMatchCandidates = (candidates: any[] | undefined | null) => (candidates || []).map(normalizedMatchCandidate);

async function browserFileGray(file: File): Promise<number[]> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 8; canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, 8, 8); bitmap.close();
  const data = ctx.getImageData(0, 0, 8, 8).data;
  return Array.from({ length: 64 }, (_, i) => Math.round(0.2989 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]));
}

async function browserWalkDir(handle: any, prefix = ''): Promise<{ file: File; relPath: string }[]> {
  const result: { file: File; relPath: string }[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind === 'directory') result.push(...await browserWalkDir(entry, prefix ? `${prefix}/${entry.name}` : entry.name));
    else if (IMAGE_EXT.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
      try { result.push({ file: await entry.getFile(), relPath: prefix ? `${prefix}/${entry.name}` : entry.name }); } catch { /* 跳过不可读文件 */ }
    }
  }
  return result;
}

/** 每个采集源的列选择单独记住 */
const colKey = (source: string) => `collector_cols_${source || 'all'}`;

/** 采集源展示名 + 标签颜色 */
const SOURCE_META: Record<string, { label: string; color: string }> = {
  hosonshop: { label: '汉森', color: 'cyan' },
  obrase: { label: '多鸿', color: 'red' },
};
const sourceLabel = (s: string) => SOURCE_META[s]?.label || s;
const sourceColor = (s: string) => SOURCE_META[s]?.color || 'blue';

/** 不同采集源实际承接的销售站点，避免展示无法产生订单的无效筛选项。 */
const SOURCE_SITE_NAMES: Record<string, string[]> = {
  hosonshop: ['美国站点', '日本站点'],
  obrase: ['巴西站点', '英国站点', '欧洲站点', '墨西哥站点'],
};

/** 汉森平台订单状态：接口返回英文状态码，列表中优先展示业务中文。 */
const PLATFORM_STATUS_META: Record<string, { label: string; color: string }> = {
  NOT_SHIPPED: { label: '未发货', color: 'orange' },
  SHIPPED: { label: '已发货', color: 'blue' },
  COMPLETE: { label: '已完成', color: 'green' },
  CANCEL: { label: '已取消', color: 'red' },
  CANCELED: { label: '已取消', color: 'red' },
  CANCELLED: { label: '已取消', color: 'red' },
  '已发货': { label: '已发货', color: 'blue' },
  '未发货': { label: '未发货', color: 'orange' },
  '已付款': { label: '已付款', color: 'blue' },
  '已取消': { label: '已取消', color: 'red' },
  '已关闭': { label: '已关闭', color: 'red' },
};
const platformStatus = (value: unknown) => PLATFORM_STATUS_META[String(value || '').toUpperCase()] || { label: String(value || '未知状态'), color: 'default' };

/** 常见订单国家名 → ISO 3166-1 两位代码；用于浏览器内置中文地区名称转换。 */
const COUNTRY_CODE_BY_NAME: Record<string, string> = {
  'united states': 'US', usa: 'US', america: 'US',
  'united kingdom': 'GB', uk: 'GB', 'great britain': 'GB', england: 'GB',
  germany: 'DE', france: 'FR', spain: 'ES', italy: 'IT', portugal: 'PT', poland: 'PL',
  austria: 'AT', belgium: 'BE', bulgaria: 'BG', czechia: 'CZ', 'czech republic': 'CZ',
  denmark: 'DK', finland: 'FI', greece: 'GR', hungary: 'HU', ireland: 'IE', netherlands: 'NL',
  romania: 'RO', slovakia: 'SK', slovenia: 'SI', sweden: 'SE', croatia: 'HR', estonia: 'EE',
  latvia: 'LV', lithuania: 'LT', luxembourg: 'LU', japan: 'JP', brazil: 'BR', mexico: 'MX',
  canada: 'CA', australia: 'AU', singapore: 'SG', malaysia: 'MY', philippines: 'PH',
  thailand: 'TH', indonesia: 'ID', vietnam: 'VN', korea: 'KR', 'south korea': 'KR',
};
const CHINESE_REGION_NAMES = typeof Intl !== 'undefined' && 'DisplayNames' in Intl
  ? new Intl.DisplayNames(['zh-CN'], { type: 'region' })
  : null;
const countryLabel = (value: unknown) => {
  const raw = rawText(value);
  if (!raw) return '未知国家';
  const codeInText = raw.match(/\(([A-Za-z]{2})\)/)?.[1]?.toUpperCase();
  const normalizedName = raw.toLowerCase().replace(/\s*\([^)]+\)\s*/g, '').trim();
  const code = codeInText || (normalizedName.length === 2 ? normalizedName.toUpperCase() : COUNTRY_CODE_BY_NAME[normalizedName]);
  return code ? CHINESE_REGION_NAMES?.of(code) || raw : raw;
};

const rawItemOf = (row: OrderRow) => row.raw?.goodsList?.[0] || row.raw?.orders?.[0] || row.raw?.items?.[0] || row.items?.[0] || {};
const rawText = (value: unknown) => value == null ? '' : String(value).trim();
/** 仅在“原始材质编码字母数”和“已匹配中文材质字数”不一致且尚未人工确认时提示。 */
const hasPendingMaterialLengthReview = (row: OrderRow) => {
  const check = row.encodeMatch?.materialLengthCheck;
  return check?.matched === false && !check?.confirmed;
};
/** 规格通常用逗号或斜杠分隔颜色、机型等属性，保留分隔符并在其后换行展示。 */
const formatSpecification = (value: string) => {
  if (!value) return '—';
  return value.split(/([,，/／])/).map((part, index) => (
    <span key={`${part}-${index}`}>
      {part}
      {/[,，/／]/.test(part) && <br />}
    </span>
 ));
};
const formatOrderDate = (value: unknown) => {
  const text = rawText(value);
  return text && dayjs(text).isValid() ? dayjs(text).format('YYYY-MM-DD HH:mm') : (text || '—');
};

/**
 * 列表展示使用与后端相同的“国家 → 站点”思路：先命中用户维护的国家站点，
 * 再把无法逐国维护的欧洲国家归到欧洲站点。
 */
function resolveFactoryByCountry(row: OrderRow, sites: any[]) {
  const country = rawText(row.raw?.receiverCountry || row.norm?.country || row.raw?.idCard).toLowerCase();
  const alias: Record<string, string[]> = {
    '美国站点': ['united states', 'usa', '美国'],
    '英国站点': ['united kingdom', 'uk', 'great britain', '英国'],
    '巴西站点': ['brazil', 'brasil', '巴西'],
    '墨西哥站点': ['mexico', 'méxico', '墨西哥'],
    '日本站点': ['japan', '日本'],
  };
  const direct = sites.find((site) => {
    const key = rawText(site.name).replace(/站点$/, '').toLowerCase();
    if (!key || key.length < 2) return false;
    const known = alias[site.name] || [key];
    return known.some((value) => country === value || country.includes(value) || value.includes(country));
  });
  const european = ['austria', 'belgium', 'bulgaria', 'croatia', 'czech', 'denmark', 'estonia', 'finland', 'france', 'germany', 'greece', 'hungary', 'ireland', 'italy', 'latvia', 'lithuania', 'luxembourg', 'netherlands', 'poland', 'portugal', 'romania', 'slovakia', 'slovenia', 'spain', 'sweden', '捷克', '保加利亚', '德国', '法国', '波兰', '西班牙', '意大利', '葡萄牙', '荷兰', '奥地利', '比利时', '罗马尼亚', '匈牙利'];
  const site = direct || (european.some((value) => country.includes(value)) ? sites.find((item) => item.name === '欧洲站点') : undefined);
  const factory = site?.factoryId || {};
  return {
    siteName: site?.name || row.encodeMatch?.site?.name || '',
    code: rawText(factory.code || row.encodeMatch?.site?.factoryCode),
    name: rawText(factory.name),
  };
}

/** 工作流状态（与后端 WORKFLOW_* 对应） */
const WORKFLOW_LABELS: Record<string, string> = {
  pending_review: '待审核',
  pending_design: '待作图',
  pending_push: '待推送',
  pushed: '已推送',
  done: '已完成',
  exception: '异常',
};
const WORKFLOW_COLORS: Record<string, string> = {
  pending_review: 'default',
  pending_design: 'blue',
  pending_push: 'orange',
  pushed: 'green',
  done: 'green',
  exception: 'red',
};
interface ColumnMeta {
  key: string; // 形如 norm.xxx / raw.aaa.bbb / item.xxx / __source / __orderNo
  label: string;
  kind: 'norm' | 'raw' | 'item' | 'special';
}

/** 特殊列（非字段派生）：来源、订单号；图片为锁定第一列 */
const COL_SOURCE = '__source';
const COL_ORDERNO = '__orderNo';
const COL_IMAGE = '__image';

function prefixNorm(key: string): string {
  return `norm.${key}`;
}
function prefixRaw(key: string): string {
  return `raw.${key}`;
}

/** 商品列：列表默认就展示这些（用户最关心的）。图片固定为第一列，不在此处 */
const ITEM_META: { key: string; label: string }[] = [
  { key: 'item.title', label: '标题' },
  { key: 'item.sku', label: '规格' },
  { key: 'item.skuCode', label: '编码' },
  { key: 'item.itemId', label: '商品ID' },
  { key: 'item.skuId', label: 'SKUID' },
  { key: 'item.qty', label: '数量' },
  { key: 'item.price', label: '金额' },
];

/** 默认展示：订单号 + 状态 + 7 个商品列；来源默认不展示，图片锁定为第一列（不在本数组） */
const DEFAULT_VISIBLE: string[] = [
  COL_ORDERNO,
  prefixNorm('status'),
  ...ITEM_META.map((m) => m.key),
];

/** 解析一个列 key，找不到映射时也尽量兜底，保证默认列在无数据时仍能显示 */
function resolveMeta(
  k: string,
  map: Map<string, ColumnMeta>,
  labels: Record<string, string>,
): ColumnMeta | null {
  if (map.has(k)) return map.get(k)!;
  if (k === COL_SOURCE) return { key: k, label: '来源', kind: 'special' };
  if (k === COL_ORDERNO) return { key: k, label: '订单号', kind: 'special' };
  if (k === COL_IMAGE) return { key: k, label: '图片', kind: 'special' };
  if (k.startsWith('norm.')) return { key: k, label: labels[k.slice(5)] || k.slice(5), kind: 'norm' };
  if (k.startsWith('raw.')) return { key: k, label: k.slice(4), kind: 'raw' };
  if (k.startsWith('item.')) return { key: k, label: k.slice(5), kind: 'item' };
  return null;
}

function readCell(row: OrderRow, colKey: string): any {
  if (colKey.startsWith('norm.')) return row.norm?.[colKey.slice(5)];
  if (colKey.startsWith('item.')) return row.items?.[0]?.[colKey.slice(5)];
  return readPath(row.raw, colKey.slice(4));
}

function fuzzyOptionFilter(input: string, option?: { label?: unknown }): boolean {
  return String(option?.label ?? '').toLocaleLowerCase().includes(input.trim().toLocaleLowerCase());
}

/**
 * 面单规则允许同一模板名服务多个国家/仓库；但 Select 的 value 必须唯一，
 * 否则虚拟滚动会复用重复 value 的行，出现“滚动条在动、选项内容不变”。
 */
function uniqueShippingTemplateOptions(templates: any[]) {
  const groups = new Map<string, Set<string>>();
  templates
    .filter((item) => item.enabled !== false && item.templateName)
    .forEach((item) => {
      const name = String(item.templateName).trim();
      const scope = [item.platform || '全部平台', item.site || '全部站点', item.countryName || item.countryCode || '全部国家']
        .filter(Boolean)
        .join(' · ');
      const scopes = groups.get(name) || new Set<string>();
      scopes.add(scope);
      groups.set(name, scopes);
    });
  return [...groups.entries()].map(([value, scopes]) => {
    const labels = [...scopes];
    const summary = labels.length > 2 ? `${labels.slice(0, 2).join(' / ')} 等 ${labels.length} 个规则` : labels.join(' / ');
    return { value, label: `${value} · ${summary}` };
  });
}

export default function Orders() {
  const [sources, setSources] = useState<string[]>([]);
  const [sourceCounts, setSourceCounts] = useState<Record<string, number>>({});
  const [siteCounts, setSiteCounts] = useState<Record<string, number>>({});
  const [source, setSource] = useState<string>('');
  const [businessSites, setBusinessSites] = useState<any[]>([]);
  const [site, setSite] = useState<string>('');
  const visibleBusinessSites = useMemo(() => {
    const allowed = SOURCE_SITE_NAMES[source];
    return allowed ? businessSites.filter((item) => allowed.includes(item.name)) : businessSites;
  }, [businessSites, source]);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [salesSite, setSalesSite] = useState<string | undefined>();
  const [workflowStatus, setWorkflowStatus] = useState<string | undefined>();
  const [country, setCountry] = useState<string | undefined>();
  const [range, setRange] = useState<any>(null);
  const [rows, setRows] = useState<OrderRow[]>([]);
  // 仅保存当前可见订单的勾选项；分页或切换筛选后会清空，避免误批量处理不可见历史订单。
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const [normFields, setNormFields] = useState<FieldInfo[]>([]);
  const [rawFields, setRawFields] = useState<FieldInfo[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [visibleKeys, setVisibleKeys] = useState<string[]>([]);
  const [configOpen, setConfigOpen] = useState(false);

  const [facets, setFacets] = useState<FacetResp | null>(null);
  const workflowCounts = useMemo(
    () => new Map((facets?.workflowStatus || []).map((item) => [item.value, item.count])),
    [facets],
  );
  const workflowTotal = useMemo(
    () => [...workflowCounts.values()].reduce((sum, count) => sum + count, 0),
    [workflowCounts],
  );
  const [detail, setDetail] = useState<OrderRow | null>(null);
  const [encodeParts, setEncodeParts] = useState<Record<string, string>>({});
  const [quickEncodeRow, setQuickEncodeRow] = useState<OrderRow | null>(null);
  const [quickEncodeForRule, setQuickEncodeForRule] = useState(false);
  const [quickEncodeParts, setQuickEncodeParts] = useState<Record<string, string>>({});
  const [quickEncodeOptions, setQuickEncodeOptions] = useState<{ materials: any[]; gifts: any[]; specs: any[]; templates: any[] }>({ materials: [], gifts: [], specs: [], templates: [] });
  const [quickOptionsLoading, setQuickOptionsLoading] = useState(false);
  const [inlineEncodeEdit, setInlineEncodeEdit] = useState<{ orderId: string; itemId?: string; key: string } | null>(null);
  const [imagePicker, setImagePicker] = useState<{ open: boolean; loading: boolean; row: OrderRow | null; candidates: any[] }>({ open: false, loading: false, row: null, candidates: [] });
  const [imageIndexPath, setImageIndexPath] = useState('');
  const [imageIndexing, setImageIndexing] = useState(false);
  const [imageUploading, setImageUploading] = useState(false);
  const [pickingImageFolder, setPickingImageFolder] = useState(false);
  const [browserGalleryHandle, setBrowserGalleryHandle] = useState<any>(null);
  const [browserImageUrls, setBrowserImageUrls] = useState<Record<string, string>>({});
  const browserImageUrlsRef = useRef<Record<string, string>>({});
  const imageUploadRef = useRef<HTMLInputElement>(null);
  const [batchImageReview, setBatchImageReview] = useState<{ open: boolean; rows: OrderRow[] }>({ open: false, rows: [] });
  const [batchConfirmingId, setBatchConfirmingId] = useState('');
  const [encoding, setEncoding] = useState(false);
  const [batchEncoding, setBatchEncoding] = useState(false);
  const [batchRuleConfirming, setBatchRuleConfirming] = useState(false);
  const [exportMode, setExportMode] = useState<'order' | 'item'>('order');

  // 让表格铺满可视高度：测量表格宿主容器的实际渲染高度（用普通 div flex 布局，避免 AntD Card 内部高度链断裂）
  const tableHostRef = useRef<HTMLDivElement>(null);
  const [tableH, setTableH] = useState(420);
  useEffect(() => {
    const el = tableHostRef.current;
    if (!el) return;
    const update = () => setTableH(el.clientHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 底部同步横向滚动条：隐藏表格内部原生横向滚动条，改由固定在底部的自定义滚动条控制
  const hScrollRef = useRef<HTMLDivElement>(null);
  const [hOverflow, setHOverflow] = useState(false);
  const [hScrollWidth, setHScrollWidth] = useState(0);
  const getHScrollBody = useCallback((): HTMLElement | null => {
    const host = tableHostRef.current;
    return (
      (host?.querySelector('.ant-table-body') as HTMLElement | null) ||
      (host?.querySelector('.ant-table-content') as HTMLElement | null) ||
      null
    );
  }, []);

  useEffect(() => {
    let body: HTMLElement | null = null;
    let ro: ResizeObserver | null = null;
    let disposed = false;
    const sync = () => {
      if (!body || disposed) return;
      setHOverflow(body.scrollWidth > body.clientWidth + 1);
      setHScrollWidth(body.scrollWidth);
      if (hScrollRef.current) hScrollRef.current.scrollLeft = body.scrollLeft;
    };
    const timer = window.setTimeout(() => {
      if (disposed) return;
      body = getHScrollBody();
      if (!body) return;
      ro = new ResizeObserver(sync);
      ro.observe(body);
      body.addEventListener('scroll', sync, { passive: true });
      sync();
    }, 60);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      ro?.disconnect();
      body?.removeEventListener('scroll', sync);
    };
  }, [rows, visibleKeys, loading, getHScrollBody]);

  useEffect(() => {
    // 采集源数量不受当前来源/站点标签影响；站点数量只随来源变化，避免其它标签被误显示为 0。
    const sharedStatsFilters = {
      status: status || undefined,
      salesSite: salesSite || undefined,
      workflowStatus: workflowStatus || undefined,
      country: country || undefined,
      dateFrom: range?.[0] ? range[0].startOf('day').toISOString() : undefined,
      dateTo: range?.[1] ? range[1].endOf('day').toISOString() : undefined,
    };
    Promise.all([
      api.stats(sharedStatsFilters),
      api.stats({ ...sharedStatsFilters, source: source || undefined }),
      api.master.salesSites.list(),
    ])
      .then(([sourceStats, siteStats, sites]) => {
        setSources((current) => [...new Set([...current, ...(sourceStats.bySource || []).map((x: any) => x.source)])]);
        setSourceCounts(Object.fromEntries((sourceStats.bySource || []).map((x: any) => [x.source, x.count])));
        const counts: Record<string, number> = {};
        for (const item of siteStats.bySite || []) {
          counts[item.site] = (counts[item.site] || 0) + Number(item.count || 0);
        }
        setSiteCounts(counts);
        setBusinessSites((sites || []).filter((item: any) => item.enabled !== false));
      })
      .catch(() => void 0);
  }, [source, site, status, salesSite, workflowStatus, country, range]);

  // 切源时重新探测字段 + 拉取筛选项
  useEffect(() => {
    api
      .fields(source || undefined)
      .then((res) => {
        setNormFields(res.normFields || []);
        setRawFields(res.rawFields || []);
        setLabels(res.labels || {});
        const saved = localStorage.getItem(colKey(source));
        let keys: string[];
        if (saved) {
          keys = JSON.parse(saved);
          // 旧配置可能缺订单号（来源默认不展示，不强制补），补到最前以免订单号丢失
          if (!keys.includes(COL_ORDERNO)) {
            keys = [COL_ORDERNO, ...keys.filter((k) => k !== COL_ORDERNO)];
          }
          // 一次性迁移：来源改为默认不展示（仅对尚未迁移过的采集源执行一次，避免覆盖用户之后手动加回的选择）
          const migFlag = `collector_hide_source_v1_${source}`;
          if (!localStorage.getItem(migFlag)) {
            keys = keys.filter((k) => k !== COL_SOURCE);
            localStorage.setItem(migFlag, '1');
          }
          localStorage.setItem(colKey(source), JSON.stringify(keys));
        } else {
          keys = DEFAULT_VISIBLE;
        }
        setVisibleKeys(keys);
      })
      .catch(() => void 0);

    api
      .facets(source || undefined)
      .then(setFacets)
      .catch(() => void 0);
  }, [source]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.orders({
        source: source || undefined,
        site: site || undefined,
        keyword: keyword || undefined,
        status: status || undefined,
        salesSite: salesSite || undefined,
        workflowStatus: workflowStatus || undefined,
        country: country || undefined,
        dateFrom: range?.[0] ? range[0].startOf('day').toISOString() : undefined,
        dateTo: range?.[1] ? range[1].endOf('day').toISOString() : undefined,
        page,
        pageSize,
      });
      setRows(res.items);
      setTotal(res.total);
      setSelectedOrderIds((current) => current.filter((id) => res.items.some((row: OrderRow) => row._id === id)));
    } catch (err: any) {
      message.error(err?.response?.data?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [source, site, keyword, status, salesSite, workflowStatus, country, range, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  // 勾选范围始终限定在当前查询结果页，切页或改筛选条件后不保留不可见订单。
  useEffect(() => {
    setSelectedOrderIds([]);
  }, [source, site, keyword, status, salesSite, workflowStatus, country, range, page, pageSize]);

  const saveCols = (keys: string[]) => {
    setVisibleKeys(keys);
    localStorage.setItem(colKey(source), JSON.stringify(keys));
  };

  const doTransition = async (row: OrderRow, to: string) => {
    try {
      await api.transition(row._id, to);
      message.success(`已流转：${WORKFLOW_LABELS[to] || to}`);
      const from = row.workflowStatus || 'pending_review';
      setRows((prev) =>
        // 正在按工作流筛选时，已流转到其它阶段的订单应立即从当前结果移除。
        workflowStatus && workflowStatus !== to
          ? prev.filter((r) => r._id !== row._id)
          : prev.map((r) =>
              r._id === row._id
                ? { ...r, workflowStatus: to, encodeStatus: to === 'pushed' ? 'pushed' : r.encodeStatus }
                : r,
            ),
      );
      if (workflowStatus && workflowStatus !== to) setTotal((current) => Math.max(0, current - 1));
      // facets 仅在切换采集源时请求；这里本地增减计数，避免用户手动刷新才能看到变化。
      setFacets((current) => {
        if (!current || from === to) return current;
        const counts = new Map(current.workflowStatus.map((item) => [item.value, item.count]));
        counts.set(from, Math.max(0, (counts.get(from) || 0) - 1));
        counts.set(to, (counts.get(to) || 0) + 1);
        return {
          ...current,
          workflowStatus: [...counts.entries()]
            .filter(([, count]) => count > 0)
            .map(([value, count]) => ({ value, count })),
        };
      });
      setDetail((d) => (d && d._id === row._id ? { ...d, workflowStatus: to } : d));
    } catch (e: any) {
      message.error(e?.response?.data?.message || '流转失败');
    }
  };

  const applyEncodeResult = (orderId: string, result: any) => {
    const patch = {
      encode: result.encode,
      encodeParts: result.parts,
      encodeStatus: result.encode ? 'encoded' : 'unencoded',
      ...(result.encodeMatch ? { encodeMatch: result.encodeMatch } : {}),
    };
    const apply = (row: OrderRow) => result.itemId
      ? { ...row, items: row.items.map((item: any) => String(item?.itemId || '') === result.itemId ? { ...item, ...patch } : item) }
      : { ...row, ...patch };
    setRows((prev) => prev.map((row) => row._id === orderId ? apply(row) : row));
    setDetail((current) => current && current._id === orderId ? apply(current) : current);
    if (detail?._id === orderId) setEncodeParts(result.parts || {});
  };

  const autoEncode = async (row: OrderRow) => {
    try {
      setEncoding(true);
      const result = await api.autoEncode(row._id);
      applyEncodeResult(row._id, result);
      message.success(result.encode ? '编码已自动匹配' : '未匹配到可用的编码信息');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '编码匹配失败');
    } finally {
      setEncoding(false);
    }
  };

  const batchAutoEncode = async () => {
    const selectedRows = rows.filter((row) => selectedOrderIds.includes(row._id));
    if (!selectedRows.length) {
      message.warning('请先勾选需要自动匹配的订单');
      return;
    }
    try {
      setBatchEncoding(true);
      // 先为用户勾选且尚未人工确认的订单执行图像检索；高置信结果自动进入编码，
      // 低置信候选则在批量完成后依次弹窗让用户确认。
      const pendingReviews: OrderRow[] = [];
      const imageConfig = await api.imageMatch.config().catch(() => null);
      let imageMatched = 0;
      let imageReview = 0;
      let imageFailed = 0;
      if (imageConfig?.indexed) {
        const matchableRows = selectedRows.filter((row) => row.items?.some((item: any) => item?.image && !item?.matchConfirmed));
        if (matchableRows.length) {
          // 勾选订单一次发送到后端，避免浏览器逐条发出 match-order 请求。
          const batchResult = await api.imageMatch.matchOrders(matchableRows.map((row) => row._id));
          imageMatched = Number(batchResult?.matched || 0);
          imageReview = Number(batchResult?.review || 0);
          imageFailed = Number(batchResult?.failed || 0);
          const rowById = new Map(matchableRows.map((row) => [row._id, row]));
          for (const imageResult of batchResult?.results || []) {
            const row = rowById.get(imageResult?.orderId);
            if (!row || imageResult?.status === 'failed') continue;
            const candidates = imageResult?.candidates || [];
            // “待确认”只是一组候选，不能把第一张候选当作已经匹配成功。
            const confirmedImage = imageResult?.matched ? imageResult?.candidate?.relPath || null : null;
            if (imageResult?.review && candidates.length) {
              const subItem = row.items?.find((item: any) => String(item?.itemId || '') === String(imageResult.itemId || ''));
              pendingReviews.push({
                ...row,
                subItemId: imageResult.itemId,
                encodeParts: subItem?.encodeParts || {},
                matchCandidates: candidates,
                matchImage: null,
                matchConfirmed: false,
              });
            }
          }
        }
      } else {
        message.warning('图片图库尚未完成索引，本次仅生成编码；请先到“图片匹配”完成图库索引后再执行批量自动匹配。');
      }
      const result = await api.batchAutoEncode({
        ids: selectedRows.map((row) => row._id),
      });
      message.success(`批量处理完成：编码共 ${result.total} 条，已生成 ${result.encoded} 条，未完整匹配 ${result.unencoded} 条；图片自动确认 ${imageMatched} 条，待人工确认 ${imageReview} 条${imageFailed ? `，图片失败 ${imageFailed} 条` : ''}`);
      setSelectedOrderIds([]);
      load();
      if (pendingReviews.length) {
        setBatchImageReview({ open: true, rows: pendingReviews });
        message.info(`有 ${pendingReviews.length} 条图片候选需要人工确认，请在候选总览中批量选择`);
      }
    } catch (error: any) {
      message.error(error?.response?.data?.message || '批量自动匹配失败');
    } finally {
      setBatchEncoding(false);
    }
  };

  /** 勾选主单后，逐个确认其下每个子单的最终编码规则。 */
  const batchConfirmAndRememberProductRules = async () => {
    const selectedRows = rows.filter((row) => selectedOrderIds.includes(row._id));
    if (!selectedRows.length) {
      message.warning('请先勾选需要确认并记住的订单');
      return;
    }
    try {
      setBatchRuleConfirming(true);
      const result = await api.batchConfirmProductSkuEncodingRules(selectedRows.map((row) => row._id));
      message.success(`确认完成：共处理 ${result.total} 个子单，已记住 ${result.confirmed} 个${result.skipped ? `，跳过 ${result.skipped} 个` : ''}`);
      if (result.skippedReasons?.length) message.warning(`部分子单未保存：${result.skippedReasons[0]}`);
      setSelectedOrderIds([]);
      load();
    } catch (error: any) {
      message.error(error?.response?.data?.message || '批量确认商品编码规则失败');
    } finally {
      setBatchRuleConfirming(false);
    }
  };

  const openDetail = async (row: OrderRow) => {
    setDetail(row);
    setEncodeParts({ factoryCode: '', material: '', model: '', color: '', imageFileName: '', giftMaterial: '', shippingTemplate: '', ...(row.encodeParts || {}) });
    setQuickOptionsLoading(true);
    try {
      const factoryId = row.encodeMatch?.site?.factoryId;
      const [materials, gifts, templates, specs] = await Promise.all([
        api.master.materials.list({ type: 'material' }),
        api.master.materials.list({ type: 'gift' }),
        api.master.shippingTemplateRules.list(),
        factoryId ? api.master.factoryProductSpecs.list(factoryId) : Promise.resolve([]),
      ]);
      setQuickEncodeOptions({ materials, gifts, templates, specs });
    } catch (error: any) {
      message.error(error?.response?.data?.message || '编码下拉选项加载失败，可直接手工输入');
    } finally {
      setQuickOptionsLoading(false);
    }
  };

  const saveEncode = async () => {
    if (!detail) return;
    try {
      setEncoding(true);
      const result = await api.updateEncode(detail._id, encodeParts);
      applyEncodeResult(detail._id, result);
      message.success('编码已保存');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '编码保存失败');
    } finally {
      setEncoding(false);
    }
  };

  const openQuickEncode = async (row: OrderRow, forRule = false) => {
    setQuickEncodeRow(row);
    setQuickEncodeForRule(forRule);
    setQuickEncodeParts({ factoryCode: '', material: '', model: '', color: '', imageFileName: '', giftMaterial: '', shippingTemplate: '', ...(row.encodeParts || {}) });
    setQuickEncodeOptions({ materials: [], gifts: [], specs: [], templates: [] });
    setQuickOptionsLoading(true);
    try {
      const factoryId = row.encodeMatch?.site?.factoryId;
      const [materials, gifts, templates, specs] = await Promise.all([
        api.master.materials.list({ type: 'material' }),
        api.master.materials.list({ type: 'gift' }),
        api.master.shippingTemplateRules.list(),
        factoryId ? api.master.factoryProductSpecs.list(factoryId) : Promise.resolve([]),
      ]);
      setQuickEncodeOptions({ materials, gifts, templates, specs });
    } catch (error: any) {
      message.error(error?.response?.data?.message || '可选项加载失败，仍可直接填写后保存');
    } finally {
      setQuickOptionsLoading(false);
    }
  };

  const saveQuickEncode = async () => {
    if (!quickEncodeRow) return;
    try {
      setEncoding(true);
      const result = await api.updateEncode(quickEncodeRow._id, quickEncodeParts, false, quickEncodeRow.subItemId);
      applyEncodeResult(quickEncodeRow._id, result);
      if (quickEncodeForRule) {
        const ruleResult = await api.confirmProductSkuEncodingRule(quickEncodeRow._id, quickEncodeRow.subItemId);
        applyEncodeResult(quickEncodeRow._id, ruleResult);
      }
      setQuickEncodeRow(null);
      setQuickEncodeForRule(false);
      message.success(quickEncodeForRule ? '规则已更新并重新确认' : '编码已保存');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '编码保存失败');
    } finally {
      setEncoding(false);
    }
  };

  /** 删除全局 SKU 确认规则，并立即清除当前子单的“已应用”状态。 */
  const cancelProductSkuRule = async (row: OrderRow) => {
    try {
      setEncoding(true);
      const result = await api.removeProductSkuEncodingRule(row._id, row.subItemId);
      applyEncodeResult(row._id, result);
      message.success(result.removed ? '已取消确认；后续订单将重新自动匹配' : '确认规则已不存在，当前状态已刷新');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '取消确认失败');
    } finally {
      setEncoding(false);
    }
  };

  const openInlineEncodeEdit = async (row: OrderRow, key: string) => {
    setInlineEncodeEdit({ orderId: row._id, itemId: row.subItemId, key });
    setQuickOptionsLoading(true);
    try {
      const factoryId = row.encodeMatch?.site?.factoryId;
      const [materials, gifts, templates, specs] = await Promise.all([
        api.master.materials.list({ type: 'material' }),
        api.master.materials.list({ type: 'gift' }),
        api.master.shippingTemplateRules.list(),
        factoryId ? api.master.factoryProductSpecs.list(factoryId) : Promise.resolve([]),
      ]);
      setQuickEncodeOptions({ materials, gifts, templates, specs });
    } catch (error: any) {
      message.error(error?.response?.data?.message || '可选项加载失败');
    } finally {
      setQuickOptionsLoading(false);
    }
  };

  const saveInlineEncodePart = async (row: OrderRow, key: string, value: string) => {
    const parts = { factoryCode: '', material: '', model: '', color: '', imageFileName: '', giftMaterial: '', shippingTemplate: '', ...(row.encodeParts || {}), [key]: value };
    try {
      setEncoding(true);
      const result = await api.updateEncode(row._id, parts, false, row.subItemId);
      applyEncodeResult(row._id, result);
      message.success('该段编码已保存');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '编码保存失败');
    } finally {
      setEncoding(false);
      setInlineEncodeEdit(null);
    }
  };

  const learnCompatibleModelForRow = async (row: OrderRow) => {
    const parts = { factoryCode: '', material: '', model: '', color: '', imageFileName: '', giftMaterial: '', shippingTemplate: '', ...(row.encodeParts || {}) };
    if (!parts.material || !parts.model) {
      message.warning('请先完成材质和工厂机型的确认，再维护兼容机型');
      return;
    }
    try {
      setEncoding(true);
      const result = await api.updateEncode(row._id, parts, true, row.subItemId);
      applyEncodeResult(row._id, result);
      const learned = result.compatibilityLearning;
      message.success(learned?.added ? `已将「${learned.originalModel}」写入 ${learned.added} 条产品规格的兼容机型` : learned?.reason || '兼容机型已存在，无需重复维护');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '兼容机型维护失败');
    } finally {
      setEncoding(false);
    }
  };

  const detailEncodeOptions = (key: string) => {
    if (key === 'material') return quickEncodeOptions.materials.filter((item) => item.enabled !== false).map((item) => ({ value: item.name, label: `${item.code} · ${item.name}` }));
    if (key === 'giftMaterial') return quickEncodeOptions.gifts.filter((item) => item.enabled !== false).map((item) => ({ value: item.name, label: `${item.code} · ${item.name}` }));
    if (key === 'model') return [...new Set(quickEncodeOptions.specs.map((item) => item.model).filter(Boolean))].map((item) => ({ value: item, label: item }));
    if (key === 'color') return [...new Set(quickEncodeOptions.specs.map((item) => item.color).filter(Boolean))].map((item) => ({ value: item, label: item }));
    return uniqueShippingTemplateOptions(quickEncodeOptions.templates);
  };

  const patchImageMatch = (orderId: string, patch: Record<string, any>, itemId?: string) => {
    const apply = (row: OrderRow) => itemId
      ? { ...row, items: row.items.map((item: any) => String(item?.itemId || '') === itemId ? { ...item, ...patch } : item) }
      : { ...row, ...patch };
    setRows((current) => current.map((row) => row._id === orderId ? apply(row) : row));
    setDetail((current) => current && current._id === orderId ? apply(current) : current);
  };

  /** 订单页内嵌候选图选择：复用图片匹配页面已有的索引、候选与人工确认接口。 */
  const openImagePicker = async (row: OrderRow, initialCandidates?: any[], forceRematch = false) => {
    const existingCandidates = normalizedMatchCandidates(initialCandidates || row.matchCandidates);
    setImagePicker({ open: true, loading: true, row, candidates: existingCandidates });
    try {
      const config = await api.imageMatch.config();
      setImageIndexPath(config.rootPath || '');
      // 浏览器兼容索引没有可供后端读取的真实路径，预览必须恢复本浏览器保存的目录句柄。
      if (config.indexMode === 'browser' && config.galleryId) {
        const handle = await getImageMatchGalleryHandle(config.galleryId).catch(() => null);
        if (handle) {
          setBrowserGalleryHandle(handle);
          setImageIndexPath(`浏览器目录：${config.galleryName || handle.name}`);
        }
      }
      if (!config.indexed) {
        setImagePicker((current) => ({ ...current, loading: false }));
        return;
      }
      // 已经有候选时直接展示，避免批量匹配后弹窗又为同一订单发一次 match-order。
      if (existingCandidates.length && !forceRematch) {
        const response = await api.imageMatch.candidates(row._id, row.subItemId).catch(() => null);
        const candidates = normalizedMatchCandidates(response?.candidates || existingCandidates);
        const confirmed = response?.status === 'matched' || row.matchConfirmed;
        setImagePicker({
          open: true,
          loading: false,
          row: {
            ...row,
            matchCandidates: candidates,
            matchImage: response?.matchImage ?? row.matchImage ?? null,
            matchSimilarity: response?.matchSimilarity ?? row.matchSimilarity ?? null,
            matchConfirmed: confirmed,
          },
          candidates,
        });
        return;
      }
      const result = await api.imageMatch.matchOrder(row._id, row.subItemId);
      // 浏览器兼容扫描的旧接口只返回 candidate；统一转为候选数组，避免有效候选被显示成“暂无候选”。
      const candidates = normalizedMatchCandidates(result?.candidates?.length ? result.candidates : (result?.candidate ? [result.candidate] : []));
      const confirmedImage = result?.matched ? result?.candidate?.relPath || null : null;
      const similarity = result?.score ?? result?.candidate?.score ?? result?.candidate?.similarity ?? null;
      patchImageMatch(row._id, {
        matchStatus: result?.status || 'pending',
        matchImage: confirmedImage,
        matchSimilarity: similarity,
        matchConfirmed: !!result?.matched,
        matchCandidates: candidates,
      }, row.subItemId);
      // 自动命中也必须重新生成编码，否则图片已确认但“图片段”仍会是空值。
      if (result?.matched) {
        const encodeResult = await api.autoEncode(row._id, row.subItemId).catch(() => null);
        if (encodeResult) applyEncodeResult(row._id, encodeResult);
      }
      setImagePicker({ open: true, loading: false, row: { ...row, matchCandidates: candidates, matchImage: confirmedImage, matchSimilarity: similarity, matchConfirmed: !!result?.matched }, candidates });
    } catch (error: any) {
      setImagePicker((current) => ({ ...current, loading: false }));
      message.error(error?.response?.data?.message || '图片候选加载失败');
    }
  };

  const startInlineImageIndex = async () => {
    const rootPath = imageIndexPath.trim();
    if (!rootPath) {
      message.warning('请输入本地图库路径');
      return;
    }
    try {
      setImageIndexing(true);
      await api.imageMatch.saveLocalGallery({ rootPath });
      await api.imageMatch.startIndex();
      message.info('本地图索引已启动，完成后可点击“重新搜索候选”');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '启动本地索引失败');
    } finally {
      setImageIndexing(false);
    }
  };

  /** 与“图片匹配 > 浏览器兼容扫描”完全一致：浏览器直接选目录，不经过 pick-local-folder 接口。 */
  const pickInlineImageFolder = async () => {
    const picker = (window as any).showDirectoryPicker;
    if (!picker) { message.error('当前浏览器不支持选择文件夹，请使用 Chrome 或 Edge'); return; }
    try {
      setPickingImageFolder(true);
      const handle = await picker();
      const galleryId = `browser-${Date.now()}`;
      setBrowserGalleryHandle(handle);
      setImageIndexPath(`浏览器目录：${handle.name}`);
      await saveImageMatchGalleryHandle(galleryId, handle);
      await api.imageMatch.saveConfig({ galleryId, galleryName: handle.name, rootPath: '', indexMode: 'browser' });
      const files = await browserWalkDir(handle);
      if (!files.length) { message.warning('所选文件夹内没有图片'); return; }
      setImageIndexing(true);
      const indexed: { relPath: string; fileName: string; gray: number[]; size: number; mtimeMs: number }[] = [];
      for (let i = 0; i < files.length; i += 1) {
        try { indexed.push({ relPath: files[i].relPath, fileName: files[i].file.name, gray: await browserFileGray(files[i].file), size: files[i].file.size, mtimeMs: files[i].file.lastModified }); } catch { /* 跳过损坏图片 */ }
      }
      for (let i = 0; i < indexed.length; i += 500) await api.imageMatch.ingest(galleryId, indexed.slice(i, i + 500));
      message.success(`已完成浏览器兼容扫描：${indexed.length} 张图片，正在检索候选`);
      await searchImageCandidates();
    } catch (error: any) {
      if (error?.name !== 'AbortError') message.error(error?.response?.data?.message || `选择或扫描文件夹失败：${error?.message || ''}`);
    } finally {
      setPickingImageFolder(false);
      setImageIndexing(false);
    }
  };

  useEffect(() => {
    if (!browserGalleryHandle) return;
    let cancelled = false;
    const relPaths = [imagePicker.row?.matchImage, ...imagePicker.candidates.map((item: any) => item.relPath)].filter(Boolean) as string[];
    (async () => {
      const added: Record<string, string> = {};
      for (const relPath of relPaths) {
        if (browserImageUrlsRef.current[relPath]) continue;
        try {
          let dir = browserGalleryHandle;
          const parts = relPath.split('/');
          for (let i = 0; i < parts.length - 1; i += 1) dir = await dir.getDirectoryHandle(parts[i]);
          const file = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
          added[relPath] = URL.createObjectURL(file);
        } catch { /* 文件不存在或用户未授权 */ }
      }
      if (!cancelled && Object.keys(added).length) { browserImageUrlsRef.current = { ...browserImageUrlsRef.current, ...added }; setBrowserImageUrls({ ...browserImageUrlsRef.current }); }
    })();
    return () => { cancelled = true; };
  }, [browserGalleryHandle, imagePicker.row?.matchImage, imagePicker.candidates]);

  const candidateImageUrl = (relPath?: string | null) => browserImageUrls[relPath || ''] || localImageUrl(relPath);

  /** 人工补图：保存到当前图库的“订单上传”目录，建立索引并直接确认绑定本订单。 */
  const uploadAndConfirmImage = async (file?: File) => {
    const row = imagePicker.row;
    if (!row || !file) return;
    try {
      setImageUploading(true);
      const result = await api.imageMatch.uploadAndConfirm(row._id, file);
      const candidate = { relPath: result.relPath, fileName: result.fileName, score: 1 };
      const encodeResult = await api.autoEncode(row._id).catch(() => null);
      const patch = {
        matchStatus: 'matched',
        matchImage: result.relPath,
        matchSimilarity: 1,
        matchConfirmed: true,
        matchCandidates: [candidate, ...(row.matchCandidates || []).filter((item: any) => item.relPath !== result.relPath)],
      };
      patchImageMatch(row._id, patch);
      if (encodeResult) applyEncodeResult(row._id, encodeResult);
      setImagePicker((current) => current.row?._id === row._id
        ? { ...current, row: { ...current.row, ...patch }, candidates: patch.matchCandidates }
        : current);
      message.success('图片已上传到当前图库并确认匹配');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '上传并确认图片失败');
    } finally {
      setImageUploading(false);
      if (imageUploadRef.current) imageUploadRef.current.value = '';
    }
  };

  /** 已确认图片可撤回，重新回到候选选择状态，图片段随之清空。 */
  const undoConfirmedImage = async () => {
    const row = imagePicker.row;
    if (!row) return;
    try {
      setImagePicker((current) => ({ ...current, loading: true }));
      await api.imageMatch.undo(row._id, row.subItemId);
      const encodeResult = await api.autoEncode(row._id, row.subItemId).catch(() => null);
      const patch = {
        matchStatus: 'review',
        matchImage: null,
        matchSimilarity: null,
        matchConfirmed: false,
        matchCandidates: row.matchCandidates || [],
      };
      patchImageMatch(row._id, patch, row.subItemId);
      if (encodeResult) applyEncodeResult(row._id, encodeResult);
      setImagePicker((current) => current.row?._id === row._id ? { ...current, loading: false, row: { ...current.row, ...patch } } : current);
      message.success('已撤回图片确认，可重新选择候选');
    } catch (error: any) {
      setImagePicker((current) => ({ ...current, loading: false }));
      message.error(error?.response?.data?.message || '撤回图片确认失败');
    }
  };

  /** 没有合适候选时，直接将订单送入待作图队列。 */
  const moveImageOrderToPendingDesign = async () => {
    const row = imagePicker.row;
    if (!row) return;
    await doTransition(row, 'pending_design');
    setImagePicker({ open: false, loading: false, row: null, candidates: [] });
  };

  const searchImageCandidates = async () => {
    if (imagePicker.row) await openImagePicker(imagePicker.row, undefined, true);
  };

  const confirmImageCandidate = async (candidate: any) => {
    const row = imagePicker.row;
    if (!row || !candidate?.relPath) return;
    try {
      setImagePicker((current) => ({ ...current, loading: true }));
      await api.imageMatch.confirm(row._id, candidate.relPath, row.subItemId);
      const encodeResult = await api.autoEncode(row._id, row.subItemId).catch(() => null);
      patchImageMatch(row._id, { matchStatus: 'matched', matchImage: candidate.relPath, matchSimilarity: candidate.score ?? candidate.similarity ?? null, matchConfirmed: true }, row.subItemId);
      if (encodeResult) applyEncodeResult(row._id, encodeResult);
      message.success('已确认图片匹配并更新编码');
      setImagePicker({ open: false, loading: false, row: null, candidates: [] });
    } catch (error: any) {
      setImagePicker((current) => ({ ...current, loading: false }));
      message.error(error?.response?.data?.message || '确认图片匹配失败');
    }
  };

  /** 用户关闭候选窗口时，仅撤销候选的临时状态；不把候选图写入图片段。 */
  const dismissImagePicker = async () => {
    const row = imagePicker.row;
    try {
      if (row && !row.matchConfirmed) {
        await api.imageMatch.dismiss(row._id);
        const encodeResult = await api.autoEncode(row._id).catch(() => null);
        patchImageMatch(row._id, {
          matchStatus: imagePicker.candidates.length ? 'review' : 'pending',
          matchImage: null,
          matchSimilarity: null,
          matchConfirmed: false,
          matchCandidates: imagePicker.candidates,
        });
        if (encodeResult) applyEncodeResult(row._id, encodeResult);
      }
    } catch (error: any) {
      message.error(error?.response?.data?.message || '取消图片匹配失败');
      return;
    }
    setImagePicker({ open: false, loading: false, row: null, candidates: [] });
  };

  /** 候选总览中确认某一订单图片；其余订单保持展示，无需等待下一条弹窗。 */
  const confirmBatchImageCandidate = async (row: OrderRow, candidate: any) => {
    if (!candidate?.relPath || batchConfirmingId) return;
    try {
      const reviewKey = `${row._id}:${row.subItemId || ''}`;
      setBatchConfirmingId(reviewKey);
      await api.imageMatch.confirm(row._id, candidate.relPath, row.subItemId);
      const encodeResult = await api.autoEncode(row._id, row.subItemId).catch(() => null);
      // 批量候选总览确认后，立即同步当前子单的图片状态；否则编码已更新但悬浮预览仍会误判为“未确认”。
      patchImageMatch(row._id, {
        matchStatus: 'matched',
        matchImage: candidate.relPath,
        matchSimilarity: candidate.score ?? candidate.similarity ?? null,
        matchConfirmed: true,
      }, row.subItemId);
      if (encodeResult) applyEncodeResult(row._id, encodeResult);
      setBatchImageReview((current) => {
        const remaining = current.rows.filter((item) => `${item._id}:${item.subItemId || ''}` !== reviewKey);
        return { open: remaining.length > 0, rows: remaining };
      });
      message.success(`已确认订单 ${row.norm?.orderNo || row.orderNo || ''} 的匹配图片`);
    } catch (error: any) {
      message.error(error?.response?.data?.message || '确认图片匹配失败');
    } finally {
      setBatchConfirmingId('');
    }
  };

  const renderInlineEncodePart = (row: OrderRow, key: string, label: string) => {
    const value = row.encodeParts?.[key as keyof NonNullable<OrderRow['encodeParts']>] || '';
    const pendingMaterialReview = key === 'material' && hasPendingMaterialLengthReview(row);
    const editing = inlineEncodeEdit?.orderId === row._id && inlineEncodeEdit.itemId === row.subItemId && inlineEncodeEdit.key === key;
    if (!editing) {
      const tooltipContent = key === 'imageFileName'
        ? (
          <div style={{ width: 230 }}>
            <Typography.Text style={{ color: '#fff', display: 'block', marginBottom: 8, overflowWrap: 'anywhere' }}>
              {label}：{value || '未填写'}
            </Typography.Text>
            {row.matchImage ? (
              <Image
                preview={false}
                src={candidateImageUrl(row.matchImage)}
                width={210}
                height={150}
                style={{ objectFit: 'contain', display: 'block', background: '#fff' }}
              />
            ) : (
              <Typography.Text style={{ color: '#bfbfbf' }}>暂无已确认的本地匹配图片，点击后可进行匹配。</Typography.Text>
            )}
          </div>
        )
        : `${label}：${value || '未填写'}（点击修改）`;
      return (
        <Tooltip title={tooltipContent} overlayStyle={{ maxWidth: 260 }}>
          <Input
            readOnly
            size="small"
            value={value}
            placeholder={`点击选择${label}`}
            aria-label={`修改${label}`}
            suffix={<DownOutlined style={{ color: '#8c8c8c', fontSize: 10 }} />}
            style={{ cursor: 'pointer', width: '100%', background: value ? '#f0f7ff' : '#fff', borderColor: pendingMaterialReview ? '#faad14' : (value ? '#91caff' : undefined) }}
            onClick={() => key === 'imageFileName' ? openImagePicker(row) : openInlineEncodeEdit(row, key)}
          />
        </Tooltip>
      );
    }

    if (key === 'imageFileName' || key === 'factoryCode') {
      return (
        <Input
          autoFocus
          size="small"
          defaultValue={value}
          style={{ width: '100%' }}
          placeholder={key === 'factoryCode' ? '输入工厂编码' : '输入图片文件名'}
          onPressEnter={(event) => saveInlineEncodePart(row, key, event.currentTarget.value)}
          onBlur={(event) => saveInlineEncodePart(row, key, event.currentTarget.value)}
        />
      );
    }

    const options = key === 'material'
      ? quickEncodeOptions.materials.filter((item) => item.enabled !== false).map((item) => ({ value: item.name, label: `${item.code} · ${item.name}` }))
      : key === 'giftMaterial'
        ? quickEncodeOptions.gifts.filter((item) => item.enabled !== false).map((item) => ({ value: item.name, label: `${item.code} · ${item.name}` }))
        : key === 'model'
        ? [...new Set(quickEncodeOptions.specs.map((item) => item.model).filter(Boolean))].map((item) => ({ value: item, label: item }))
        : key === 'color'
          ? [...new Set(quickEncodeOptions.specs.map((item) => item.color).filter(Boolean))].map((item) => ({ value: item, label: item }))
          : uniqueShippingTemplateOptions(quickEncodeOptions.templates);
    return (
      <Select
        autoFocus
        showSearch
        open
        allowClear
        size="small"
        loading={quickOptionsLoading}
        value={value || undefined}
        placeholder={`搜索${label}`}
        options={options}
        filterOption={fuzzyOptionFilter}
        popupMatchSelectWidth={420}
        listHeight={320}
        style={{ width: '100%' }}
        onChange={(next) => saveInlineEncodePart(row, key, next || '')}
        onBlur={() => !quickOptionsLoading && setInlineEncodeEdit(null)}
      />
    );
  };

  const colMetaMap = useMemo(() => {
    const map = new Map<string, ColumnMeta>();
    map.set(COL_SOURCE, { key: COL_SOURCE, label: '来源', kind: 'special' });
    map.set(COL_ORDERNO, { key: COL_ORDERNO, label: '订单号', kind: 'special' });
    normFields.forEach((f) =>
      map.set(prefixNorm(f.key), { key: prefixNorm(f.key), label: f.label || f.key, kind: 'norm' }),
    );
    rawFields.forEach((f) =>
      map.set(prefixRaw(f.key), { key: prefixRaw(f.key), label: f.key, kind: 'raw' }),
    );
    ITEM_META.forEach((m) => map.set(m.key, { key: m.key, label: m.label, kind: 'item' }));
    return map;
  }, [normFields, rawFields]);

  const transferData = useMemo(
    () => [
      { key: COL_SOURCE, title: '来源' },
      { key: COL_ORDERNO, title: '订单号' },
      ...ITEM_META.map((m) => ({ key: m.key, title: `${m.label}（商品）` })),
      ...normFields.map((f) => ({
        key: prefixNorm(f.key),
        title: `${f.label || f.key}${f.sample != null ? ` · ${truncate(f.sample)}` : ''}`,
      })),
      ...rawFields.map((f) => ({
        key: prefixRaw(f.key),
        title: `${f.key}（原始）${f.sample != null ? ` · ${truncate(f.sample)}` : ''}`,
      })),
    ],
    [normFields, rawFields],
  );

  const columns: ColumnsType<OrderRow> = useMemo(() => {
    const labelStyle = { color: '#8c8c8c', fontSize: 12, whiteSpace: 'nowrap' as const };
    const sectionStyle = { minWidth: 0, display: 'flex', flexDirection: 'column' as const, gap: 5 };
    // 固定八个业务列。空数据时 Table 不会再按标题文字长度压缩并打乱表头位置。
    const overviewGridStyle = {
      display: 'grid',
      gridTemplateColumns: 'minmax(260px, 2fr) repeat(7, minmax(150px, 1fr))',
      minWidth: 1310,
      gap: '12px 18px',
    };
    const encodeField = (row: OrderRow, key: string, label: string) => {
      const pendingReview = key === 'material' && hasPendingMaterialLengthReview(row);
      const ruleConflict = key === 'material' && row.encodeMatch?.ruleConflict;
      return (
        <div style={{ display: 'grid', gridTemplateColumns: '50px minmax(0, 1fr)', alignItems: 'center', gap: 5 }}>
          <span style={labelStyle}>{label}</span>
          <div style={{ minWidth: 0 }}>
            {renderInlineEncodePart(row, key, label)}
            {!pendingReview && ruleConflict && <Tooltip title="当前原始编码或规格与历史确认规则不同，系统未套用旧规则；请核对后重新确认。"><Tag color="red" style={{ marginTop: 3, marginInlineEnd: 0 }}>商品信息已变化</Tag></Tooltip>}
          </div>
        </div>
      );
    };
    const appliedRuleStatus = (row: OrderRow) => row.encodeMatch?.ruleApplied
      ? <Tag color="green" style={{ marginInlineEnd: 0 }}>已应用确认规则</Tag>
      : null;
    const cancelRuleAction = (row: OrderRow) => row.encodeMatch?.ruleApplied
      ? <Popconfirm
          title="取消当前商品 SKU 的确认规则？"
          description="后续相同商品将重新走自动匹配，当前订单的编码不会被清空。"
          okText="取消确认"
          cancelText="保留"
          onConfirm={() => cancelProductSkuRule(row)}
        >
          <Button size="small" type="link" danger loading={encoding}>取消确认</Button>
        </Popconfirm>
      : null;
    return [{
      title: (
        <div style={overviewGridStyle}>
          <span>商品信息</span>
          <span>订单时间</span>
          <span>平台与状态</span>
          <span>原始编码与规格</span>
          <span>匹配编码（四/五段）</span>
          <span>收件信息</span>
          <span>快递面单</span>
          <span>操作</span>
        </div>
      ),
      key: 'overview',
      render: (_: any, row: OrderRow) => {
        const raw = row.raw || {};
        const item = rawItemOf(row);
        const isObrase = row.source === 'obrase';
        const factory = resolveFactoryByCountry(row, businessSites);
        const statusInfo = platformStatus(isObrase ? (item.status || raw.status || row.norm?.status) : (raw.platformStatus || row.norm?.status));
        const address = isObrase
          ? [raw.receiverState, raw.receiverCity, raw.receiverZip, raw.receiverAddress].map(rawText).filter(Boolean).join(' ')
          : [raw.receiverProvince, raw.receiverCity, raw.receiverDistrict, raw.address, raw.addressTwo].map(rawText).filter(Boolean).join(' ');
        // 多鸿明确以 sendStatus 判定：0 = 已推送；汉森沿用推送标识字段。
        const pushed = isObrase ? String(raw.sendStatus ?? '') === '0' : Boolean(raw.pushId || raw.pushTime || raw.pushName);
        const rawItems = isObrase
          ? (Array.isArray(raw.orders) ? raw.orders : [])
          : (Array.isArray(raw.goodsList) ? raw.goodsList : raw.items || []);
        const hasMultipleItems = (row.items?.length || 0) > 1;
        if (hasMultipleItems) {
          const groupGridStyle = overviewGridStyle;
          return (
            <div style={{
              ...groupGridStyle,
              alignItems: 'stretch',
              rowGap: 0,
              padding: '8px 12px 10px',
              background: '#fbfdff',
              border: '1px solid #d6e4ff',
              borderLeft: '3px solid #1677ff',
              borderRadius: 8,
            }}>
              <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8, padding: '0 0 8px', borderBottom: '1px solid #d6e4ff' }}>
                <Tag color="blue" style={{ marginInlineEnd: 0 }}>多件订单</Tag>
                <Typography.Text strong>共 {row.items.length} 件</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>勾选该订单将处理全部 {row.items.length} 个子单</Typography.Text>
              </div>
              {row.items.map((subItem: any, index: number) => {
                const rawItem = rawItems[index] || {};
                const subTitle = rawText(rawItem.tittle || rawItem.title || subItem.title);
                const subImage = rawText(rawItem.picPath || rawItem.skuImage || subItem.image);
                const subItemId = rawText(rawItem.oid || rawItem.id || rawItem.numIid || subItem.itemId);
                const subSkuId = rawText(rawItem.skuId || rawItem.platformSkuId || subItem.skuId);
                const subCode = rawText(rawItem.sourceOutSkuId || rawItem.outerIid || rawItem.outerSkuId || rawItem.outerId || subItem.skuCode);
                const subSpec = rawText(rawItem.skuPropertiesName || rawItem.specification || subItem.sku);
                const encodeRow: OrderRow = {
                  ...row,
                  subItemId: subItemId,
                  encodeParts: subItem.encodeParts || (index === 0 ? row.encodeParts : {}),
                  encode: subItem.encode ?? (index === 0 ? row.encode : null),
                  encodeMatch: subItem.encodeMatch || (index === 0 ? row.encodeMatch : {}),
                  matchImage: subItem.matchImage ?? (index === 0 ? row.matchImage : null),
                  matchStatus: subItem.matchStatus || (index === 0 ? row.matchStatus : undefined),
                  matchConfirmed: subItem.matchConfirmed ?? (index === 0 ? row.matchConfirmed : false),
                };
                const currentWorkflow = row.workflowStatus || 'pending_review';
                const canMoveToDesign = currentWorkflow === 'pending_review';
                return (
                  <Fragment key={`${subItem.itemId || subItem.skuId || index}`}>
                    <div style={{ gridColumn: 1, gridRow: index + 2, display: 'flex', gap: 10, minWidth: 0, padding: '12px 0', borderTop: index ? '1px solid #dfe7f3' : undefined }}>
                      {subImage ? <Image src={imgProxy(subImage)} fallback={subImage} width={96} height={84} wrapperStyle={{ width: 96, height: 84, flex: '0 0 96px', display: 'block', background: '#fafafa' }} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} /> : <div style={{ width: 96, height: 84, display: 'grid', placeItems: 'center', background: '#fafafa', color: '#999', flex: '0 0 96px' }}>无图</div>}
                      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <Tag color="default" style={{ width: 'fit-content', marginInlineEnd: 0 }}>子单 {index + 1} / {row.items.length}</Tag>
                        {hasPendingMaterialLengthReview(encodeRow) && <Tag color="orange" style={{ width: 'fit-content', marginInlineEnd: 0 }}>自动编码长度不一致</Tag>}
                        <Typography.Text strong ellipsis={{ tooltip: subTitle }}>{subTitle || '—'}</Typography.Text>
                        <Typography.Text type="secondary" ellipsis>商品ID：{subItemId || '—'}</Typography.Text>
                        <Typography.Text type="secondary" ellipsis>SKUID：{subSkuId || '—'}</Typography.Text>
                      </div>
                    </div>
                    {index === 0 && <div style={{ ...sectionStyle, gridColumn: 2, gridRow: `2 / span ${row.items.length}`, justifyContent: 'center', alignSelf: 'stretch', padding: '12px 8px', margin: '8px 0 0', background: '#f5f9ff', borderRadius: 6 }}>
                      <Typography.Text ellipsis>订单号：{rawText(raw.tid || raw.platformOid || row.norm?.orderNo || row.orderNo) || '—'}</Typography.Text>
                      <Typography.Text type="secondary">付款：{formatOrderDate(rawItem.payTime || raw.payTime || row.norm?.payTime)}</Typography.Text>
                      <Typography.Text type="secondary">承诺：{formatOrderDate(isObrase ? raw.buyerEmail : raw.promiseDeliveryTime)}</Typography.Text>
                    </div>}
                    <div style={{ ...sectionStyle, gridColumn: 3, gridRow: index + 2, padding: '12px 0', borderTop: index ? '1px solid #dfe7f3' : undefined }}>
                      <Typography.Text ellipsis>平台：{rawText(isObrase ? (raw.sourceType || row.norm?.channel) : (raw.platformType || row.norm?.channel)) || '—'}</Typography.Text>
                      <Typography.Text ellipsis>店铺：{rawText(raw.shopName || raw.platformShopName || row.norm?.shop) || '—'}</Typography.Text>
                      <Space size={4} wrap><Tag color={statusInfo.color}>{statusInfo.label}</Tag><Tag color={pushed ? 'green' : 'default'}>{pushed ? '已推送' : '未推送'}</Tag></Space>
                    </div>
                    <div style={{ gridColumn: 4, gridRow: index + 2, minWidth: 0, padding: '12px 0', borderTop: index ? '1px solid #dfe7f3' : undefined }}>
                      <Typography.Text style={{ display: 'block', overflowWrap: 'anywhere' }}>编码：{subCode || '—'}</Typography.Text>
                      <Typography.Text type="secondary" style={{ display: 'block', overflowWrap: 'anywhere' }}>规格：{formatSpecification(subSpec)}</Typography.Text>
                    </div>
                    <div style={{ ...sectionStyle, gridColumn: 5, gridRow: index + 2, padding: '12px 0', borderTop: index ? '1px solid #dfe7f3' : undefined }}>
                      {row.source === 'obrase' && encodeField(encodeRow, 'factoryCode', '工厂')}
                      {encodeField(encodeRow, 'material', '材质')}
                      {encodeField(encodeRow, 'model', '机型')}
                      {encodeField(encodeRow, 'color', '颜色')}
                      {encodeField(encodeRow, 'imageFileName', '图片')}
                      {(encodeRow.encodeMatch?.giftMatched?.sourceCode || encodeRow.encodeParts?.giftMaterial) && encodeField(encodeRow, 'giftMaterial', '赠品')}
                    </div>
                    {index === 0 && <div style={{ ...sectionStyle, gridColumn: 6, gridRow: `2 / span ${row.items.length}`, justifyContent: 'center', alignSelf: 'stretch', padding: '12px 8px', margin: '8px 0 0', background: '#f5f9ff', borderRadius: 6 }}>
                      <Typography.Text ellipsis>地址：{address || '—'}</Typography.Text>
                      <Typography.Text>姓名：{rawText(isObrase ? (raw.receiverName || row.norm?.buyerName) : (raw.consigneeName || row.norm?.buyerName)) || '—'}</Typography.Text>
                      <Typography.Text>电话：{rawText(isObrase ? (raw.receiverMobile || row.norm?.phone) : (raw.phone || row.norm?.phone)) || '—'}</Typography.Text>
                      <Typography.Text ellipsis>买家昵称：{rawText(isObrase ? (raw.buyerNick || row.norm?.buyerNick) : (raw.openBuyerNick || row.norm?.buyerNick)) || '—'}</Typography.Text>
                    </div>}
                    {index === 0 && <div style={{ ...sectionStyle, gridColumn: 7, gridRow: `2 / span ${row.items.length}`, justifyContent: 'center', alignSelf: 'stretch', padding: '12px 8px', margin: '8px 0 0', background: '#f5f9ff', borderRadius: 6 }}>
                      <Input readOnly size="small" value={factory.code || factory.name ? `${factory.code || '—'} - ${factory.name || factory.siteName}` : ''} placeholder="未匹配到目标工厂" style={{ background: '#f0f7ff', borderColor: '#91caff' }} />
                      <Typography.Text type="secondary">快递：{rawText(row.encodeParts?.shippingTemplate) || '待匹配'}</Typography.Text>
                      <Typography.Text type="secondary" ellipsis>收货国家：{rawText(raw.receiverCountry || row.norm?.country || raw.idCard) || '—'}</Typography.Text>
                    </div>}
                    <div style={{ ...sectionStyle, gridColumn: 8, gridRow: index + 2, padding: '12px 0', borderTop: index ? '1px solid #dfe7f3' : undefined }}>
                      <Select
                        size="small"
                        value={canMoveToDesign ? undefined : currentWorkflow}
                        placeholder={canMoveToDesign ? (WORKFLOW_LABELS[currentWorkflow] || currentWorkflow) : undefined}
                        disabled={!canMoveToDesign}
                        onChange={(to: string) => {
                          if (to !== currentWorkflow) void doTransition(row, to);
                        }}
                        options={canMoveToDesign
                          ? [{ value: 'pending_design', label: WORKFLOW_LABELS.pending_design }]
                          : [{ value: currentWorkflow, label: WORKFLOW_LABELS[currentWorkflow] || currentWorkflow }]}
                      />
                      {appliedRuleStatus(encodeRow)}
                      <Space size={2} wrap>
                        <Popconfirm title="将订单原始机型写入当前工厂机型的兼容机型？" okText="确认维护" cancelText="取消" onConfirm={() => learnCompatibleModelForRow(encodeRow)}>
                          <Button size="small" type="link" disabled={!encodeRow.encodeParts?.material || !encodeRow.encodeParts?.model}>维护兼容</Button>
                        </Popconfirm>
                        <Button size="small" type="link" onClick={() => openDetail(row)}>详情</Button>
                        {cancelRuleAction(encodeRow)}
                      </Space>
                    </div>
                  </Fragment>
                );
              })}
            </div>
          );
        }
        const title = rawText(item.tittle || item.title || row.items?.[0]?.title);
        const itemId = rawText(isObrase ? (item.numIid || row.items?.[0]?.itemId) : (item.id || row.items?.[0]?.itemId));
        const skuId = rawText(isObrase ? (item.skuId || row.items?.[0]?.skuId) : (item.platformSkuId || row.items?.[0]?.skuId));
        const outerId = rawText(isObrase ? (item.sourceOutSkuId || item.outerIid || item.outerSkuId || row.items?.[0]?.skuCode) : (item.outerId || row.items?.[0]?.skuCode));
        const specification = rawText(isObrase ? (item.skuPropertiesName || row.items?.[0]?.sku) : (item.specification || row.items?.[0]?.sku));
        const image = rawText(isObrase ? (item.picPath || row.items?.[0]?.image) : (item.skuImage || row.items?.[0]?.image));
        // 新处理结果存到子单；主订单旧字段只在历史订单尚未迁移时兜底读取。
        const encodeRow: OrderRow = row.items?.[0]?.itemId
          ? {
            ...row,
            subItemId: String(row.items[0].itemId),
            encode: row.items[0].encode ?? row.encode,
            encodeParts: row.items[0].encodeParts || row.encodeParts,
            encodeMatch: row.items[0].encodeMatch || row.encodeMatch,
            matchImage: row.items[0].matchImage ?? row.matchImage,
            matchStatus: row.items[0].matchStatus || row.matchStatus,
            matchConfirmed: row.items[0].matchConfirmed ?? row.matchConfirmed,
          }
          : row;
        const currentWorkflow = row.workflowStatus || 'pending_review';
        const canMoveToDesign = currentWorkflow === 'pending_review';
        return (
          <div style={{ ...overviewGridStyle, padding: '4px 0' }}>
            <div style={sectionStyle}>
              <div style={{ display: 'flex', gap: 10, minWidth: 0 }}>
                {image ? (
                  <Image
                    src={imgProxy(image)}
                    // 服务端代理因 CDN 防盗链或网络波动失败时，交给用户浏览器直接加载原图兜底。
                    fallback={image}
                    width={96}
                    height={84}
                    wrapperStyle={{ width: 96, height: 84, flex: '0 0 96px', display: 'block', background: '#fafafa' }}
                    style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                  />
                ) : <div style={{ width: 96, height: 84, background: '#fafafa', color: '#999', display: 'grid', placeItems: 'center', flex: '0 0 96px' }}>无图</div>}
                <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {hasPendingMaterialLengthReview(encodeRow) && <Tag color="orange" style={{ width: 'fit-content', marginInlineEnd: 0 }}>自动编码长度不一致</Tag>}
                  <Typography.Text ellipsis={{ tooltip: title }} strong>{title || '—'}</Typography.Text>
                  <Typography.Text type="secondary" ellipsis>商品ID：{itemId || '—'}</Typography.Text>
                  <Typography.Text type="secondary" ellipsis>SKUID：{skuId || '—'}</Typography.Text>
                </div>
              </div>
            </div>

            <div style={sectionStyle}>
              <Typography.Text ellipsis={{ tooltip: rawText(isObrase ? (raw.tid || row.norm?.orderNo || row.orderNo) : (raw.platformOid || row.norm?.orderNo || row.orderNo)) || '—' }}>订单号：{rawText(isObrase ? (raw.tid || row.norm?.orderNo || row.orderNo) : (raw.platformOid || row.norm?.orderNo || row.orderNo)) || '—'}</Typography.Text>
              <Typography.Text type="secondary">付款：{formatOrderDate((isObrase ? item.payTime : raw.payTime) || raw.payTime || row.norm?.payTime)}</Typography.Text>
              <Typography.Text type="secondary">承诺：{formatOrderDate(isObrase ? raw.buyerEmail : raw.promiseDeliveryTime)}</Typography.Text>
            </div>

            <div style={sectionStyle}>
              <Typography.Text ellipsis>平台：{rawText(isObrase ? (raw.sourceType || row.norm?.channel) : (raw.platformType || row.norm?.channel)) || '—'}</Typography.Text>
              <Typography.Text ellipsis={{ tooltip: rawText(raw.shopName || raw.platformShopName || row.norm?.shop) || '—' }}>店铺：{rawText(raw.shopName || raw.platformShopName || row.norm?.shop) || '—'}</Typography.Text>
              <Space size={4} wrap><Tag color={statusInfo.color}>{statusInfo.label}</Tag><Tag color={pushed ? 'green' : 'default'}>{pushed ? '已推送' : '未推送'}</Tag></Space>
            </div>

            <div style={sectionStyle}>
              <Typography.Text style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45 }}>编码：{outerId || '—'}</Typography.Text>
              <Typography.Text style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45 }}>规格：{formatSpecification(specification)}</Typography.Text>
            </div>

            <div style={sectionStyle}>
              {row.source === 'obrase' && encodeField(encodeRow, 'factoryCode', '工厂')}
              {encodeField(encodeRow, 'material', '材质')}
              {encodeField(encodeRow, 'model', '机型')}
              {encodeField(encodeRow, 'color', '颜色')}
              {encodeField(encodeRow, 'imageFileName', '图片')}
              {(encodeRow.encodeMatch?.giftMatched?.sourceCode || encodeRow.encodeParts?.giftMaterial) && encodeField(encodeRow, 'giftMaterial', '赠品')}
            </div>

            <div style={sectionStyle}>
              <Typography.Text ellipsis={{ tooltip: address || '—' }}>地址：{address || '—'}</Typography.Text>
              <Typography.Text>姓名：{rawText(isObrase ? (raw.receiverName || row.norm?.buyerName) : (raw.consigneeName || row.norm?.buyerName)) || '—'}</Typography.Text>
              <Typography.Text>电话：{rawText(isObrase ? (raw.receiverMobile || row.norm?.phone) : (raw.phone || row.norm?.phone)) || '—'}</Typography.Text>
              <Typography.Text ellipsis={{ tooltip: rawText(isObrase ? (raw.buyerNick || row.norm?.buyerNick) : (raw.openBuyerNick || row.norm?.buyerNick)) || '—' }}>买家昵称：{rawText(isObrase ? (raw.buyerNick || row.norm?.buyerNick) : (raw.openBuyerNick || row.norm?.buyerNick)) || '—'}</Typography.Text>
            </div>

            <div style={sectionStyle}>
              <Input readOnly size="small" value={factory.code || factory.name ? `${factory.code || '—'} - ${factory.name || factory.siteName}` : ''} placeholder="未匹配到目标工厂" style={{ background: '#f0f7ff', borderColor: '#91caff' }} />
              {encodeField(encodeRow, 'shippingTemplate', '快递')}
              <Typography.Text type="secondary" ellipsis>收货国家：{rawText(raw.receiverCountry || row.norm?.country || raw.idCard) || '—'}</Typography.Text>
            </div>

            <div style={sectionStyle}>
              <Select
                size="small"
                value={canMoveToDesign ? undefined : currentWorkflow}
                placeholder={canMoveToDesign ? (WORKFLOW_LABELS[currentWorkflow] || currentWorkflow) : undefined}
                disabled={!canMoveToDesign}
                onChange={(to: string) => {
                  if (to !== currentWorkflow) void doTransition(row, to);
                }}
                options={canMoveToDesign
                  ? [{ value: 'pending_design', label: WORKFLOW_LABELS.pending_design }]
                  : [{ value: currentWorkflow, label: WORKFLOW_LABELS[currentWorkflow] || currentWorkflow }]}
              />
              {appliedRuleStatus(encodeRow)}
              <Space size={2} wrap>
                <Popconfirm title="将订单原始机型写入当前工厂机型的兼容机型？" okText="确认维护" cancelText="取消" onConfirm={() => learnCompatibleModelForRow(encodeRow)}>
                  <Button size="small" type="link" disabled={!encodeRow.encodeParts?.material || !encodeRow.encodeParts?.model}>维护兼容</Button>
                </Popconfirm>
                <Button size="small" type="link" onClick={() => openDetail(row)}>详情</Button>
                {cancelRuleAction(encodeRow)}
              </Space>
            </div>
          </div>
        );
      },
    }];
  }, [businessSites, load, encoding, inlineEncodeEdit, quickEncodeOptions, quickOptionsLoading]);

  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const hiddenKeys = useMemo(
    () => transferData.filter((d) => !visibleKeys.includes(d.key)),
    [transferData, visibleKeys],
  );

  const moveVisible = (from: number, to: number) => {
    if (from === to) return;
    const next = [...visibleKeys];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    saveCols(next);
  };
  const addVisible = (key: string) => saveCols([...visibleKeys, key]);
  const removeVisible = (idx: number) => {
    const next = [...visibleKeys];
    next.splice(idx, 1);
    saveCols(next);
  };

  const itemColumns: ColumnsType<any> = [
    { title: '商品ID', dataIndex: 'itemId', ellipsis: true, width: 160 },
    { title: 'SKUID', dataIndex: 'skuId', ellipsis: true, width: 160 },
    { title: '商品', dataIndex: 'title', ellipsis: true },
    { title: '规格', dataIndex: 'sku', ellipsis: true },
    { title: '编码', dataIndex: 'skuCode', ellipsis: true, width: 140 },
    { title: '数量', dataIndex: 'qty', width: 70 },
    { title: '单价', dataIndex: 'price', width: 100 },
    { title: '状态', dataIndex: 'itemStatus', width: 120, ellipsis: true },
    {
      title: '图片',
      dataIndex: 'image',
      width: 70,
      render: (v) =>
        v ? (
          <Image src={imgProxy(v)} width={48} height={48} style={{ objectFit: 'cover' }} />
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
  ];

  return (
    <div
      className="orders-page"
      style={{
        display: 'flex',
        flexDirection: 'column',
        // Header 64px + Content 上下内边距 40px，显式占满余下视口，避免百分比高度在路由容器中塌缩。
        height: 'calc(100vh - 104px)',
        minHeight: 520,
      }}
    >
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        background: '#fff',
        borderRadius: 8,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 16px',
          borderBottom: '1px solid #f0f0f0',
          flexShrink: 0,
        }}
      >
        <Space size={8}>
          <Button
            type={!workflowStatus ? 'primary' : 'default'}
            onClick={() => {
              setWorkflowStatus(undefined);
              setPage(1);
            }}
          >
            全部（{workflowTotal}）
          </Button>
          {['pending_review', 'pending_design'].map((value) => (
            <Button
              key={value}
              type={workflowStatus === value ? 'primary' : 'default'}
              onClick={() => {
                setWorkflowStatus(value);
                setPage(1);
              }}
            >
              {WORKFLOW_LABELS[value]}（{workflowCounts.get(value) || 0}）
            </Button>
          ))}
        </Space>
      </div>

      <div style={{ padding: '12px 16px 0', flexShrink: 0 }}>
      <Tabs
        size="small"
        activeKey={source || '__all_sources__'}
        onChange={(key) => {
          setSource(key === '__all_sources__' ? '' : key);
          setSite('');
          setStatus(undefined);
          setCountry(undefined);
          setPage(1);
        }}
        items={[
          { key: '__all_sources__', label: `全部采集源（${Object.values(sourceCounts).reduce((sum, count) => sum + count, 0)}）` },
          ...[...new Set([...Object.keys(SOURCE_META), ...sources])]
            .map((key) => ({ key, label: `${sourceLabel(key)}（${sourceCounts[key] || 0}）` })),
        ]}
        style={{ marginBottom: 4 }}
      />
      <Tabs
        size="small"
        activeKey={site || '__all_sites__'}
        onChange={(key) => {
          setSite(key === '__all_sites__' ? '' : key);
          setPage(1);
        }}
        items={[
          { key: '__all_sites__', label: `全部站点（${visibleBusinessSites.reduce((sum, item) => sum + (siteCounts[item.name] || 0), 0)}）` },
          ...visibleBusinessSites.map((item) => ({ key: item.name, label: `${item.name}（${siteCounts[item.name] || 0}）` })),
        ]}
        style={{ marginBottom: 12 }}
      />
      <Space wrap style={{ marginBottom: 14 }}>
        <Input.Search
          style={{ width: 260 }}
          placeholder="搜索订单号或任意字段内容"
          allowClear
          onSearch={(v) => {
            setKeyword(v);
            setPage(1);
          }}
        />
        <RangePicker
          onChange={(v) => {
            setRange(v);
            setPage(1);
          }}
          placeholder={['下单开始日期', '下单结束日期']}
        />
        <Select
          style={{ width: 200 }}
          placeholder="原始销售店铺"
          allowClear
          showSearch
          value={salesSite}
          onChange={(v) => {
            setSalesSite(v);
            setPage(1);
          }}
          options={(facets?.salesSite || []).map((s) => ({
            value: s.value,
            label: `${s.value} (${s.count})`,
          }))}
        />
        <Popconfirm
          title="批量自动匹配五段编码？"
          description={`将只处理已勾选的 ${selectedOrderIds.length} 条订单。`}
          onConfirm={batchAutoEncode}
        >
          <Button type="primary" loading={batchEncoding} disabled={!selectedOrderIds.length}>
            批量自动匹配（{selectedOrderIds.length}）
          </Button>
        </Popconfirm>
        <Popconfirm
          title="确认并记住当前编码结果？"
          description={`将为已勾选的 ${selectedOrderIds.length} 条订单下的每个子单保存商品 SKU 编码规则；后续相同商品会自动复用。`}
          okText="确认并记住"
          cancelText="取消"
          onConfirm={batchConfirmAndRememberProductRules}
        >
          <Button loading={batchRuleConfirming} disabled={!selectedOrderIds.length}>
            确认并记住（{selectedOrderIds.length}）
          </Button>
        </Popconfirm>
      </Space>
      </div>

      <div ref={tableHostRef} style={{ flex: 1, minHeight: 0, padding: '12px 16px' }}>
        <Table
          rowKey="_id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          rowSelection={{
            selectedRowKeys: selectedOrderIds,
            onChange: (keys) => setSelectedOrderIds(keys.map(String)),
            columnWidth: 52,
          }}
          scroll={{ y: Math.max(140, tableH - 96) }}
          pagination={false}
        />
      </div>

      {/* 底部同步横向滚动条：与表格横向滚动联动 */}
      <div
        ref={hScrollRef}
        className="orders-hscroll"
        style={{ display: hOverflow ? undefined : 'none' }}
        onScroll={(e) => {
          const body = getHScrollBody();
          if (body) body.scrollLeft = e.currentTarget.scrollLeft;
        }}
      >
        <div style={{ width: Math.max(hScrollWidth, 0), height: 1 }} />
      </div>

      <div
        style={{
          flexShrink: 0,
          padding: '12px 16px',
          borderTop: '1px solid #f0f0f0',
          display: 'flex',
          justifyContent: 'flex-end',
        }}
      >
        <Pagination
          current={page}
          pageSize={pageSize}
          total={total}
          showSizeChanger
          pageSizeOptions={[20, 50, 100, 200]}
          showTotal={(t) => `共 ${t} 条`}
          onChange={(p, ps) => {
            setPage(p);
            setPageSize(ps);
          }}
        />
      </div>
      </div>

      <Drawer
        title="列配置"
        width={680}
        open={configOpen}
        onClose={() => setConfigOpen(false)}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          图片固定为第一列（下方带 🔒，不可移动/移除）。「已展示」列表中<b>来源、订单号</b>等都可<b>拖拽手柄排序</b>或 × 移除；右侧「可添加」点 + 加入。列表顺序即表格从左到右顺序。
        </Typography.Paragraph>
        <Space style={{ marginBottom: 12 }}>
          <Button
            onClick={() => {
              saveCols(DEFAULT_VISIBLE);
              message.success('已恢复默认列');
            }}
          >
            恢复默认列
          </Button>
        </Space>

        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          {/* 已展示 — 可拖拽排序 */}
          <div style={{ flex: 1 }}>
            <Typography.Text strong>已展示（拖拽排序）</Typography.Text>
            <div
              style={{
                marginTop: 8,
                border: '1px solid #f0f0f0',
                borderRadius: 6,
                minHeight: 320,
                maxHeight: 460,
                overflowY: 'auto',
                background: '#fafafa',
                padding: 6,
              }}
            >
              {/* 图片锁定为第一列，不可移动/移除 */}
              <div
                key={COL_IMAGE}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 8px',
                  marginBottom: 6,
                  background: '#f0f5ff',
                  border: '1px solid #adc6ff',
                  borderRadius: 4,
                }}
              >
                <span style={{ color: '#bbb' }}>🔒</span>
                <span style={{ flex: 1, fontSize: 13, fontWeight: 500 }}>图片（固定第一列）</span>
              </div>

              {visibleKeys.map((k, idx) => {
                const meta = transferData.find((d) => d.key === k);
                if (!meta) return null;
                return (
                  <div
                    key={k}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null) moveVisible(dragIdx, idx);
                      setDragIdx(null);
                    }}
                    onDragEnd={() => setDragIdx(null)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 8px',
                      marginBottom: 6,
                      background: '#fff',
                      border: '1px solid #e8e8e8',
                      borderRadius: 4,
                      cursor: 'grab',
                      opacity: dragIdx === idx ? 0.4 : 1,
                    }}
                  >
                    <HolderOutlined style={{ color: '#bbb' }} />
                    <span style={{ flex: 1, fontSize: 13 }}>{meta.title}</span>
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<CloseOutlined />}
                      onClick={() => removeVisible(idx)}
                    />
                  </div>
                );
              })}
              {visibleKeys.length === 0 && (
                <Typography.Text type="secondary" style={{ display: 'block', padding: 12 }}>
                  暂无展示列，请从右侧添加
                </Typography.Text>
              )}
            </div>
          </div>

          {/* 可添加 */}
          <div style={{ flex: 1 }}>
            <Typography.Text strong>可添加</Typography.Text>
            <div
              style={{
                marginTop: 8,
                border: '1px solid #f0f0f0',
                borderRadius: 6,
                minHeight: 320,
                maxHeight: 460,
                overflowY: 'auto',
                background: '#fafafa',
                padding: 6,
              }}
            >
              {hiddenKeys.map((d) => (
                <div
                  key={d.key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 8px',
                    marginBottom: 6,
                    background: '#fff',
                    border: '1px solid #e8e8e8',
                    borderRadius: 4,
                  }}
                >
                  <span style={{ flex: 1, fontSize: 13 }}>{d.title}</span>
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    icon={<PlusOutlined />}
                    onClick={() => addVisible(d.key)}
                  />
                </div>
              ))}
              {hiddenKeys.length === 0 && (
                <Typography.Text type="secondary" style={{ display: 'block', padding: 12 }}>
                  已全部展示
                </Typography.Text>
              )}
            </div>
          </div>
        </div>
      </Drawer>

      <Modal
        title={quickEncodeForRule ? '修改已确认商品规则' : '编辑五段编码'}
        open={!!quickEncodeRow}
        onCancel={() => { setQuickEncodeRow(null); setQuickEncodeForRule(false); }}
        onOk={saveQuickEncode}
        confirmLoading={encoding}
        okText={quickEncodeForRule ? '保存并更新规则' : '保存'}
        width={640}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
          {quickEncodeForRule ? '保存后会覆盖该商品 SKU 的确认规则，后续相同商品将使用新的结果。' : '输入关键字即可在主数据中模糊筛选；机型与颜色范围会优先限定在该订单匹配的工厂。'}
        </Typography.Paragraph>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <label>
            <Typography.Text strong>第一段 · 材质</Typography.Text>
            <Select
              showSearch
              allowClear
              loading={quickOptionsLoading}
              placeholder="搜索材质名称或编码"
              value={quickEncodeParts.material || undefined}
              onChange={(value) => setQuickEncodeParts((parts) => ({ ...parts, material: value || '' }))}
              options={quickEncodeOptions.materials.filter((item) => item.enabled !== false).map((item) => ({ value: item.name, label: `${item.code} · ${item.name}` }))}
              filterOption={fuzzyOptionFilter}
              style={{ width: '100%', marginTop: 6 }}
            />
          </label>
          <label>
            <Typography.Text strong>第二段 · 工厂机型</Typography.Text>
            <Select
              showSearch
              allowClear
              loading={quickOptionsLoading}
              placeholder="搜索机型或兼容机型"
              value={quickEncodeParts.model || undefined}
              onChange={(value) => setQuickEncodeParts((parts) => ({ ...parts, model: value || '' }))}
              options={[...new Set(quickEncodeOptions.specs.map((item) => item.model).filter(Boolean))].map((value) => ({ value, label: value }))}
              filterOption={fuzzyOptionFilter}
              style={{ width: '100%', marginTop: 6 }}
            />
          </label>
          <label>
            <Typography.Text strong>第三段 · 颜色</Typography.Text>
            <Select
              showSearch
              allowClear
              loading={quickOptionsLoading}
              placeholder="搜索颜色"
              value={quickEncodeParts.color || undefined}
              onChange={(value) => setQuickEncodeParts((parts) => ({ ...parts, color: value || '' }))}
              options={[...new Set(quickEncodeOptions.specs.map((item) => item.color).filter(Boolean))].map((value) => ({ value, label: value }))}
              filterOption={fuzzyOptionFilter}
              style={{ width: '100%', marginTop: 6 }}
            />
          </label>
          <label>
            <Typography.Text strong>第四段 · 匹配图片文件名</Typography.Text>
            <Input
              value={quickEncodeParts.imageFileName || ''}
              onChange={(event) => setQuickEncodeParts((parts) => ({ ...parts, imageFileName: event.target.value }))}
              placeholder="可直接填写或粘贴文件名"
              style={{ marginTop: 6 }}
            />
          </label>
          {(quickEncodeRow?.encodeMatch?.giftMatched?.sourceCode || quickEncodeParts.giftMaterial) && <label>
            <Typography.Text strong>赠品材质（与图片名以 ★ 合并）</Typography.Text>
            <Select
              showSearch
              allowClear
              loading={quickOptionsLoading}
              placeholder="搜索赠品材质名称或编码"
              value={quickEncodeParts.giftMaterial || undefined}
              onChange={(value) => setQuickEncodeParts((parts) => ({ ...parts, giftMaterial: value || '' }))}
              options={quickEncodeOptions.gifts.filter((item) => item.enabled !== false).map((item) => ({ value: item.name, label: `${item.code} · ${item.name}` }))}
              filterOption={fuzzyOptionFilter}
              style={{ width: '100%', marginTop: 6 }}
            />
          </label>}
          <label>
            <Typography.Text strong>第五段 · 面单模板</Typography.Text>
            <Select
              showSearch
              allowClear
              loading={quickOptionsLoading}
              placeholder="搜索面单模板、平台或站点"
              value={quickEncodeParts.shippingTemplate || undefined}
              onChange={(value) => setQuickEncodeParts((parts) => ({ ...parts, shippingTemplate: value || '' }))}
              options={uniqueShippingTemplateOptions(quickEncodeOptions.templates)}
              filterOption={fuzzyOptionFilter}
              style={{ width: '100%', marginTop: 6 }}
            />
          </label>
        </Space>
      </Modal>

      <Modal
        title={`图片候选总览（待确认 ${batchImageReview.rows.length} 条）`}
        open={batchImageReview.open}
        width={1180}
        onCancel={() => setBatchImageReview((current) => ({ ...current, open: false }))}
        footer={<Button onClick={() => setBatchImageReview((current) => ({ ...current, open: false }))}>稍后处理</Button>}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          每一行是一件待确认商品。直接点击正确候选的“确认”即可，其他子单会继续保留在当前总览中，不需要等待逐条弹窗。
        </Typography.Paragraph>
        <div style={{ maxHeight: '68vh', overflowY: 'auto', paddingRight: 8 }}>
          {batchImageReview.rows.map((row) => {
            const candidates = row.matchCandidates || [];
            const orderNo = row.norm?.orderNo || row.orderNo || '—';
            const reviewItem = row.items?.find((item: any) => String(item?.itemId || '') === String(row.subItemId || '')) || row.items?.[0];
            const reviewKey = `${row._id}:${row.subItemId || ''}`;
            return (
              <div key={reviewKey} style={{ display: 'grid', gridTemplateColumns: '112px minmax(0, 1fr)', gap: 12, padding: '12px 0', borderBottom: '1px solid #f0f0f0' }}>
                <div>
                  <Image
                    src={reviewItem?.image ? imgProxy(reviewItem.image) : ''}
                    width={104}
                    height={104}
                    fallback=""
                    style={{ objectFit: 'contain', background: '#fafafa', border: '1px solid #f0f0f0' }}
                  />
                  <Typography.Text ellipsis={{ tooltip: reviewItem?.title || orderNo }} style={{ display: 'block', width: 104, fontSize: 12, marginTop: 4 }}>
                    {reviewItem?.title || orderNo}
                  </Typography.Text>
                </div>
                <div style={{ minWidth: 0 }}>
                  <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>选择匹配图片</Typography.Text>
                  <Space size={8} wrap>
                    {candidates.map((candidate: any, index: number) => (
                      <div key={candidate.relPath} style={{ width: 112, border: '1px solid #e8e8e8', borderRadius: 6, overflow: 'hidden', background: '#fff' }}>
                        <Image src={candidateImageUrl(candidate.relPath)} width={110} height={76} style={{ objectFit: 'contain', background: '#fafafa', display: 'block' }} />
                        <div style={{ padding: 5 }}>
                          <Typography.Text style={{ fontSize: 11, color: '#1677ff' }}>{`候选 ${index + 1} · ${(Number(candidate.score ?? candidate.similarity ?? 0) * 100).toFixed(0)}%`}</Typography.Text>
                          <Tooltip title={candidate.fileName || candidate.relPath}>
                            <Typography.Text ellipsis style={{ display: 'block', width: 100, fontSize: 11 }}>{candidate.fileName || candidate.relPath}</Typography.Text>
                          </Tooltip>
                          <Button
                            type="primary"
                            size="small"
                            block
                            loading={batchConfirmingId === reviewKey}
                            disabled={!!batchConfirmingId && batchConfirmingId !== reviewKey}
                            onClick={() => confirmBatchImageCandidate(row, candidate)}
                          >
                            确认
                          </Button>
                        </div>
                      </div>
                    ))}
                  </Space>
                </div>
              </div>
            );
          })}
        </div>
      </Modal>

      <Modal
        title="本地图片匹配"
        open={imagePicker.open}
        width={1040}
        onCancel={dismissImagePicker}
        footer={(
          <Space>
            <Popconfirm
              title="没有合适图片，转为待作图？"
              description="订单会进入待作图队列，方便后续补图处理。"
              okText="转待作图"
              cancelText="取消"
              onConfirm={moveImageOrderToPendingDesign}
            >
              <Button danger disabled={imagePicker.row?.workflowStatus === 'pending_design'}>
                {imagePicker.row?.workflowStatus === 'pending_design' ? '已是待作图' : '无匹配，转待作图'}
              </Button>
            </Popconfirm>
            <Button onClick={dismissImagePicker}>取消并关闭</Button>
          </Space>
        )}
      >
        <div style={{ paddingBottom: 16, marginBottom: 16, borderBottom: '1px solid #f0f0f0' }}>
          <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>本地图库索引</Typography.Text>
          <Space.Compact style={{ width: '100%' }}>
            <Button icon={<FolderOpenOutlined />} loading={pickingImageFolder} onClick={pickInlineImageFolder}>选择文件夹</Button>
            <Input value={imageIndexPath} onChange={(event) => setImageIndexPath(event.target.value)} placeholder="输入本地图片文件夹路径，例如 D:\\图库\\phone-case" />
            <Button loading={imageIndexing} onClick={startInlineImageIndex}>开始本地索引</Button>
            <Button type="primary" loading={imagePicker.loading} onClick={searchImageCandidates}>重新搜索候选</Button>
          </Space.Compact>
          <Space style={{ marginTop: 10 }} wrap>
            <Button icon={<UploadOutlined />} loading={imageUploading} onClick={() => imageUploadRef.current?.click()}>
              上传图片并确认
            </Button>
            {imagePicker.row?.matchConfirmed && (
              <Popconfirm
                title="撤回已确认图片？"
                description="图片段会清空，订单回到待确认状态，可重新选择候选。"
                okText="撤回确认"
                cancelText="取消"
                onConfirm={undoConfirmedImage}
              >
                <Button>撤回已确认图片</Button>
              </Popconfirm>
            )}
            <input
              ref={imageUploadRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
              style={{ display: 'none' }}
              onChange={(event) => uploadAndConfirmImage(event.target.files?.[0])}
            />
          </Space>
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>
            索引完成后，系统会基于左侧订单图检索候选；上传图片会保存到当前图库的“订单上传”目录、进入索引并立即确认给本订单。
          </Typography.Text>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '250px minmax(0, 1fr)', gap: 20, minHeight: 330 }}>
          <div style={{ borderRight: '1px solid #f0f0f0', paddingRight: 20 }}>
            <Typography.Text strong>订单图片</Typography.Text>
            <div style={{ marginTop: 10 }}>
              {imagePicker.row?.items?.[0]?.image ? (
                <Image
                  src={imgProxy(imagePicker.row.items[0].image)}
                  // 与订单列表一致：CDN 代理失败时让浏览器直接请求原图。
                  fallback={imagePicker.row.items[0].image}
                  width={220}
                  height={220}
                  style={{ objectFit: 'contain', background: '#fafafa', border: '1px solid #f0f0f0' }}
                />
              ) : <div style={{ width: 220, height: 220, display: 'grid', placeItems: 'center', background: '#fafafa', color: '#999' }}>订单无图片</div>}
            </div>
            <Typography.Text type="secondary" ellipsis={{ tooltip: imagePicker.row?.norm?.orderNo || imagePicker.row?.orderNo || '—' }} style={{ display: 'block', marginTop: 8 }}>订单号：{imagePicker.row?.norm?.orderNo || imagePicker.row?.orderNo || '—'}</Typography.Text>
          </div>

          <div style={{ minWidth: 0 }}>
            <Typography.Text strong>匹配候选（点击“确认此图”）</Typography.Text>
            {imagePicker.loading ? <div style={{ padding: 56, textAlign: 'center', color: '#888' }}>正在搜索本地图库…</div> : imagePicker.candidates.length ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(150px, 1fr))', gap: 12, marginTop: 10 }}>
                {imagePicker.candidates.map((candidate, index) => {
                  const confirmed = !!imagePicker.row?.matchConfirmed && candidate.relPath === imagePicker.row?.matchImage;
                  return (
                  <div key={candidate.relPath} style={{ border: confirmed ? '1px solid #52c41a' : '1px solid #e8e8e8', borderRadius: 6, overflow: 'hidden', background: confirmed ? '#f6ffed' : '#fff' }}>
                    <Image src={candidateImageUrl(candidate.relPath)} width="100%" height={150} style={{ objectFit: 'contain', background: '#fafafa', display: 'block' }} />
                    <div style={{ padding: 8 }}>
                      <Typography.Text strong style={{ color: '#1677ff' }}>{(Number(candidate.score ?? candidate.similarity ?? 0) * 100).toFixed(1)}%</Typography.Text>
                      <Typography.Text type="secondary" style={{ marginLeft: 4, fontSize: 12 }}>候选 #{index + 1}</Typography.Text>
                      {confirmed && <Tag color="green" style={{ margin: '0 0 0 4px' }}>已确认</Tag>}
                      <Typography.Text ellipsis={{ tooltip: candidate.relPath }} style={{ display: 'block', fontSize: 12, margin: '4px 0 8px' }}>{candidate.fileName || candidate.relPath}</Typography.Text>
                      <Button type={confirmed ? 'default' : 'primary'} size="small" block disabled={confirmed} onClick={() => confirmImageCandidate(candidate)}>{confirmed ? '已确认' : '确认此图'}</Button>
                    </div>
                  </div>
                  );
                })}
              </div>
            ) : <div style={{ padding: 56, textAlign: 'center', color: '#888' }}>暂无候选。请先输入图库路径并完成索引，再点击“重新搜索候选”。</div>}
          </div>
        </div>
      </Modal>

      <Drawer
        title={detail ? `订单详情 ${detail.norm?.orderNo || detail.orderNo || ''}` : '订单详情'}
        width={760}
        open={!!detail}
        onClose={() => setDetail(null)}
      >
        {detail && (
          <>
            <Space direction="vertical" size={4} style={{ marginBottom: 12 }}>
              <Typography.Text type="secondary">来源：{sourceLabel(detail.source)}</Typography.Text>
              <Typography.Text type="secondary">采集方式：{detail.collectMode}</Typography.Text>
              <Typography.Text type="secondary">
                首次采集：{dayjs(detail.firstSeenAt).format('YYYY-MM-DD HH:mm:ss')}
              </Typography.Text>
              <Typography.Text type="secondary">
                最近采集：{dayjs(detail.lastSeenAt).format('YYYY-MM-DD HH:mm:ss')}
              </Typography.Text>
              <Typography.Text type="secondary">
                变更次数：{detail.updateCount || 0} 次
              </Typography.Text>
            </Space>
            <div style={{ marginBottom: 16, padding: 14, background: '#f6f8fb', borderRadius: 8 }}>
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Space style={{ justifyContent: 'space-between', width: '100%' }}>
                  <Typography.Text strong>{detail.source === 'obrase' ? '五段编码' : '四段编码'}</Typography.Text>
                  <Button size="small" type="primary" loading={encoding} onClick={() => autoEncode(detail)}>自动匹配编码</Button>
                </Space>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {detail.source === 'obrase'
                    ? '多鸿依次为：工厂编码、材质、工厂机型、颜色、本地匹配图片文件名。面单模板独立维护。'
                    : '汉森依次为：材质、工厂机型、颜色、本地匹配图片文件名。面单模板独立维护。'} 自动匹配后可逐段修正。
                </Typography.Text>
                {[
                  ...(detail.source === 'obrase' ? [['factoryCode', '第一段 · 工厂编码']] : []),
                  ['material', detail.source === 'obrase' ? '第二段 · 材质' : '第一段 · 材质'],
                  ['model', detail.source === 'obrase' ? '第三段 · 工厂机型' : '第二段 · 工厂机型'],
                  ['color', detail.source === 'obrase' ? '第四段 · 颜色' : '第三段 · 颜色'],
                  ['imageFileName', detail.source === 'obrase' ? '第五段 · 匹配图片文件名' : '第四段 · 匹配图片文件名'],
                  ...((detail.encodeMatch?.giftMatched?.sourceCode || encodeParts.giftMaterial) ? [['giftMaterial', '赠品材质（与图片名以 ★ 合并）']] : []),
                  ['shippingTemplate', '面单模板（独立列）'],
                ].map(([key, label]) => (
                  <Space key={key} style={{ width: '100%' }}>
                    <Typography.Text style={{ width: 170, flexShrink: 0 }}>{label}</Typography.Text>
                    {key === 'factoryCode' || key === 'imageFileName' ? (
                      <Input
                        value={encodeParts[key] || ''}
                        onChange={(event) => setEncodeParts((parts) => ({ ...parts, [key]: event.target.value }))}
                        placeholder="未匹配，可手工填写"
                      />
                    ) : (
                      <Select
                        showSearch
                        allowClear
                        loading={quickOptionsLoading}
                        value={encodeParts[key] || undefined}
                        placeholder={`搜索${label}`}
                        options={detailEncodeOptions(key)}
                        filterOption={fuzzyOptionFilter}
                        style={{ width: '100%' }}
                        onChange={(value) => setEncodeParts((parts) => ({ ...parts, [key]: value || '' }))}
                      />
                    )}
                  </Space>
                ))}
                <Space style={{ justifyContent: 'space-between', width: '100%' }}>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>最终编码：{detail.encode || '—'}</Typography.Text>
                  <Button size="small" loading={encoding} onClick={saveEncode}>保存编码</Button>
                </Space>
              </Space>
            </div>
            <Typography.Title level={5}>标准化字段</Typography.Title>
            <Descriptions bordered size="small" column={2}>
              {Object.entries(detail.norm || {}).map(([key, value]) => (
                <Descriptions.Item key={key} label={labels[key] || key}>
                  {formatCell(value)}
                </Descriptions.Item>
              ))}
            </Descriptions>

            <Typography.Title level={5} style={{ marginTop: 16 }}>
              商品明细（{detail.items?.length || 0}）
            </Typography.Title>
            <Table
              rowKey={(r, i) => r.itemId || String(i)}
              size="small"
              pagination={false}
              columns={itemColumns}
              dataSource={detail.items || []}
            />

            <Typography.Title level={5} style={{ marginTop: 16 }}>
              原始 JSON
            </Typography.Title>
            <pre className="raw-json">{JSON.stringify(detail.raw, null, 2)}</pre>
          </>
        )}
      </Drawer>
    </div>
  );
}

function formatCell(value: any) {
  if (value === null || value === undefined || value === '') {
    return <Typography.Text type="secondary">—</Typography.Text>;
  }
  if (typeof value === 'object') return <pre style={{ margin: 0 }}>{JSON.stringify(value)}</pre>;
  return String(value);
}

function readPath(obj: any, path: string): any {
  return path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

function truncate(value: any, len = 24): string {
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length > len ? `${text.slice(0, len)}…` : text;
}
