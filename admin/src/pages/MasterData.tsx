import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { api } from '../api';

const SITE_META: Record<string, { label: string; color: string }> = {
  obrase: { label: '多鸿', color: 'red' },
  hosonshop: { label: '汉森', color: 'cyan' },
};

/* 通用 CRUD 外壳：列表 + 新增/编辑弹窗 + 删除 */
function CrudShell(props: {
  api: { list: () => Promise<any>; create: (b: any) => Promise<any>; update: (id: string, b: any) => Promise<any>; remove: (id: string) => Promise<any> };
  columns: ColumnsType<any>;
  renderForm: () => React.ReactNode;
  emptyForm: () => Record<string, any>;
}) {
  const { api: crud, columns, renderForm, emptyForm } = props;
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form] = Form.useForm();

  const load = () => {
    setLoading(true);
    crud
      .list()
      .then(setList)
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue(emptyForm());
    setOpen(true);
  };
  const openEdit = (row: any) => {
    setEditing(row);
    form.setFieldsValue(row);
    setOpen(true);
  };
  const save = async () => {
    const v = await form.validateFields();
    if (editing) await crud.update(editing._id, v);
    else await crud.create(v);
    message.success('已保存');
    setOpen(false);
    load();
  };
  const del = async (id: string) => {
    await crud.remove(id);
    message.success('已删除');
    load();
  };

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          新增
        </Button>
      </Space>
      <Table
        rowKey="_id"
        size="small"
        loading={loading}
        dataSource={list}
        columns={[
          ...columns,
          {
            title: '操作',
            key: 'op',
            width: 130,
            render: (_: any, row: any) => (
              <Space size={4}>
                <Button size="small" type="link" onClick={() => openEdit(row)}>
                  编辑
                </Button>
                <Popconfirm title="确定删除？" onConfirm={() => del(row._id)}>
                  <Button size="small" type="link" danger>
                    删除
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
        pagination={{ pageSize: 10 }}
      />
      <Modal
        title={editing ? '编辑' : '新增'}
        open={open}
        onOk={save}
        onCancel={() => setOpen(false)}
        destroyOnClose
        width={560}
      >
        <Form form={form} layout="vertical">
          {renderForm()}
        </Form>
      </Modal>
    </div>
  );
}

/* ============ 销售站点 ============ */
function SalesSiteTab() {
  const columns: ColumnsType<any> = [
    { title: '站点编码', dataIndex: 'code', width: 100 },
    { title: '站点名称', dataIndex: 'name', width: 120 },
    {
      title: '采集源',
      dataIndex: 'source',
      width: 120,
      render: (v) => <Tag color={SITE_META[v]?.color}>{SITE_META[v]?.label || v}</Tag>,
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true },
  ];
  return (
    <CrudShell
      api={api.master.salesSites}
      columns={columns}
      emptyForm={() => ({ code: '', name: '', source: 'obrase', remark: '' })}
      renderForm={() => (
        <>
          <Form.Item name="code" label="站点编码" rules={[{ required: true }]}>
            <Input placeholder="如 1=多鸿 / 2=汉森" />
          </Form.Item>
          <Form.Item name="name" label="站点名称" rules={[{ required: true }]}>
            <Input placeholder="如 多鸿 / 汉森" />
          </Form.Item>
          <Form.Item name="source" label="采集源" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'obrase', label: '多鸿' },
                { value: 'hosonshop', label: '汉森' },
              ]}
            />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </>
      )}
    />
  );
}

