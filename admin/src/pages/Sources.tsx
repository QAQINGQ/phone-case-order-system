import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Space,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import dayjs from 'dayjs';
import { api } from '../api';

export default function Sources() {
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    api
      .sources()
      .then(setList)
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  if (!loading && list.length === 0) {
    return (
      <Card>
        <Empty description="还没有采集源。安装插件、打开订单页查询一次，这里就会自动出现。" />
      </Card>
    );
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {list.map((item) => (
        <SourceCard key={item.key} data={item} onSaved={load} />
      ))}
    </Space>
  );
}

function SourceCard({ data, onSaved }: { data: any; onSaved: () => void }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    form.setFieldsValue({
      name: data.name,
      enabled: data.enabled,
      pageStart: data.paging?.pageStart ?? 1,
      pageSize: data.paging?.pageSize ?? 100,
      maxPages: data.paging?.maxPages ?? 300,
    });
  }, [data]);

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      await api.saveSource(data.key, {
        name: values.name,
        enabled: values.enabled,
        paging: {
          ...(data.paging || {}),
          pageStart: values.pageStart,
          pageSize: values.pageSize,
          maxPages: values.maxPages,
        },
      });
      message.success('已保存');
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const tpl = data.requestTemplate;

  return (
    <Card
      title={
        <Space>
          <span>{data.name}</span>
          <Tag color="blue">{data.key}</Tag>
          {tpl ? <Tag color="green">请求模板已捕获</Tag> : <Tag>待捕获</Tag>}
        </Space>
      }
      extra={
        <Space>
          <Button type="primary" loading={saving} onClick={save}>
            保存
          </Button>
          <Popconfirm
            title={`确定清空 ${data.key} 的全部订单数据？`}
            onConfirm={async () => {
              const res = await api.clearSource(data.key);
              message.success(`已删除 ${res.deleted} 条`);
              onSaved();
            }}
          >
            <Button danger>清空数据</Button>
          </Popconfirm>
        </Space>
      }
    >
      <Descriptions size="small" column={2} style={{ marginBottom: 16 }}>
        <Descriptions.Item label="订单页">{data.pageUrl || '—'}</Descriptions.Item>
        <Descriptions.Item label="接口">{data.apiPattern || '—'}</Descriptions.Item>
        <Descriptions.Item label="累计采集">{data.totalCollected ?? 0}</Descriptions.Item>
        <Descriptions.Item label="最近采集">
          {data.lastCollectedAt ? dayjs(data.lastCollectedAt).format('YYYY-MM-DD HH:mm:ss') : '—'}
        </Descriptions.Item>
      </Descriptions>

      <Form form={form} layout="inline">
        <Form.Item name="name" label="显示名">
          <Input style={{ width: 160 }} />
        </Form.Item>
        <Form.Item name="enabled" label="启用" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Form.Item name="pageStart" label="首页页码">
          <InputNumber min={0} max={1} style={{ width: 80 }} />
        </Form.Item>
        <Form.Item name="pageSize" label="每页条数">
          <InputNumber min={1} max={2000} style={{ width: 100 }} />
        </Form.Item>
        <Form.Item name="maxPages" label="最大页数">
          <InputNumber min={1} max={5000} style={{ width: 100 }} />
        </Form.Item>
      </Form>

      {tpl && (
        <div style={{ marginTop: 16 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            插件捕获的真实请求（主动同步时按它翻页，捕获于{' '}
            {dayjs(tpl.capturedAt).format('YYYY-MM-DD HH:mm:ss')}）
          </Typography.Text>
          <pre className="raw-json" style={{ marginTop: 8, maxHeight: 220 }}>
            {`${tpl.method} ${tpl.url}\n\n${JSON.stringify(tpl.headers, null, 2)}${
              tpl.body ? `\n\nbody(${tpl.bodyType}): ${tpl.body}` : ''
            }`}
          </pre>
        </div>
      )}
    </Card>
  );
}
