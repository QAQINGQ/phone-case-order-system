import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Image,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  FolderOpenOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
  DeleteOutlined,
  PictureOutlined,
  CheckCircleOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { api, imgProxy, localImageUrl, type OrderRow } from '../api';

const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'];
const IDB_NAME = 'image_match_db';
const IDB_STORE = 'gallery_handles';

function matchedFileName(relPath?: string | null): string {
  if (!relPath) return '';
  return relPath.replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
}

/**
 * 兼容早期已写入的候选数据：旧记录保存的是 similarity，当前接口保存 score。
 * 统一在页面入口转换，避免旧候选被错误显示为 0.0%。
 */
function normalizeCandidate(candidate: any) {
  return {
    ...candidate,
    score: Number(candidate?.score ?? candidate?.similarity ?? 0),
  };
}

function normalizeCandidates(candidates: any[] | undefined | null) {
  return (candidates || []).map(normalizeCandidate);
}

/** 匹配状态展示 */
const MATCH_META: Record<string, { label: string; color: string }> = {
  pending: { label: '未处理', color: 'default' },
  review: { label: '待确认', color: 'gold' },
  matched: { label: '已匹配', color: 'green' },
  no_image: { label: '无图', color: 'default' },
};

/** 来源展示（与订单页保持一致） */
const SOURCE_META: Record<string, { label: string; color: string }> = {
  hosonshop: { label: '汉森', color: 'cyan' },
  obrase: { label: '多鸿', color: 'red' },
};
const sourceLabel = (s: string) => SOURCE_META[s]?.label || s;
const sourceColor = (s: string) => SOURCE_META[s]?.color || 'blue';

