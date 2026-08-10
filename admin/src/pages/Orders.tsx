import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Image,
  Input,
  Pagination,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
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
} from '@ant-design/icons';
import dayjs from 'dayjs';
import type { ColumnsType, ColumnType } from 'antd/es/table';
import { api, imgProxy, type FieldInfo, type FacetResp, type OrderRow } from '../api';

const { RangePicker } = DatePicker;

/** 每个采集源的列选择单独记住 */
const colKey = (source: string) => `collector_cols_${source || 'all'}`;

/** 采集源展示名 + 标签颜色 */
const SOURCE_META: Record<string, { label: string; color: string }> = {
  hosonshop: { label: '汉森', color: 'cyan' },
  obrase: { label: '多鸿', color: 'red' },
};
const sourceLabel = (s: string) => SOURCE_META[s]?.label || s;
const sourceColor = (s: string) => SOURCE_META[s]?.color || 'blue';

/** 工作流状态（与后端 WORKFLOW_* 对应） */
const WORKFLOW_LABELS: Record<string, string> = {
  pending_review: '待审核',
  pending_design: '待作图',
  pending_push: '待推送',
  pushed: '已推送',
  done: '完成',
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
/** 每个状态允许流转到的下一状态（人工触发） */
const WORKFLOW_NEXT: Record<string, string[]> = {
  pending_review: ['pending_design'],
  pending_design: ['pending_push'],
  pending_push: ['pushed'],
  pushed: ['done'],
  done: [],
  exception: ['pending_review', 'pending_design', 'pending_push'],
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

export default function Orders() {
  const [sources, setSources] = useState<string[]>([]);
  const [source, setSource] = useState<string>('');
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [salesSite, setSalesSite] = useState<string | undefined>();
  const [workflowStatus, setWorkflowStatus] = useState<string | undefined>();
  const [country, setCountry] = useState<string | undefined>();
  const [range, setRange] = useState<any>(null);

  const [rows, setRows] = useState<OrderRow[]>([]);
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
  const [detail, setDetail] = useState<OrderRow | null>(null);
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
    api
      .stats()
      .then((s) => setSources((s.bySource || []).map((x: any) => x.source)))
      .catch(() => void 0);
  }, []);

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
    } catch (err: any) {
      message.error(err?.response?.data?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [source, keyword, status, salesSite, workflowStatus, country, range, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const saveCols = (keys: string[]) => {
    setVisibleKeys(keys);
    localStorage.setItem(colKey(source), JSON.stringify(keys));
  };

  const doTransition = async (row: OrderRow, to: string) => {
    try {
      await api.transition(row._id, to);
      message.success(`已流转：${WORKFLOW_LABELS[to] || to}`);
      setRows((prev) =>
        prev.map((r) =>
          r._id === row._id
            ? { ...r, workflowStatus: to, encodeStatus: to === 'pushed' ? 'pushed' : r.encodeStatus }
            : r,
        ),
      );
      setDetail((d) => (d && d._id === row._id ? { ...d, workflowStatus: to } : d));
    } catch (e: any) {
      message.error(e?.response?.data?.message || '流转失败');
    }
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
    const imageCol: ColumnType<OrderRow> = {
      title: '图片',
      key: COL_IMAGE,
      width: 64,
      fixed: 'left',
      render: (_: any, row: OrderRow) => {
        const v = row.items?.[0]?.image;
        return v ? (
          <Image src={imgProxy(v)} width={44} height={44} style={{ objectFit: 'cover' }} />
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        );
      },
    };

    const renderColumn = (meta: ColumnMeta): ColumnType<OrderRow> => {
      if (meta.key === COL_SOURCE) {
        return {
          title: '来源',
          dataIndex: 'source',
          width: 110,
          render: (v) => <Tag color={sourceColor(v)}>{sourceLabel(v)}</Tag>,
        };
      }
      if (meta.key === COL_ORDERNO) {
        return {
          title: '订单号',
          width: 180,
          render: (_: any, row: OrderRow) => {
            const v = row.norm?.orderNo || row.orderNo;
            return v || <Typography.Text type="secondary">—</Typography.Text>;
          },
        };
      }
      if (meta.kind === 'item' && meta.key === 'item.title') {
        return {
          title: meta.label,
          key: meta.key,
          width: 260,
          render: (_: any, row: OrderRow) => {
            const v = row.items?.[0]?.title;
            if (!v) return <Typography.Text type="secondary">—</Typography.Text>;
            const extra = (row.items?.length || 0) > 1 ? ` (+${row.items!.length - 1})` : '';
            return (
              <Tooltip title={v}>
                <span className="cell-ellipsis">{v}{extra}</span>
              </Tooltip>
            );
          },
        };
      }
      return {
        title: meta.label,
        key: meta.key,
        width: 140,
        render: (_: any, row: OrderRow) => {
          const value = readCell(row, meta.key);
          if (value === null || value === undefined || value === '') {
            return <Typography.Text type="secondary">—</Typography.Text>;
          }
          const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
          return (
            <Tooltip title={text.length > 30 ? text : undefined}>
              <span className="cell-ellipsis">{text}</span>
            </Tooltip>
          );
        },
      };
    };

    const dynamic: ColumnsType<OrderRow> = visibleKeys
      .map((k) => resolveMeta(k, colMetaMap, labels))
      .filter((m): m is ColumnMeta => m !== null && m.key !== COL_IMAGE)
      .map(renderColumn);

    const tail: ColumnsType<OrderRow> = [
      {
        title: '操作',
        key: 'action',
        width: 230,
        fixed: 'right',
        render: (_: any, row: OrderRow) => {
          const next = WORKFLOW_NEXT[row.workflowStatus] || [];
          return (
            <Space size={4} wrap>
              <Tag color={WORKFLOW_COLORS[row.workflowStatus] || 'default'}>
                {WORKFLOW_LABELS[row.workflowStatus] || row.workflowStatus || '待审核'}
              </Tag>
              {next.length > 0 && (
                <Select
                  size="small"
                  style={{ width: 92 }}
                  placeholder="流转"
                  value={undefined}
                  onChange={(to: string) => doTransition(row, to)}
                  options={next.map((s) => ({ value: s, label: WORKFLOW_LABELS[s] }))}
                />
              )}
              <Button size="small" type="link" onClick={() => setDetail(row)}>
                详情
              </Button>
              <Popconfirm
                title="确定删除这条记录？"
                onConfirm={async () => {
                  await api.removeOrder(row._id);
                  message.success('已删除');
                  load();
                }}
              >
                <Button size="small" type="link" danger>
                  删除
                </Button>
              </Popconfirm>
            </Space>
          );
        },
      },
    ];

    return [imageCol, ...dynamic, ...tail];
  }, [visibleKeys, colMetaMap, load]);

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
    <div className="orders-page" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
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
        <span style={{ fontWeight: 600, fontSize: 16 }}>订单数据</span>
        <Space>
          <Select
            style={{ width: 120 }}
            value={exportMode}
            onChange={setExportMode}
            options={[
              { value: 'order', label: '导出按订单' },
              { value: 'item', label: '导出按商品' },
            ]}
          />
          <Button
            icon={<DownloadOutlined />}
            onClick={() =>
              api.exportCsv({ source: source || undefined, status, country, mode: exportMode })
            }
          >
            导出 CSV
          </Button>
          <Button icon={<SettingOutlined />} onClick={() => setConfigOpen(true)}>
            列配置（{visibleKeys.length}）
          </Button>
          <Button icon={<ReloadOutlined />} onClick={load} />
          <Popconfirm
            title="用当前字段画像重算历史数据？"
            description="修正图片地址、标准化字段等，无需重新采集"
            onConfirm={async () => {
              setLoading(true);
              try {
                const res = await api.reprocess(source || undefined);
                message.success(`已重处理 ${res?.processed ?? 0} 条`);
                load();
              } catch (e: any) {
                message.error(e?.response?.data?.message || '重处理失败');
              } finally {
                setLoading(false);
              }
            }}
          >
            <Button>重处理数据</Button>
          </Popconfirm>
        </Space>
      </div>

      <div style={{ padding: '12px 16px 0', flexShrink: 0 }}>
      <Space wrap style={{ marginBottom: 14 }}>
        <Select
          style={{ width: 180 }}
          placeholder="全部采集源"
          allowClear
          value={source || undefined}
          onChange={(v) => {
            setSource(v || '');
            setStatus(undefined);
            setCountry(undefined);
            setPage(1);
          }}
          options={sources.map((s) => ({ value: s, label: sourceLabel(s) }))}
        />
        <Select
          style={{ width: 160 }}
          placeholder="订单状态"
          allowClear
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={(facets?.status || []).map((s) => ({ value: s.value, label: `${s.value} (${s.count})` }))}
        />
        <Select
          style={{ width: 160 }}
          placeholder="国家地区"
          allowClear
          showSearch
          value={country}
          onChange={(v) => {
            setCountry(v);
            setPage(1);
          }}
          options={(facets?.country || []).map((s) => ({ value: s.value, label: `${s.value} (${s.count})` }))}
        />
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
      </Space>

      <Space wrap style={{ marginBottom: 12 }}>
        <Typography.Text type="secondary">工作流：</Typography.Text>
        <Button
          size="small"
          type={!workflowStatus ? 'primary' : 'default'}
          onClick={() => {
            setWorkflowStatus(undefined);
            setPage(1);
          }}
        >
          全部
        </Button>
        {['pending_review', 'pending_design', 'pending_push'].map((s) => (
          <Button
            key={s}
            size="small"
            type={workflowStatus === s ? 'primary' : 'default'}
            onClick={() => {
              setWorkflowStatus(s);
              setPage(1);
            }}
          >
            {WORKFLOW_LABELS[s]}
          </Button>
        ))}
        <Select
          style={{ width: 200 }}
          placeholder="销售站点"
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
      </Space>
      </div>

      <div ref={tableHostRef} style={{ flex: 1, minHeight: 0, padding: '12px 16px' }}>
        <Table
          rowKey="_id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 1600, y: Math.max(140, tableH - 96) }}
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
