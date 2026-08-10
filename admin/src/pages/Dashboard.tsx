import { useEffect, useState } from 'react';
import { Card, Col, Empty, Row, Statistic, Table, Tag } from 'antd';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import dayjs from 'dayjs';
import { api } from '../api';

export default function Dashboard() {
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .stats()
      .then(setStats)
      .finally(() => setLoading(false));
  }, []);

  const sources: string[] = stats?.bySource?.map((s: any) => s.source) || [];

  // 把 [{day, source, count}] 透视成 [{day, sourceA: n, sourceB: m}]
  const chartData = (() => {
    if (!stats?.byDay?.length) return [];
    const map = new Map<string, any>();
    for (const row of stats.byDay) {
      const entry = map.get(row.day) || { day: row.day };
      entry[row.source] = row.count;
      map.set(row.day, entry);
    }
    return [...map.values()].sort((a, b) => a.day.localeCompare(b.day));
  })();

  const colors = ['#2f6fed', '#f5222d', '#52c41a', '#faad14'];

  // 把 [{source, status, count}] 透视成 [{status, sourceA: n, sourceB: m}]
  const statusData = (() => {
    if (!stats?.byStatus?.length) return [];
    const map = new Map<string, any>();
    for (const row of stats.byStatus) {
      const entry = map.get(row.status) || { status: row.status };
      entry[row.source] = (entry[row.source] || 0) + row.count;
      map.set(row.status, entry);
    }
    return [...map.values()].sort(
      (a, b) => sources.reduce((s, x) => s + (b[x] || 0), 0) - sources.reduce((s, x) => s + (a[x] || 0), 0),
    );
  })();

  return (
    <div>
      <Row gutter={16}>
        <Col span={8}>
          <Card loading={loading}>
            <Statistic title="订单总数" value={stats?.total ?? 0} />
          </Card>
        </Col>
        {(stats?.bySource || []).slice(0, 2).map((s: any) => (
          <Col span={8} key={s.source}>
            <Card loading={loading}>
              <Statistic title={`${s.source} 订单数`} value={s.count} />
              <div style={{ fontSize: 12, color: '#999', marginTop: 6 }}>
                最近采集：
                {s.lastSeenAt ? dayjs(s.lastSeenAt).format('MM-DD HH:mm') : '—'}
              </div>
            </Card>
          </Col>
        ))}
      </Row>

      <Card title="近 30 天新增订单" style={{ marginTop: 16 }} loading={loading}>
        {chartData.length === 0 ? (
          <Empty description="还没有采集到数据" />
        ) : (
          <div style={{ height: 320 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                <Tooltip />
                <Legend />
                {sources.map((src, i) => (
                  <Bar key={src} dataKey={src} stackId="a" fill={colors[i % colors.length]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card title="采集源明细" style={{ marginTop: 16 }} loading={loading}>
        <Table
          rowKey="source"
          pagination={false}
          dataSource={stats?.bySource || []}
          columns={[
            { title: '采集源', dataIndex: 'source', render: (v) => <Tag color="blue">{v}</Tag> },
            { title: '订单数', dataIndex: 'count' },
            {
              title: '最近采集时间',
              dataIndex: 'lastSeenAt',
              render: (v) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm:ss') : '—'),
            },
          ]}
        />
      </Card>

      <Card title="订单状态分布" style={{ marginTop: 16 }} loading={loading}>
        {statusData.length === 0 ? (
          <Empty description="还没有采集到数据" />
        ) : (
          <div style={{ height: 320 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={statusData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="status" tick={{ fontSize: 12 }} interval={0} angle={-15} height={60} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                <Tooltip />
                <Legend />
                {sources.map((src, i) => (
                  <Bar key={src} dataKey={src} stackId="a" fill={colors[i % colors.length]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>
    </div>
  );
}