/* ---------------- IndexedDB：持久保存文件夹句柄（刷新页面后免重选） ---------------- */

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveGalleryHandle(id: string, handle: any): Promise<void> {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(handle, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getGalleryHandle(id: string): Promise<any | null> {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/* ---------------- 前端哈希：图片 → 8×8 灰度 ---------------- */

async function fileToGray(file: File): Promise<number[]> {
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, 8, 8);
  bmp.close();
  const { data } = ctx.getImageData(0, 0, 8, 8);
  const gray = new Array<number>(64);
  for (let i = 0; i < 64; i++) {
    // ITU-R 601 luma，与后端 sharp grayscale 一致
    gray[i] = Math.round(0.2989 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
  }
  return gray;
}

async function walkDir(dirHandle: any, prefix: string): Promise<{ file: File; relPath: string }[]> {
  const out: { file: File; relPath: string }[] = [];
  for await (const entry of (dirHandle as any).values()) {
    if (entry.kind === 'file') {
      const lower = entry.name.toLowerCase();
      if (IMAGE_EXT.some((ext) => lower.endsWith(ext))) {
        try {
          const file = await entry.getFile();
          out.push({ file, relPath: prefix ? `${prefix}/${entry.name}` : entry.name });
        } catch {
          /* 跳过无法读取的文件 */
        }
      }
    } else if (entry.kind === 'directory') {
      out.push(...(await walkDir(entry, prefix ? `${prefix}/${entry.name}` : entry.name)));
    }
  }
  return out;
}

export default function ImageMatch() {
  /* ---------- 图库配置 ---------- */
  const [config, setConfig] = useState<{
    galleryId: string;
    galleryName: string;
    rootPath?: string;
    indexMode?: string;
    maxDistance: number;
    autoThreshold?: number;
    reviewThreshold?: number;
    indexed: number;
  }>({
    galleryId: '',
    galleryName: '',
    rootPath: '',
    indexMode: 'local',
    maxDistance: 10,
    autoThreshold: 0.84,
    reviewThreshold: 0.45,
    indexed: 0,
  });
  const [localRootPath, setLocalRootPath] = useState('');
  const [indexJob, setIndexJob] = useState<any>(null);
  const [galleryHandle, setGalleryHandle] = useState<any>(null);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState({ done: 0, total: 0, phase: '', failed: 0 });

  /* ---------- 订单列表 ---------- */
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [source, setSource] = useState<string>('');
  const [sources, setSources] = useState<string[]>([]);
  const [matchFilter, setMatchFilter] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [batchScope, setBatchScope] = useState<'page' | 'all'>('page');

  /* 行/总数引用：匹配、确认后本地精准更新列表，避免整页重载导致分页跳页 */
  const rowsRef = useRef<OrderRow[]>([]);
  const totalRef = useRef(0);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  useEffect(() => {
    totalRef.current = total;
  }, [total]);

  /* ---------- 批量匹配 ---------- */
  const [matching, setMatching] = useState(false);
  const [matchProgress, setMatchProgress] = useState({ done: 0, total: 0 });
  const [candidateModal, setCandidateModal] = useState<{
    open: boolean;
    loading: boolean;
    row: OrderRow | null;
    candidates: any[];
  }>({ open: false, loading: false, row: null, candidates: [] });

  /* 本地图 objectURL 缓存：relPath -> url（句柄切换时清空） */
  const [localUrls, setLocalUrls] = useState<Record<string, string>>({});
  const urlCacheRef = useRef<Record<string, string>>({});
  useEffect(() => {
    urlCacheRef.current = {};
    setLocalUrls({});
  }, [galleryHandle]);

  /* ---------- 加载初始配置 + 恢复句柄 ---------- */
  useEffect(() => {
    api.imageMatch
      .config()
      .then(async (cfg) => {
        setConfig(cfg);
        setLocalRootPath(cfg.rootPath || '');
        if (cfg.galleryId && cfg.indexMode !== 'local') {
          const handle = await getGalleryHandle(cfg.galleryId);
          if (handle) setGalleryHandle(handle);
        }
      })
      .catch(() => void 0);
    api
      .stats()
      .then((s) => setSources((s.bySource || []).map((x: any) => x.source)))
      .catch(() => void 0);
  }, []);

  useEffect(() => {
    if (!scanning) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const job = await api.imageMatch.indexProgress();
        if (cancelled) return;
        setIndexJob(job);
        setScanProgress({
          done: job.done || 0,
          total: job.total || 0,
          phase: `${job.phase || '索引中'}${job.current ? `：${job.current.split('/').pop()}` : ''}`,
          failed: job.failed || 0,
        });
        if (!job.running) {
          setScanning(false);
          const cfg = await api.imageMatch.config();
          if (!cancelled) setConfig(cfg);
        }
      } catch {
        if (!cancelled) setScanning(false);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [scanning]);

  /* ---------- 加载订单 ---------- */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.orders({
        source: source || undefined,
        matchStatus: matchFilter || undefined,
        page,
        pageSize,
      });
      setRows(res.items);
      setTotal(res.total);
    } catch (e: any) {
      message.error(e?.response?.data?.message || '加载订单失败');
    } finally {
      setLoading(false);
    }
  }, [source, matchFilter, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  /* ---------- 本地匹配图转 objectURL ---------- */
  useEffect(() => {
    if (!galleryHandle || config.indexMode === 'local') return;
    let cancelled = false;
    (async () => {
      const map: Record<string, string> = {};
      const seen = new Set(Object.keys(urlCacheRef.current));
      for (const r of rows) {
        const rels = [r.matchImage, ...(r.matchCandidates || []).map((item: any) => item.relPath)].filter(Boolean) as string[];
        for (const rel of rels) {
          if (seen.has(rel)) continue;
          try {
            const parts = rel.split('/');
            let dir = galleryHandle;
            for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
            const fh = await dir.getFileHandle(parts[parts.length - 1]);
            const file = await fh.getFile();
            map[rel] = URL.createObjectURL(file);
            seen.add(rel);
          } catch {
            /* 文件可能已移动，忽略 */
          }
        }
      }
      if (!cancelled) {
        urlCacheRef.current = { ...urlCacheRef.current, ...map };
        setLocalUrls({ ...urlCacheRef.current });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rows, galleryHandle, config.indexMode]);

  /* ---------- 选择文件夹并扫描 ---------- */
  const startLocalIndex = async () => {
    const rootPath = localRootPath.trim();
    if (!rootPath) {
      message.warning('请先输入本机图库文件夹路径');
      return;
    }
    // 先查一下当前是否已有任务在跑，避免重复点击无反馈
    try {
      const current = await api.imageMatch.indexProgress();
      if (current?.running) {
        message.warning('已有索引任务进行中，请等待完成或先取消');
        setScanning(true); // 进入轮询观察，让进度条显示出来
        return;
      }
    } catch {
      /* 查询失败不阻塞，继续走正常流程 */
    }
    setScanning(true);
    setScanProgress({ done: 0, total: 0, phase: '正在启动本地索引…', failed: 0 });
    try {
      const cfg = await api.imageMatch.saveLocalGallery({
        rootPath,
        autoThreshold: config.autoThreshold,
        reviewThreshold: config.reviewThreshold,
      });
      setConfig(cfg);
      setGalleryHandle(null);
      const job = await api.imageMatch.startIndex();
      setIndexJob(job);
      if (job?.running) {
        message.success('本地索引已开始，正在扫描图库…');
      } else {
        // 任务瞬间结束（图库小或已全部索引过），立即复位并给出完成信息
        setScanning(false);
        const summary = `索引完成：新增 ${job?.indexed ?? 0} 张，跳过 ${job?.skipped ?? 0} 张`;
        setScanProgress({
          done: job?.total ?? 0,
          total: job?.total ?? 0,
          phase: job?.phase || '完成',
          failed: job?.failed || 0,
        });
        message.success(summary);
      }
    } catch (e: any) {
      setScanning(false);
      message.error(e?.response?.data?.message || '启动索引失败');
    }
  };

  const cancelLocalIndex = async () => {
    await api.imageMatch.cancelIndex();
    message.info('已请求取消索引');
  };

  const pickAndScan = async () => {
    const w = window as any;
    if (!w.showDirectoryPicker) {
      message.error('当前浏览器不支持「选择文件夹」，请使用 Chrome / Edge 打开本页面');
      return;
    }
    try {
      const handle = await w.showDirectoryPicker();
      const galleryId = config.galleryId || `gallery-${Date.now()}`;
      setGalleryHandle(handle);
      await saveGalleryHandle(galleryId, handle);
      await api.imageMatch.saveConfig({
        galleryId,
        galleryName: handle.name,
        rootPath: '',
        indexMode: 'browser',
        maxDistance: config.maxDistance,
      });
      setConfig((c) => ({ ...c, galleryId, galleryName: handle.name, rootPath: '', indexMode: 'browser' }));
      await runScan(handle, galleryId);
    } catch (e: any) {
      if (e?.name !== 'AbortError') message.error('选择文件夹失败：' + (e?.message || e));
    }
  };

  const runScan = async (handle: any, galleryId: string) => {
    setScanning(true);
    setScanProgress({ done: 0, total: 0, phase: '正在遍历文件夹…', failed: 0 });
    try {
      const files = await walkDir(handle, '');
      if (!files.length) {
        message.warning('该文件夹下没有找到图片文件');
        return;
      }
      setScanProgress((p) => ({ ...p, total: files.length, phase: '正在计算图片特征…' }));

      // 8 个并发计算灰度
      const results: { relPath: string; fileName: string; gray: number[]; size: number; mtimeMs: number }[] = [];
      let failed = 0;
      let idx = 0;
      const worker = async () => {
        while (idx < files.length) {
          const i = idx++;
          const f = files[i];
          try {
            const gray = await fileToGray(f.file);
            results[i] = {
              relPath: f.relPath,
              fileName: f.file.name,
              gray,
              size: f.file.size,
              mtimeMs: f.file.lastModified,
            };
          } catch {
            failed++;
          }
          setScanProgress((p) => ({ ...p, done: i + 1 }));
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));

      const valid = results.filter(Boolean);
      setScanProgress((p) => ({ ...p, phase: `正在上传索引（${valid.length} 张）…` }));
      // 分批上报
      const BATCH = 500;
      for (let i = 0; i < valid.length; i += BATCH) {
        const chunk = valid.slice(i, i + BATCH);
        await api.imageMatch.ingest(galleryId, chunk);
        setScanProgress((p) => ({ ...p, done: i + chunk.length }));
      }
      const stats = await api.imageMatch.stats();
      setConfig((c) => ({ ...c, indexed: stats.total }));
      message.success(`图库扫描完成：共 ${valid.length} 张图片${failed ? `，${failed} 张失败` : ''}`);
    } catch (e: any) {
      message.error('扫描失败：' + (e?.message || e));
    } finally {
      setScanning(false);
    }
  };

  const clearIndex = async () => {
    await api.imageMatch.clearIndex();
    setConfig((c) => ({ ...c, indexed: 0 }));
    message.success('索引已清空');
  };

  const saveThreshold = async (v: number | null) => {
    const val = Math.max(1, Math.min(64, Number(v) || 10));
    await api.imageMatch.saveConfig({ maxDistance: val });
    setConfig((c) => ({ ...c, maxDistance: val }));
  };

  const saveScoreThreshold = async (key: 'autoThreshold' | 'reviewThreshold', v: number | null) => {
    const val = Math.max(0, Math.min(1, Number(v) || (key === 'autoThreshold' ? 0.84 : 0.45)));
    await api.imageMatch.saveConfig({ [key]: val });
    setConfig((c) => ({ ...c, [key]: val }));
  };

  /* ---------- 本地更新行：匹配/确认/拒绝后精准更新当前页数据，避免整页重载导致分页跳页 ---------- */
  const patchRowLocally = useCallback(
    (orderId: string, patch: Record<string, any>) => {
      const cur = rowsRef.current;
      const idx = cur.findIndex((r) => r._id === orderId);
      if (idx === -1) return;
      const merged = { ...cur[idx], ...patch };
      // 当前有筛选且新状态不再匹配筛选条件 → 从列表移除
      const shouldRemove = !!matchFilter && merged.matchStatus !== matchFilter;
      let next: OrderRow[];
      if (shouldRemove) {
        next = cur.filter((r) => r._id !== orderId);
        totalRef.current = Math.max(0, totalRef.current - 1);
        setTotal(totalRef.current);
      } else {
        next = [...cur];
        next[idx] = merged;
      }
      rowsRef.current = next;
      setRows(next);
      // 当前页被清空时回退到最后一页（不跳回第 1 页）
      if (next.length === 0 && page > 1) {
        const lastPage = Math.max(1, Math.ceil(totalRef.current / pageSize));
        setPage(lastPage);
      }
    },
    [matchFilter, page, pageSize],
  );

  /* ---------- 单行匹配 ---------- */
  const [matchingId, setMatchingId] = useState<string | null>(null);
  const matchOne = async (row: OrderRow) => {
    if (!config.indexed) {
      message.warning('请先扫描图库');
      return;
    }
    setMatchingId(row._id);
    try {
      const res = await api.imageMatch.matchOrder(row._id);
      const encodeResult = await api.autoEncode(row._id).catch(() => null);
      if (res?.matched) {
        message.success(`自动匹配：${res.candidate?.fileName || ''}（相似度 ${((res.score ?? res.candidate?.similarity ?? 0) * 100).toFixed(1)}%）`);
      } else if (res?.review) {
        message.warning(`已找到候选，进入待确认（相似度 ${((res.score ?? 0) * 100).toFixed(1)}%）`);
      } else if (res?.candidate) {
        message.warning('已返回低置信候选，请打开候选确认');
      } else {
        message.info(res?.reason === 'no_image' ? '该订单没有商品图片' : '未找到相似图片');
      }
      // 本地更新该行，不整页重载 → 分页不跳
      if (res?.status) {
        patchRowLocally(row._id, {
          matchStatus: res.status,
          matchImage: res.matched ? res.candidate?.relPath || res.matchImage || null : null,
          matchSimilarity: res.score ?? null,
          matchCandidates: res.candidates || [],
          ...(encodeResult ? { encode: encodeResult.encode, encodeParts: encodeResult.parts, encodeStatus: encodeResult.encode ? 'encoded' : 'unencoded' } : {}),
        });
      }
    } catch (e: any) {
      message.error(e?.response?.data?.message || '匹配失败');
    } finally {
      setMatchingId(null);
    }
  };

  /* ---------- 批量匹配 ---------- */
  const matchBatch = async () => {
    if (!config.indexed) {
      message.warning('请先扫描图库');
      return;
    }
    setMatching(true);
    setMatchProgress({ done: 0, total: 0 });
    try {
      // 收集目标订单 id
      const ids: string[] = [];
      if (batchScope === 'page') {
        ids.push(...rows.filter((r) => r.items?.[0]?.image).map((r) => r._id));
      } else {
        let p = 1;
        for (;;) {
          const res = await api.orders({ source: source || undefined, matchStatus: matchFilter || undefined, page: p, pageSize: 200 });
          ids.push(...res.items.filter((r: OrderRow) => r.items?.[0]?.image).map((r: OrderRow) => r._id));
          if (!res.items.length || p * 200 >= res.total) break;
          p++;
        }
      }
      if (!ids.length) {
        message.info('没有可匹配的订单');
        return;
      }
      setMatchProgress({ done: 0, total: ids.length });
      let auto = 0;
      let review = 0;
      let pending = 0;
      for (let i = 0; i < ids.length; i++) {
        try {
          const res = await api.imageMatch.matchOrder(ids[i]);
          await api.autoEncode(ids[i]).catch(() => null);
          if (res?.matched) auto++;
          else if (res?.review) review++;
          else pending++;
        } catch {
          /* 单条失败不影响后续 */
        }
        setMatchProgress({ done: i + 1, total: ids.length });
      }
      message.success(`批量完成：自动 ${auto} 条，待确认 ${review} 条，未处理 ${pending} 条`);
      load();
    } catch (e: any) {
      message.error('批量匹配失败：' + (e?.message || e));
    } finally {
      setMatching(false);
    }
  };

  const matchImageSrc = useCallback(
    (rel?: string | null) => {
      if (!rel) return '';
      return config.indexMode === 'local' ? localImageUrl(rel) : localUrls[rel] || '';
    },
    [config.indexMode, localUrls],
  );

  const openCandidates = useCallback(async (row: OrderRow) => {
    setCandidateModal({ open: true, loading: true, row, candidates: normalizeCandidates(row.matchCandidates) });
    try {
      const res = await api.imageMatch.candidates(row._id);
      setCandidateModal({ open: true, loading: false, row, candidates: normalizeCandidates(res.candidates) });
    } catch (e: any) {
      setCandidateModal((m) => ({ ...m, loading: false }));
      message.error(e?.response?.data?.message || '加载候选失败');
    }
  }, []);

  const confirmCandidate = async (candidate: any) => {
    if (!candidateModal.row || !candidate?.relPath) return;
    const { _id } = candidateModal.row;
    await api.imageMatch.confirm(_id, candidate.relPath);
    const encodeResult = await api.autoEncode(_id).catch(() => null);
    message.success('已确认匹配');
    setCandidateModal({ open: false, loading: false, row: null, candidates: [] });
    // 本地更新：标记为已匹配；若当前筛选为「待确认/未匹配」则移出列表
    patchRowLocally(_id, {
      matchStatus: 'matched',
      matchImage: candidate.relPath,
      matchSimilarity: candidate.score ?? candidate.similarity ?? candidateModal.row.matchSimilarity ?? null,
      matchConfirmed: true,
      ...(encodeResult ? { encode: encodeResult.encode, encodeParts: encodeResult.parts, encodeStatus: encodeResult.encode ? 'encoded' : 'unencoded' } : {}),
    });
  };

  /** 撤回确认：已匹配 → 回到待确认 */
  const undoMatch = async (row: OrderRow) => {
    try {
      await api.imageMatch.undo(row._id);
      message.success('已撤回确认，回到待确认');
      // 本地更新：回到待确认，保留候选列表
      patchRowLocally(row._id, {
        matchStatus: 'review',
        matchConfirmed: false,
        matchCandidates: row.matchCandidates || [],
      });
    } catch (e: any) {
      message.error(e?.response?.data?.message || '撤回失败');
    }
  };

  /** 候选弹窗内重新匹配：重新跑一遍匹配流程并刷新候选列表 */
  const rematchCandidate = async () => {
    const row = candidateModal.row;
    if (!row) return;
    setCandidateModal((m) => ({ ...m, loading: true }));
    try {
      const res = await api.imageMatch.matchOrder(row._id);
      const encodeResult = await api.autoEncode(row._id).catch(() => null);
      const status = res?.status || 'review';
      const candidates = res?.candidates || [];
      // 更新弹窗内的候选数据
      setCandidateModal((m) => ({
        ...m,
        loading: false,
        row: m.row ? { ...m.row, ...res, matchCandidates: candidates, matchStatus: status } : m.row,
        candidates,
      }));
      // 同步更新列表行
      patchRowLocally(row._id, {
        matchStatus: status,
        matchImage: res?.matched ? res?.candidate?.relPath || null : null,
        matchSimilarity: res?.score ?? null,
        matchCandidates: candidates,
        ...(encodeResult ? { encode: encodeResult.encode, encodeParts: encodeResult.parts, encodeStatus: encodeResult.encode ? 'encoded' : 'unencoded' } : {}),
      });
      if (res?.matched) {
        message.success(`重新匹配成功：${res.candidate?.fileName || ''}（相似度 ${((res.score ?? 0) * 100).toFixed(1)}%）`);
        setCandidateModal({ open: false, loading: false, row: null, candidates: [] });
      } else if (res?.review) {
        message.info(`已刷新候选列表（相似度 ${((res.score ?? 0) * 100).toFixed(1)}%），请选择`);
      } else {
        message.info('重新匹配后仍无合适候选，可标记未匹配');
      }
    } catch (e: any) {
      setCandidateModal((m) => ({ ...m, loading: false }));
      message.error(e?.response?.data?.message || '重新匹配失败');
    }
  };

  /* ---------- 表格 ---------- */
  const columns: ColumnsType<OrderRow> = useMemo(
    () => [
      {
        title: '订单号',
        key: 'orderNo',
        width: 200,
        align: 'center',
        render: (_: any, row: OrderRow) => row.norm?.orderNo || row.orderNo || '—',
      },
      {
        title: '订单图',
        key: 'orderImg',
        width: 76,
        align: 'center',
        render: (_: any, row: OrderRow) => {
          const v = row.items?.[0]?.image;
          return v ? (
            <Image src={imgProxy(v)} width={52} height={52} style={{ objectFit: 'cover', borderRadius: 4 }} />
          ) : (
            <Typography.Text type="secondary">—</Typography.Text>
          );
        },
      },
      {
        title: 'SKU 编码',
        key: 'skuCode',
        width: 260,
        align: 'center',
        render: (_: any, row: OrderRow) => {
          const v = row.items?.[0]?.skuCode;
          return v ? (
            <Tooltip title={v}>
              <span style={{ fontSize: 12 }}>{v}</span>
            </Tooltip>
          ) : (
            <Typography.Text type="secondary">—</Typography.Text>
          );
        },
      },
      {
        title: '匹配状态',
        key: 'matchStatus',
        width: 120,
        align: 'center',
        render: (_: any, row: OrderRow) => {
          const meta = MATCH_META[row.matchStatus || 'pending'] || MATCH_META.pending;
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
      {
        title: '相似度',
        key: 'similarity',
        width: 90,
        align: 'center',
        render: (_: any, row: OrderRow) => {
          const s = row.matchSimilarity;
          if (s == null) return <Typography.Text type="secondary">—</Typography.Text>;
          const pct = s * 100;
          // 按相似度分档着色：高绿 / 中蓝 / 偏低橙 / 低红
          const color =
            pct >= 80 ? '#389e0d' : pct >= 60 ? '#1677ff' : pct >= 40 ? '#d46b08' : '#cf1322';
          return (
            <span style={{ color, fontWeight: pct >= 80 ? 700 : 500 }}>
              {pct.toFixed(1)}%
            </span>
          );
        },
      },
      {
        title: '本地匹配图',
        key: 'matchImg',
        width: 110,
        align: 'center',
        render: (_: any, row: OrderRow) => {
          const rel = row.matchImage;
          // 待确认(review)：即使有最佳候选图，也强制显示“?”占位块，点击打开候选确认
          if (row.matchStatus === 'review') {
            return (
              <Tooltip title="有候选图片待确认，点击查看">
                <div
                  onClick={() => openCandidates(row)}
                  style={{
                    width: 52,
                    height: 52,
                    margin: '0 auto',
                    borderRadius: 4,
                    background: '#fffbe6',
                    border: '1px solid #faad14',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#faad14',
                    fontSize: 22,
                    fontWeight: 600,
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  ?
                </div>
              </Tooltip>
            );
          }
          // 无匹配图：显示“?”占位块（有候选待确认时高亮为可点击）
          if (!rel) {
            const hasCandidates = !!row.matchCandidates?.length;
            return (
              <Tooltip title={hasCandidates ? '有候选图片待确认，点击查看' : '暂无匹配图片'}>
                <div
                  onClick={hasCandidates ? () => openCandidates(row) : undefined}
                  style={{
                    width: 52,
                    height: 52,
                    margin: '0 auto',
                    borderRadius: 4,
                    background: '#fafafa',
                    border: hasCandidates ? '1px solid #faad14' : '1px dashed #d9d9d9',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: hasCandidates ? '#faad14' : '#bfbfbf',
                    fontSize: 22,
                    fontWeight: 600,
                    cursor: hasCandidates ? 'pointer' : 'default',
                    userSelect: 'none',
                  }}
                >
                  ?
                </div>
              </Tooltip>
            );
          }
          const url = matchImageSrc(rel);
          if (!url) {
            return (
              <Tooltip title={galleryHandle ? '图片文件已移动、被删除或浏览器没有读取权限' : '浏览器尚未获得当前图库的读取授权，请点击“浏览器兼容扫描”重新选择同一文件夹'}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {galleryHandle ? '图片不可读取' : '待授权'}
                </Typography.Text>
              </Tooltip>
            );
          }
          return (
            <Image src={url} width={52} height={52} style={{ objectFit: 'cover', borderRadius: 4 }} />
          );
        },
      },
      {
        title: '匹配文件名',
        key: 'matchFileName',
        width: 200,
        ellipsis: true,
        render: (_: any, row: OrderRow) => {
          const fileName = matchedFileName(row.matchImage);
          return fileName ? (
            <Tooltip title={row.matchImage}>
              <Typography.Text ellipsis style={{ display: 'block' }}>{fileName}</Typography.Text>
            </Tooltip>
          ) : <Typography.Text type="secondary">—</Typography.Text>;
        },
      },
      {
        title: '操作',
        key: 'action',
        width: 120,
        align: 'center',
        fixed: 'right',
        render: (_: any, row: OrderRow) => {
          // 待确认 → 打开候选确认；未匹配/未处理 → 执行匹配；已匹配 → 不重复匹配
          if (row.matchStatus === 'review') {
            return (
              <Button size="small" icon={<CheckCircleOutlined />} onClick={() => openCandidates(row)}>
                查看候选
              </Button>
            );
          }
          if (row.matchStatus === 'matched') {
            return (
              <Popconfirm
                title="撤回确认？"
                description="订单将回到「待确认」状态，可重新选择候选"
                okText="撤回"
                cancelText="取消"
                onConfirm={() => undoMatch(row)}
              >
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<CheckCircleOutlined />}
                  disabled={matchingId === row._id}
                >
                  已确认
                </Button>
              </Popconfirm>
            );
          }
          return (
            <Tooltip title={!config.indexed ? '请先选择图库文件夹并完成扫描' : undefined}>
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                loading={matchingId === row._id}
                disabled={!config.indexed || scanning || !!matchingId}
                onClick={() => matchOne(row)}
              >
                匹配
              </Button>
            </Tooltip>
          );
        },
      },
    ],
    [matchingId, config.indexed, config.autoThreshold, scanning, matchImageSrc, openCandidates, undoMatch],
  );

  const canScan = !scanning && !matching;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, height: '100%' }}>
      {/* 图库配置区 */}
      <div style={{ background: '#fff', borderRadius: 8, padding: '16px 20px', flexShrink: 0 }}>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space.Compact style={{ width: '100%' }}>
            <Input
              value={localRootPath}
              onChange={(e) => setLocalRootPath(e.target.value)}
              placeholder="输入本机图库文件夹路径，例如 D:\图库\phone-case"
              disabled={scanning || matching}
            />
            <Button type="primary" icon={<FolderOpenOutlined />} loading={scanning} disabled={!canScan} onClick={startLocalIndex}>
              开始本地索引
            </Button>
            {scanning && config.indexMode === 'local' && (
              <Button onClick={cancelLocalIndex}>
                取消
              </Button>
            )}
          </Space.Compact>

          <Space align="center" wrap style={{ width: '100%', justifyContent: 'space-between' }}>
            <Space size="large" wrap>
              {config.galleryName && (
                <Space>
                  <PictureOutlined style={{ color: '#1677ff' }} />
                  <Typography.Text strong>{config.galleryName}</Typography.Text>
                  <Typography.Text type="secondary">已索引 {config.indexed} 张图片</Typography.Text>
                  <Tag color={config.indexMode === 'local' ? 'blue' : 'default'}>
                    {config.indexMode === 'local' ? '本地索引' : '兼容索引'}
                  </Tag>
                </Space>
              )}
              <Space size={4}>
                <Typography.Text type="secondary">自动阈值：</Typography.Text>
                <InputNumber
                  min={0}
                  max={1}
                  step={0.01}
                  size="small"
                  value={config.autoThreshold}
                  onChange={(v) => saveScoreThreshold('autoThreshold', v)}
                  style={{ width: 76 }}
                />
              </Space>
              <Space size={4}>
                <Typography.Text type="secondary">确认阈值：</Typography.Text>
                <InputNumber
                  min={0}
                  max={1}
                  step={0.01}
                  size="small"
                  value={config.reviewThreshold}
                  onChange={(v) => saveScoreThreshold('reviewThreshold', v)}
                  style={{ width: 76 }}
                />
              </Space>
              <Space size={4}>
                <Typography.Text type="secondary">旧阈值：</Typography.Text>
                <InputNumber
                  min={1}
                  max={64}
                  size="small"
                  value={config.maxDistance}
                  onChange={saveThreshold}
                  style={{ width: 70 }}
                />
              </Space>
              <Button size="small" icon={<FolderOpenOutlined />} disabled={!canScan} onClick={pickAndScan}>
                浏览器兼容扫描
              </Button>
              <Popconfirm title="确认清空当前图库索引？" onConfirm={clearIndex}>
                <Button size="small" danger icon={<DeleteOutlined />} disabled={!config.indexed || scanning}>
                  清空索引
                </Button>
              </Popconfirm>
            </Space>
          </Space>
        </Space>

        {scanning && (
          <div style={{ marginTop: 12 }}>
            <Progress
              percent={scanProgress.total ? Math.round((scanProgress.done / scanProgress.total) * 100) : 0}
              status="active"
              format={() => `${scanProgress.phase} ${scanProgress.done}/${scanProgress.total}`}
            />
          </div>
        )}
        {matching && (
          <div style={{ marginTop: 12 }}>
            <Progress
              percent={matchProgress.total ? Math.round((matchProgress.done / matchProgress.total) * 100) : 0}
              status="active"
              format={() => `正在匹配订单 ${matchProgress.done}/${matchProgress.total}`}
            />
          </div>
        )}

        {!config.indexed && !scanning && (
          <Alert
            style={{ marginTop: 12 }}
            type="info"
            showIcon
            message="第一步：输入本机图库真实路径并开始索引。本地后端只保存路径和图片特征，不保存原图；匹配后高置信自动命中，其余有候选则进入 Top5 待确认。"
          />
        )}
      </div>

      {/* 订单匹配区 */}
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
          <span style={{ fontWeight: 600, fontSize: 16 }}>订单图片匹配</span>
          <Space wrap>
            <Select
              style={{ width: 150 }}
              placeholder="全部采集源"
              allowClear
              value={source || undefined}
              onChange={(v) => {
                setSource(v || '');
                setPage(1);
              }}
              options={sources.map((s) => ({ value: s, label: sourceLabel(s) }))}
            />
            <Select
              style={{ width: 140 }}
              placeholder="匹配状态"
              allowClear
              value={matchFilter}
              onChange={(v) => {
                setMatchFilter(v);
                setPage(1);
              }}
              options={Object.entries(MATCH_META).map(([k, m]) => ({ value: k, label: m.label }))}
            />
            <Select
              style={{ width: 130 }}
              value={batchScope}
              onChange={setBatchScope}
              options={[
                { value: 'page', label: '匹配本页' },
                { value: 'all', label: '匹配全部筛选' },
              ]}
            />
            <Tooltip title={!config.indexed ? '请先选择图库文件夹并完成扫描' : undefined}>
              <Button
                type="primary"
                icon={<ThunderboltOutlined />}
                loading={matching}
                disabled={!config.indexed || scanning}
                onClick={matchBatch}
              >
                批量匹配
              </Button>
            </Tooltip>
            <Button icon={<ReloadOutlined />} onClick={load} disabled={scanning || matching} />
          </Space>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '12px 16px' }}>
          <Table
            rowKey="_id"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={rows}
            scroll={{ x: 1200 }}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100, 200],
              showTotal: (t) => `共 ${t} 条`,
              onChange: (p, ps) => {
                setPage(p);
                setPageSize(ps);
              },
            }}
          />
        </div>
      </div>

      <Modal
        open={candidateModal.open}
        width={1240}
        centered
        title="候选图片确认"
        onCancel={() => setCandidateModal({ open: false, loading: false, row: null, candidates: [] })}
        footer={[
          <Button key="rematch" icon={<ReloadOutlined />} loading={candidateModal.loading} disabled={!candidateModal.row} onClick={rematchCandidate}>
            重新匹配
          </Button>,
          <Button key="close" onClick={() => setCandidateModal({ open: false, loading: false, row: null, candidates: [] })}>
            关闭
          </Button>,
        ]}
      >
        <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 20 }}>
          {/* 左侧：订单图 + 订单号，垂直居中于弹窗高度 */}
          <div
            style={{
              borderRight: '1px solid #f0f0f0',
              paddingRight: 20,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div>
              {candidateModal.row?.items?.[0]?.image ? (
                <Image
                  src={imgProxy(candidateModal.row.items[0].image)}
                  width={200}
                  height={200}
                  style={{ objectFit: 'cover', borderRadius: 8, border: '1px solid #f0f0f0' }}
                />
              ) : (
                <div
                  style={{
                    width: 200,
                    height: 200,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: '#fafafa',
                    borderRadius: 8,
                    border: '1px dashed #d9d9d9',
                    color: '#bfbfbf',
                  }}
                >
                  无图
                </div>
              )}
            </div>
            {candidateModal.row?.norm?.orderNo && (
              <Typography.Text
                type="secondary"
                style={{ display: 'block', marginTop: 8, fontSize: 12, textAlign: 'center' }}
              >
                订单号：{candidateModal.row.norm.orderNo}
              </Typography.Text>
            )}
          </div>

          {/* 右侧：候选列表 */}
          <div style={{ minWidth: 0 }}>
            {candidateModal.loading ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: 260,
                  gap: 12,
                }}
              >
                <Spin size="large" />
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                  正在重新匹配，请稍候…
                </Typography.Text>
              </div>
            ) : candidateModal.candidates.length ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(150px, 1fr))', gap: 14 }}>
                {candidateModal.candidates.map((c, idx) => {
                  const isCurrent = c.relPath === candidateModal.row?.matchImage;
                  const score = Number(c.score ?? c.similarity ?? 0);
                  const scoreColor =
                    score >= 0.8 ? '#389e0d' : score >= 0.6 ? '#1677ff' : score >= 0.4 ? '#d46b08' : '#cf1322';
                  return (
                    <div
                      key={c.relPath}
                      style={{
                        border: isCurrent ? '2px solid #1677ff' : '1px solid #e8e8e8',
                        borderRadius: 8,
                        overflow: 'hidden',
                        background: '#fff',
                        display: 'flex',
                        flexDirection: 'column',
                        boxShadow: isCurrent ? '0 2px 8px rgba(22,119,255,0.15)' : '0 1px 3px rgba(0,0,0,0.04)',
                      }}
                    >
                      {/* 候选图 */}
                      <div style={{ position: 'relative' }}>
                        <Image
                          src={matchImageSrc(c.relPath)}
                          width="100%"
                          height={150}
                          style={{ objectFit: 'cover', display: 'block' }}
                        />
                        <span
                          style={{
                            position: 'absolute',
                            top: 6,
                            left: 6,
                            background: isCurrent ? '#1677ff' : 'rgba(0,0,0,0.55)',
                            color: '#fff',
                            borderRadius: 4,
                            padding: '1px 7px',
                            fontSize: 12,
                            fontWeight: 600,
                            lineHeight: '18px',
                          }}
                        >
                          {isCurrent ? '当前' : `#${idx + 1}`}
                        </span>
                      </div>
                      {/* 分数 */}
                      <div style={{ padding: '8px 10px 0' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                          <span style={{ fontSize: 20, fontWeight: 700, color: scoreColor }}>
                            {(score * 100).toFixed(1)}%
                          </span>
                          <span style={{ fontSize: 12, color: '#999' }}>相似度</span>
                        </div>
                      </div>
                      {/* 文件名 */}
                      <Tooltip title={c.relPath}>
                        <div
                          style={{
                            padding: '4px 10px',
                            fontSize: 12,
                            color: '#555',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {c.fileName || c.relPath}
                        </div>
                      </Tooltip>
                      {/* 确认按钮 */}
                      <div style={{ padding: '2px 10px 10px', marginTop: 'auto' }}>
                        <Button
                          type="primary"
                          size="small"
                          block
                          icon={<CheckCircleOutlined />}
                          onClick={() => confirmCandidate(c)}
                        >
                          确认此图
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ paddingTop: 20 }}>
                <Alert type="warning" showIcon message="暂无候选，请先对该订单执行匹配" />
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