/* ============ 工厂 ============ */
function FactoryTab() {
  const columns: ColumnsType<any> = [
    { title: '工厂编码', dataIndex: 'code', width: 100 },
    { title: '工厂名称', dataIndex: 'name', width: 140 },
    { title: '联系方式', dataIndex: 'contact', width: 160, ellipsis: true },
    {
      title: '产品型号',
      dataIndex: 'models',
      render: (v: string[]) =>
        (v || []).map((m) => <Tag key={m}>{m}</Tag>),
    },
    {
      title: '颜色',
      dataIndex: 'colors',
      render: (v: string[]) => (v || []).map((c) => <Tag key={c} color="blue">{c}</Tag>),
    },
    {
      title: '绑定店铺数',
      dataIndex: 'shopBindings',
      width: 100,
      render: (v: any[]) => (v || []).length,
    },
  ];
  return (
    <CrudShell
      api={api.master.factories}
      columns={columns}
      emptyForm={() => ({ code: '', name: '', contact: '', models: [], colors: [], shopBindings: [], remark: '' })}
      renderForm={() => (
        <>
          <Form.Item name="code" label="工厂编码" rules={[{ required: true }]} extra="用于五段编码的工厂段值">
            <Input placeholder="如 F01" />
          </Form.Item>
          <Form.Item name="name" label="工厂名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="contact" label="联系方式">
            <Input />
          </Form.Item>
          <Form.Item name="models" label="产品型号">
            <Select mode="tags" placeholder="输入后回车添加，可多个" />
          </Form.Item>
          <Form.Item name="colors" label="颜色">
            <Select mode="tags" placeholder="输入后回车添加，可多个" />
          </Form.Item>
          <Form.Item label="店铺↔工厂绑定">
            <Form.List name="shopBindings">
              {(fields, { add, remove }) => (
                <>
                  {fields.map((f) => (
                    <Space key={f.key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                      <Form.Item {...f} name={[f.name, 'site']} style={{ marginBottom: 0 }}>
                        <Select
                          style={{ width: 120 }}
                          placeholder="站点"
                          options={[
                            { value: 'obrase', label: '多鸿' },
                            { value: 'hosonshop', label: '汉森' },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item {...f} name={[f.name, 'shop']} style={{ marginBottom: 0 }}>
                        <Input style={{ width: 220 }} placeholder="店铺名（与订单 salesSite 一致）" />
                      </Form.Item>
                      <Button danger type="link" onClick={() => remove(f.name)}>
                        移除
                      </Button>
                    </Space>
                  ))}
                  <Button type="dashed" onClick={() => add({ site: 'obrase', shop: '' })}>
                    添加绑定
                  </Button>
                </>
              )}
            </Form.List>
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </>
      )}
    />
  );
}

/* ============ 快递规则 ============ */
function CourierRuleTab() {
  const columns: ColumnsType<any> = [
    { title: '规则名', dataIndex: 'name', width: 140 },
    {
      title: '匹配字段',
      dataIndex: 'matchField',
      width: 120,
      render: (v) =>
        ({ country: '国家', province: '省', addressKeyword: '地址关键词' } as any)[v] || v,
    },
    {
      title: '算子',
      dataIndex: 'op',
      width: 90,
      render: (v) => ({ equals: '等于', contains: '包含', startsWith: '前缀' } as any)[v] || v,
    },
    { title: '匹配值', dataIndex: 'value', width: 120 },
    { title: '快递公司', dataIndex: 'courier', width: 120 },
    { title: '优先级', dataIndex: 'priority', width: 80 },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 80,
      render: (v) => <Tag color={v ? 'green' : 'default'}>{v ? '启用' : '停用'}</Tag>,
    },
  ];
  return (
    <CrudShell
      api={api.master.courierRules}
      columns={columns}
      emptyForm={() => ({ name: '', matchField: 'country', op: 'equals', value: '', courier: '', priority: 0, enabled: true })}
      renderForm={() => (
        <>
          <Form.Item name="name" label="规则名" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="matchField" label="匹配字段" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'country', label: '收货国家' },
                { value: 'province', label: '省' },
                { value: 'addressKeyword', label: '地址关键词' },
              ]}
            />
          </Form.Item>
          <Form.Item name="op" label="算子" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'equals', label: '等于' },
                { value: 'contains', label: '包含' },
                { value: 'startsWith', label: '前缀' },
              ]}
            />
          </Form.Item>
          <Form.Item name="value" label="匹配值" rules={[{ required: true }]}>
            <Input placeholder="如 US / 广东省 / PO Box" />
          </Form.Item>
          <Form.Item name="courier" label="快递公司" rules={[{ required: true }]}>
            <Input placeholder="如 燕文 / 云途 / 顺丰" />
          </Form.Item>
          <Form.Item name="priority" label="优先级（数值大优先）">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </>
      )}
    />
  );
}

/* ============ 编码规则（五段，先行建表） ============ */
function EncodeRuleTab() {
  const columns: ColumnsType<any> = [
    { title: '规则名', dataIndex: 'name', width: 160 },
    {
      title: '段数',
      dataIndex: 'segments',
      width: 80,
      render: (v: any[]) => (v || []).length,
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 80,
      render: (v) => <Tag color={v ? 'green' : 'default'}>{v ? '启用' : '停用'}</Tag>,
    },
  ];
  return (
    <CrudShell
      api={api.master.encodeRules}
      columns={columns}
      emptyForm={() => ({ name: '', segments: [{ seg: 1, label: '', type: 'const', value: '' }], enabled: true })}
      renderForm={() => (
        <>
          <Form.Item name="name" label="规则名" rules={[{ required: true }]}>
            <Input placeholder="如 默认五段编码" />
          </Form.Item>
          <Form.Item label="五段定义（段1→段5）" extra="类型：常量=固定值；字段=取订单/商品属性；序号=自增流水">
            <Form.List name="segments">
              {(fields, { add, remove }) => (
                <>
                  {fields.map((f) => (
                    <Space key={f.key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                      <Form.Item {...f} name={[f.name, 'seg']} style={{ marginBottom: 0 }}>
                        <InputNumber min={1} max={5} placeholder="段" style={{ width: 56 }} />
                      </Form.Item>
                      <Form.Item {...f} name={[f.name, 'label']} style={{ marginBottom: 0 }}>
                        <Input style={{ width: 110 }} placeholder="段名(如站点)" />
                      </Form.Item>
                      <Form.Item {...f} name={[f.name, 'type']} style={{ marginBottom: 0 }}>
                        <Select
                          style={{ width: 100 }}
                          options={[
                            { value: 'const', label: '常量' },
                            { value: 'field', label: '字段' },
                            { value: 'seq', label: '序号' },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item {...f} name={[f.name, 'value']} style={{ marginBottom: 0 }}>
                        <Input style={{ width: 160 }} placeholder="常量/字段路径" />
                      </Form.Item>
                      <Button danger type="link" onClick={() => remove(f.name)}>
                        移除
                      </Button>
                    </Space>
                  ))}
                  <Button type="dashed" onClick={() => add({ seg: fields.length + 1, label: '', type: 'const', value: '' })}>
                    添加段
                  </Button>
                </>
              )}
            </Form.List>
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </>
      )}
    />
  );
}

export default function MasterData() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Typography.Title level={4} style={{ marginTop: 0, marginBottom: 12 }}>
        主数据管理
      </Typography.Title>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <Tabs
          defaultActiveKey="salesSites"
          items={[
            { key: 'salesSites', label: '销售站点', children: <SalesSiteTab /> },
            { key: 'factories', label: '工厂 / 资料 / 绑定', children: <FactoryTab /> },
            { key: 'courierRules', label: '快递规则', children: <CourierRuleTab /> },
            { key: 'encodeRules', label: '编码规则', children: <EncodeRuleTab /> },
          ]}
        />
      </div>
    </div>
  );
}
