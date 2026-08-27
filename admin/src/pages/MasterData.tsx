import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AutoComplete,
  Button,
  Card,
  Form,
  type FormInstance,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import { DownloadOutlined, FileExcelOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { api } from '../api';

type CrudApi = {
  list: () => Promise<any[]>;
  create: (body: any) => Promise<any>;
  update: (id: string, body: any) => Promise<any>;
  remove: (id: string) => Promise<any>;
};

function errorText(error: any): string {
  const value = error?.response?.data?.message;
  return Array.isArray(value) ? value.join('；') : value || error?.message || '操作失败';
}

function CrudShell(props: {
  api: CrudApi;
  columns: ColumnsType<any>;
  renderForm: (form: FormInstance) => React.ReactNode;
  emptyForm: () => Record<string, any>;
  mapEditing?: (row: any) => Record<string, any>;
  addText?: string;
  extraActions?: React.ReactNode;
  modalWidth?: number;
  onChanged?: () => void;
}) {
  const { api: crud, columns, renderForm, emptyForm, mapEditing, addText, extraActions, modalWidth, onChanged } = props;
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  // 显式管理分页，避免 pageSize 固定为 15 后下拉选择看似可点、实际又被受控值覆盖。
  const [tablePagination, setTablePagination] = useState({ current: 1, pageSize: 15 });
  const [form] = Form.useForm();

  const load = () => {
    setLoading(true);
    crud.list().then(setList).catch((e) => message.error(errorText(e))).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue(emptyForm());
    setOpen(true);
  };
  const openEdit = (row: any) => {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue(mapEditing ? mapEditing(row) : row);
    setOpen(true);
  };
  const save = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      if (editing) await crud.update(editing._id, values);
      else await crud.create(values);
      message.success('已保存');
      setOpen(false);
      load();
      onChanged?.();
    } catch (e: any) {
      if (!e?.errorFields) message.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (id: string) => {
    try {
      await crud.remove(id);
      message.success('已删除');
      load();
      onChanged?.();
    } catch (e) {
      message.error(errorText(e));
    }
  };

  return (
    <>
      <Space style={{ marginBottom: 12 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>{addText || '新增'}</Button>
        {extraActions}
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
            fixed: 'right',
            render: (_: any, row: any) => (
              <Space size={2}>
                <Button size="small" type="link" onClick={() => openEdit(row)}>编辑</Button>
                <Popconfirm title="确定删除？" onConfirm={() => remove(row._id)}>
                  <Button size="small" type="link" danger>删除</Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
        pagination={{
          current: tablePagination.current,
          pageSize: tablePagination.pageSize,
          showSizeChanger: true,
          pageSizeOptions: [15, 30, 50, 100],
          showTotal: (total) => `共 ${total} 条`,
          onChange: (current, pageSize) => setTablePagination((previous) => ({
            current: pageSize !== previous.pageSize ? 1 : current,
            pageSize,
          })),
        }}
        scroll={{ x: 'max-content' }}
      />
      <Modal
        title={editing ? '编辑' : addText || '新增'}
        open={open}
        onOk={save}
        confirmLoading={saving}
        onCancel={() => setOpen(false)}
        destroyOnClose
        width={modalWidth || 620}
      >
        <Form form={form} layout="vertical">{renderForm(form)}</Form>
      </Modal>
    </>
  );
}

function EnabledTag({ value }: { value: boolean }) {
  return <Tag color={value ? 'green' : 'default'}>{value ? '启用' : '停用'}</Tag>;
}

function SiteFactoryTab({ onImport }: { onImport: () => void }) {
  const siteColumns: ColumnsType<any> = [
    { title: '站点名称', dataIndex: 'name', width: 180 },
    {
      title: '工厂编码', dataIndex: 'factoryId', width: 140,
      render: (v: any) => v?.code || <Tag color="orange">未配置</Tag>,
    },
    {
      title: '工厂名称', dataIndex: 'factoryId', width: 220,
      render: (v: any) => v?.name || '-',
    },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (v) => <EnabledTag value={v !== false} /> },
    { title: '备注', dataIndex: 'remark', width: 240, ellipsis: true },
  ];

  return (
    <>
      <Alert type="info" showIcon style={{ marginBottom: 12 }} message="直接维护站点与工厂的对应关系；保存时系统会自动建立可供产品规格引用的工厂记录。" />
      <CrudShell
        api={api.master.salesSites}
        columns={siteColumns}
        addText="新增"
        extraActions={<Button icon={<FileExcelOutlined />} onClick={onImport}>Excel 导入</Button>}
        mapEditing={(row) => ({
          ...row,
          factoryCode: row.factoryId?.code || '',
          factoryName: row.factoryId?.name || '',
        })}
        emptyForm={() => ({ name: '', factoryCode: '', factoryName: '', enabled: true, remark: '' })}
        renderForm={() => <>
          <Form.Item name="name" label="站点名称" rules={[{ required: true }]}><Input placeholder="如 美国站点" /></Form.Item>
          <Form.Item name="factoryCode" label="工厂编码" rules={[{ required: true }]}><Input placeholder="如 G10203" /></Form.Item>
          <Form.Item name="factoryName" label="工厂名称" rules={[{ required: true }]}><Input placeholder="请输入工厂名称" /></Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </>}
      />
    </>
  );
}

function ProductSpecTab() {
  const [factories, setFactories] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [activeFactoryId, setActiveFactoryId] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [dataVersion, setDataVersion] = useState(0);
  useEffect(() => {
    Promise.all([api.master.factories.list(), api.master.materials.list()]).then(([f, m]) => {
      setFactories(f); setMaterials(m);
      setActiveFactoryId((current) => current || f[0]?._id || '');
    });
  }, []);
  const activeFactory = factories.find((factory) => factory._id === activeFactoryId);
  const scopedApi = useMemo(() => ({
    list: () => api.master.factoryProductSpecs.list(activeFactoryId),
    create: (body: any) => api.master.factoryProductSpecs.create({ ...body, factoryId: activeFactoryId }),
    update: (id: string, body: any) => api.master.factoryProductSpecs.update(id, { ...body, factoryId: activeFactoryId }),
    remove: (id: string) => api.master.factoryProductSpecs.remove(id),
  }), [activeFactoryId]);
  const columns: ColumnsType<any> = [
    { title: '材质编码', dataIndex: 'materialId', width: 130, render: (v) => v?.code || '-' },
    { title: '材质名称', dataIndex: 'materialId', width: 200, render: (v) => v?.name || '-' },
    { title: '机型', dataIndex: 'model', width: 180 },
    {
      title: '兼容机型', dataIndex: 'compatibleModels', width: 240,
      render: (values, row) => values?.length
        ? <Space size={[0, 4]} wrap>{values.map((value: string) => <Tag key={value} color="purple">{value}</Tag>)}</Space>
        : <Typography.Text type="secondary">同 {row.model}</Typography.Text>,
    },
    { title: '颜色', dataIndex: 'color', width: 130, render: (v) => <Tag color="blue">{v}</Tag> },
    { title: '是否在售', dataIndex: 'enabled', width: 100, render: (v) => <Tag color={v !== false ? 'green' : 'default'}>{v !== false ? '在售' : '停售'}</Tag> },
    { title: '备注', dataIndex: 'remark', width: 220, ellipsis: true },
  ];

  const importExcel = async (file: File) => {
    if (file.size > 30 * 1024 * 1024) {
      message.error('导入文件不能超过 30MB');
      return;
    }
    try {
      setImporting(true);
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const result = await api.master.importFactoryProductSpecs(activeFactoryId, file.name, base64);
      setImportOpen(false);
      setImportResult(result);
      setDataVersion((value) => value + 1);
      message.success('工厂产品规格导入完成');
    } catch (error) {
      message.error(errorText(error));
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      await api.master.downloadFactoryProductSpecTemplate();
      message.success('模板已下载');
    } catch (error) {
      message.error(errorText(error));
    }
  };

  return <>
    <Alert type="info" showIcon style={{ marginBottom: 12 }} message="机型是工厂实际接收的型号；兼容机型可以填写多个电商平台链接及订单型号。例如机型 IP7，兼容机型填写 IP8、IP8G，这两个平台型号的订单最终都按 IP7 推送给工厂。" />
    <Tabs
      size="small"
      activeKey={activeFactoryId}
      onChange={setActiveFactoryId}
      items={factories.map((factory) => ({ key: factory._id, label: `${factory.code} · ${factory.name}` }))}
      style={{ marginBottom: 8 }}
    />
    {activeFactoryId && <CrudShell
      key={`${activeFactoryId}-${dataVersion}`}
      api={scopedApi}
      columns={columns}
      addText="新增产品规格"
      extraActions={<Button icon={<FileExcelOutlined />} onClick={() => setImportOpen(true)}>Excel 导入</Button>}
      mapEditing={(r) => ({ ...r, factoryId: activeFactoryId, materialId: r.materialId?._id, compatibleModels: r.compatibleModels || [] })}
      emptyForm={() => ({ factoryId: activeFactoryId, materialId: null, model: '', compatibleModels: [], color: '', enabled: true, remark: '' })}
      renderForm={() => <>
        <Alert type="info" showIcon style={{ marginBottom: 16 }} message={`当前工厂：${activeFactory?.code || ''} · ${activeFactory?.name || ''}`} />
        <Form.Item name="materialId" label="材质" rules={[{ required: true }]}>
          <Select showSearch optionFilterProp="label" options={materials.filter((m) => m.enabled !== false).map((m) => ({ value: m._id, label: `${m.code} · ${m.name}` }))} />
        </Form.Item>
        <Form.Item name="model" label="机型" rules={[{ required: true }]}><Input placeholder="如 苹果13PROMAX" /></Form.Item>
        <Form.Item
          name="compatibleModels"
          label="兼容机型"
          extra="可填写多个电商平台上架及订单机型；订单匹配其中任意一个后，推送给工厂时使用上方的“机型”"
        >
          <Select mode="tags" tokenSeparators={[',', '，', '、', ';', '；', '/', '\n']} placeholder="输入后按回车，如 IP8、IP8G" open={false} />
        </Form.Item>
        <Form.Item name="color" label="颜色" rules={[{ required: true }]}><Input placeholder="如 黑色" /></Form.Item>
        <Form.Item name="enabled" label="是否在售" valuePropName="checked"><Switch checkedChildren="在售" unCheckedChildren="停售" /></Form.Item>
        <Form.Item name="remark" label="生产备注"><Input.TextArea rows={2} /></Form.Item>
      </>}
    />}
    <Modal
      title={`导入工厂产品规格${activeFactory ? ` · ${activeFactory.name}` : ''}`}
      open={importOpen}
      onCancel={() => !importing && setImportOpen(false)}
      footer={null}
      width={700}
      maskClosable={!importing}
      closable={!importing}
    >
      <Typography.Title level={5}>导入注意事项</Typography.Title>
      <ul style={{ paddingLeft: 22, lineHeight: 1.9, color: 'rgba(0,0,0,0.65)' }}>
        <li>支持 .xlsx 和 .xls，文件大小不能超过 30MB。</li>
        <li>宽表字段为“站点、工厂ID、材质、型号、兼容机型、颜色1…颜色N”，每个非空颜色会展开成一条产品规格。</li>
        <li>本次只导入当前工厂 Tab 的数据，表中的工厂ID必须为“{activeFactory?.code || '-'}”；站点仅作业务信息展示，不参与产品规格匹配。</li>
        <li>材质名称必须已在“材质编码”Tab 中存在；颜色后的“[0]”会自动移除。</li>
        <li>兼容机型支持填写多个，请使用逗号、顿号、斜杠、分号或换行分隔；是否在售默认“在售”。</li>
        <li>相同“工厂 + 材质 + 机型 + 颜色”的已有数据会更新，不会重复新增。</li>
      </ul>
      <div style={{ background: '#f5f7fa', borderRadius: 8, padding: 16, marginTop: 16 }}>
        <Typography.Text strong>第一次导入？</Typography.Text>
        <Typography.Paragraph type="secondary" style={{ margin: '6px 0 12px' }}>
          请先下载工厂产品规格导入模板，按照示例填写后再选择文件。
        </Typography.Paragraph>
        <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>下载导入模板</Button>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
        <Button disabled={importing} onClick={() => setImportOpen(false)}>取消</Button>
        <Upload
          accept=".xlsx,.xls"
          showUploadList={false}
          disabled={importing}
          beforeUpload={(file) => {
            void importExcel(file as File);
            return Upload.LIST_IGNORE;
          }}
        >
          <Button type="primary" icon={<UploadOutlined />} loading={importing}>选择文件并导入</Button>
        </Upload>
      </div>
    </Modal>
    <Modal
      title="工厂产品规格导入结果"
      open={!!importResult}
      onCancel={() => setImportResult(null)}
      footer={<Button type="primary" onClick={() => setImportResult(null)}>知道了</Button>}
    >
      {importResult && <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Typography.Text>文件：{importResult.fileName}</Typography.Text>
        <Typography.Text>新增：{importResult.created} 条</Typography.Text>
        <Typography.Text>更新：{importResult.updated} 条</Typography.Text>
        <Typography.Text>跳过：{importResult.skipped} 条</Typography.Text>
        {!!importResult.conflicts?.length && <Alert
          type="warning"
          showIcon
          message={`发现 ${importResult.conflicts.length} 项冲突或提示`}
          description={<div style={{ maxHeight: 220, overflow: 'auto' }}>{importResult.conflicts.map((item: string, index: number) => <div key={index}>• {item}</div>)}</div>}
        />}
      </Space>}
    </Modal>
  </>;
}

function MaterialTab() {
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const columns: ColumnsType<any> = [
    { title: '材质名称', dataIndex: 'name', width: 240 },
    { title: '材质编码', dataIndex: 'code', width: 170, render: (v) => <Typography.Text code>{v}</Typography.Text> },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (v) => <EnabledTag value={v !== false} /> },
    { title: '备注', dataIndex: 'remark', width: 300, ellipsis: true },
  ];

  const importExcel = async (file: File) => {
    if (file.size > 30 * 1024 * 1024) {
      message.error('导入文件不能超过 30MB');
      return;
    }
    try {
      setImporting(true);
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const result = await api.master.importMaterials(file.name, base64);
      setImportOpen(false);
      setImportResult(result);
      setDataVersion((value) => value + 1);
      message.success('材质编码导入完成');
    } catch (error) {
      message.error(errorText(error));
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      await api.master.downloadMaterialImportTemplate();
      message.success('模板已下载');
    } catch (error) {
      message.error(errorText(error));
    }
  };

  return <>
    <Alert type="info" showIcon style={{ marginBottom: 12 }} message="材质编码默认按中文名称拼音首字母大写生成，也可以手工调整；已被产品规格引用的材质不能删除，可以改为停用。" />
    <CrudShell
      key={dataVersion}
      api={api.master.materials}
      columns={columns}
      addText="新增"
      extraActions={<Button icon={<FileExcelOutlined />} onClick={() => setImportOpen(true)}>Excel 导入</Button>}
      emptyForm={() => ({ code: '', name: '', enabled: true, remark: '' })}
      renderForm={(form) => <>
        <Form.Item name="name" label="材质名称" rules={[{ required: true, message: '请输入材质名称' }]}>
          <Input
            placeholder="如 精孔肤感磁吸壳"
            onBlur={async (e) => {
              if (form.getFieldValue('code') || !e.target.value.trim()) return;
              try {
                const { code } = await api.master.materialCodePreview(e.target.value.trim());
                form.setFieldValue('code', code);
              } catch (err) { message.error(errorText(err)); }
            }}
          />
        </Form.Item>
        <Form.Item name="code" label="材质编码" extra="名称输入完成后自动生成；如有重码可手工修改。支持字母、数字和小数点" rules={[{ pattern: /^(?:[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*)?$/, message: '仅支持字母、数字和小数点；小数点不能连续或置于首尾' }]}>
          <Input placeholder="留空自动生成" style={{ textTransform: 'uppercase' }} />
        </Form.Item>
        <Form.Item name="enabled" label="启用" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
      </>}
    />
    <Modal
      title="导入材质编码"
      open={importOpen}
      onCancel={() => !importing && setImportOpen(false)}
      footer={null}
      width={680}
      maskClosable={!importing}
      closable={!importing}
    >
      <Typography.Title level={5}>导入注意事项</Typography.Title>
      <ul style={{ paddingLeft: 22, lineHeight: 1.9, color: 'rgba(0,0,0,0.65)' }}>
        <li>支持 .xlsx 和 .xls，文件大小不能超过 30MB。</li>
        <li>不要修改“材质编码”工作表名称和第一行字段名称。</li>
        <li>材质名称不能为空；材质编码留空时，系统会按名称自动生成拼音首字母大写编码。</li>
        <li>同名或同编码的材质会更新；名称与编码分别命中不同数据时会跳过并提示冲突。</li>
        <li>导入完成后请检查结果弹窗中的“跳过”和“冲突”明细。</li>
      </ul>
      <div style={{ background: '#f5f7fa', borderRadius: 8, padding: 16, marginTop: 16 }}>
        <Typography.Text strong>第一次导入？</Typography.Text>
        <Typography.Paragraph type="secondary" style={{ margin: '6px 0 12px' }}>
          请先下载材质编码导入模板，按照示例填写后再选择文件。
        </Typography.Paragraph>
        <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>下载导入模板</Button>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
        <Button disabled={importing} onClick={() => setImportOpen(false)}>取消</Button>
        <Upload
          accept=".xlsx,.xls"
          showUploadList={false}
          disabled={importing}
          beforeUpload={(file) => {
            void importExcel(file as File);
            return Upload.LIST_IGNORE;
          }}
        >
          <Button type="primary" icon={<UploadOutlined />} loading={importing}>选择文件并导入</Button>
        </Upload>
      </div>
    </Modal>
    <Modal
      title="材质编码导入结果"
      open={!!importResult}
      onCancel={() => setImportResult(null)}
      footer={<Button type="primary" onClick={() => setImportResult(null)}>知道了</Button>}
    >
      {importResult && <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Typography.Text>文件：{importResult.fileName}</Typography.Text>
        <Typography.Text>新增：{importResult.created} 条</Typography.Text>
        <Typography.Text>更新：{importResult.updated} 条</Typography.Text>
        <Typography.Text>跳过：{importResult.skipped} 条</Typography.Text>
        {!!importResult.conflicts?.length && <Alert
          type="warning"
          showIcon
          message={`发现 ${importResult.conflicts.length} 项冲突或提示`}
          description={<div style={{ maxHeight: 220, overflow: 'auto' }}>{importResult.conflicts.map((item: string, index: number) => <div key={index}>• {item}</div>)}</div>}
        />}
      </Space>}
    </Modal>
  </>;
}

function ShippingRuleForm({ form, sites, platforms, warehouses, materials, templateNames }: { form: FormInstance; sites: any[]; platforms: any[]; warehouses: string[]; materials: any[]; templateNames: string[] }) {
  const [similarNames, setSimilarNames] = useState<string[]>([]);
  return <>
    <Form.Item name="_id" hidden><Input /></Form.Item>
    <Form.Item name="site" label="站点" rules={[{ required: true, message: '请选择站点' }]}>
      <Select showSearch optionFilterProp="label" placeholder="请选择站点" options={sites.map((item) => ({ value: item.name, label: item.name }))} />
    </Form.Item>
    <Form.Item name="platform" label="平台" rules={[{ required: true, message: '请选择平台' }]}>
      <AutoComplete
        placeholder="搜索并选择平台，或输入平台名称"
        options={platforms.flatMap((item) => [
          { value: item.key, label: item.name ? `${item.name}（${item.key}）` : item.key },
          ...(item.name && item.name !== item.key ? [{ value: item.name, label: item.name }] : []),
        ])}
        filterOption={(input, option) => String(option?.label || option?.value || '').toLowerCase().includes(input.toLowerCase())}
      />
    </Form.Item>
    <Form.Item name="warehouse" label="仓库" extra="可选；仅用于记录或推单时传递仓库信息">
      <AutoComplete options={warehouses.map((value) => ({ value }))} placeholder="如 德国仓、法国仓；无仓库可留空" />
    </Form.Item>
    <Form.Item name="countryName" label="到货国家" extra="可选；留空时作为该平台 + 站点的兜底规则">
      <Input placeholder="如 法国、德国；不区分国家可留空" />
    </Form.Item>
    <Form.Item
      name="applicableMaterials"
      label="适用材质"
      extra="留空表示该国家的默认规则；只有某些材质需要切换仓库时才选择材质"
    >
      <Select
        mode="multiple"
        showSearch
        optionFilterProp="label"
        placeholder="默认规则请留空；例外规则请选择材质"
        options={materials.filter((item) => item.enabled !== false).map((item) => ({ value: item.name, label: `${item.name}（${item.code}）` }))}
      />
    </Form.Item>
    <Form.Item name="templateName" label="面单模板" rules={[{ required: true, message: '请选择或输入面单模板' }]}>
      <AutoComplete
        options={templateNames.map((name) => ({ value: name }))}
        placeholder="搜索并选择已有模板，或输入新名称"
        filterOption={(input, option) => String(option?.value || '').toLowerCase().includes(input.toLowerCase())}
        onChange={() => setSimilarNames([])}
        onBlur={async () => {
          const name = String(form.getFieldValue('templateName') || '').trim();
          if (!name) return;
          try {
            const result = await api.master.shippingTemplateNameSimilarity(name, form.getFieldValue('_id'));
            setSimilarNames((result.matches || []).map((item: any) => item.templateName));
          } catch (error) {
            message.error(errorText(error));
          }
        }}
      />
    </Form.Item>
    {!!similarNames.length && <Alert
      type="warning"
      showIcon
      style={{ marginBottom: 16 }}
      message="发现相似的面单名称"
      description={`已有：${similarNames.join('、')}。请确认是否应直接使用已有名称，避免重复维护。`}
    />}
    <Form.Item name="enabled" label="启用" valuePropName="checked"><Switch /></Form.Item>
    <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
  </>;
}

function ShippingTemplateTab() {
  const [sites, setSites] = useState<any[]>([]);
  const [platforms, setPlatforms] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<string[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [templateNames, setTemplateNames] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [dataVersion, setDataVersion] = useState(0);
  useEffect(() => {
    Promise.all([api.master.salesSites.list(), api.sources(), api.master.shippingTemplateRules.list(), api.master.materials.list()])
      .then(([siteRows, platformRows, ruleRows, materialRows]) => {
        setSites(siteRows);
        setPlatforms(platformRows);
        setWarehouses([...new Set(ruleRows.map((item: any) => item.warehouse).filter(Boolean))] as string[]);
        setMaterials(materialRows);
        setTemplateNames([...new Set(ruleRows.map((item: any) => item.templateName).filter(Boolean))] as string[]);
      })
      .catch((error) => message.error(errorText(error)));
  }, []);
  const importExcel = async (file: File) => {
    if (file.size > 30 * 1024 * 1024) {
      message.error('导入文件不能超过 30MB');
      return;
    }
    try {
      setImporting(true);
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const result = await api.master.importShippingTemplateRules(file.name, base64);
      setImportOpen(false);
      setImportResult(result);
      setDataVersion((value) => value + 1);
      message.success('国家面单模板导入完成');
    } catch (error) {
      message.error(errorText(error));
    } finally {
      setImporting(false);
    }
  };
  const downloadTemplate = async () => {
    try {
      await api.master.downloadShippingTemplateImportTemplate();
      message.success('模板已下载');
    } catch (error) {
      message.error(errorText(error));
    }
  };
  const columns: ColumnsType<any> = [
    { title: '站点', dataIndex: 'site', width: 220 },
    { title: '平台', dataIndex: 'platform', width: 200 },
    { title: '仓库', dataIndex: 'warehouse', width: 150 },
    { title: '到货国家', dataIndex: 'countryName', width: 160 },
    {
      title: '适用材质', dataIndex: 'applicableMaterials', width: 260,
      render: (value: string[]) => value?.length ? value.map((item) => <Tag color="orange" key={item}>{item}</Tag>) : <Tag color="blue">国家默认</Tag>,
    },
    { title: '面单模板', dataIndex: 'templateName', width: 260 },
    { title: '状态', dataIndex: 'enabled', width: 90, render: (v) => <EnabledTag value={v !== false} /> },
    { title: '备注', dataIndex: 'remark', width: 220, ellipsis: true },
  ];
  return <>
    <Alert
      type="info"
      showIcon
      style={{ marginBottom: 12 }}
      message="正常情况下每个国家维护一条默认面单规则；欧洲跨仓只需增加材质例外规则，材质例外优先于国家默认规则。"
    />
    <CrudShell
      key={dataVersion}
      api={api.master.shippingTemplateRules}
      columns={columns}
      addText="新增"
      extraActions={<Button icon={<FileExcelOutlined />} onClick={() => setImportOpen(true)}>Excel 导入</Button>}
      emptyForm={() => ({ matchType: 'sitePlatform', site: '', platform: '', warehouse: '', countryName: '', applicableMaterials: [], templateName: '', enabled: true, remark: '' })}
      mapEditing={(row) => ({ ...row, applicableMaterials: row.applicableMaterials || [] })}
      renderForm={(form) => <ShippingRuleForm form={form} sites={sites} platforms={platforms} warehouses={warehouses} materials={materials} templateNames={templateNames} />}
    />
    <Modal
      title="导入国家面单模板"
      open={importOpen}
      onCancel={() => !importing && setImportOpen(false)}
      footer={null}
      width={700}
      maskClosable={!importing}
      closable={!importing}
    >
      <Typography.Title level={5}>导入注意事项</Typography.Title>
      <ul style={{ paddingLeft: 22, lineHeight: 1.9, color: 'rgba(0,0,0,0.65)' }}>
        <li>支持 .xlsx 和 .xls，文件大小不能超过 30MB。</li>
        <li>字段列顺序必须为：平台、站点、仓库、到货国家、推单快递模板。</li>
        <li>支持平台、站点、仓库的纵向合并单元格；系统会自动将合并区域的值补齐到每条国家规则。</li>
        <li>平台、站点、推单快递模板必填；仓库和到货国家可留空。仅当五项信息完全相同时，才会视为重复并跳过。</li>
        <li>已有完全相同的五项规则会更新；同一国家使用不同模板的记录会分别保留。</li>
      </ul>
      <div style={{ background: '#f5f7fa', borderRadius: 8, padding: 16, marginTop: 16 }}>
        <Typography.Text strong>第一次导入？</Typography.Text>
        <Typography.Paragraph type="secondary" style={{ margin: '6px 0 12px' }}>
          请下载模板，并按“平台、站点、仓库、到货国家、推单快递模板”的顺序填写。
        </Typography.Paragraph>
        <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>下载导入模板</Button>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
        <Button disabled={importing} onClick={() => setImportOpen(false)}>取消</Button>
        <Upload accept=".xlsx,.xls" showUploadList={false} disabled={importing} beforeUpload={(file) => {
          void importExcel(file as File);
          return Upload.LIST_IGNORE;
        }}>
          <Button type="primary" icon={<UploadOutlined />} loading={importing}>选择文件并导入</Button>
        </Upload>
      </div>
    </Modal>
    <Modal
      title="国家面单模板导入结果"
      open={!!importResult}
      onCancel={() => setImportResult(null)}
      footer={<Button type="primary" onClick={() => setImportResult(null)}>知道了</Button>}
    >
      {importResult && <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Typography.Text>文件：{importResult.fileName}</Typography.Text>
        <Typography.Text>新增：{importResult.created} 条</Typography.Text>
        <Typography.Text>更新：{importResult.updated} 条</Typography.Text>
        <Typography.Text>跳过：{importResult.skipped} 条</Typography.Text>
        {!!importResult.conflicts?.length && <Alert
          type="warning"
          showIcon
          message={`发现 ${importResult.conflicts.length} 项冲突或提示`}
          description={<div style={{ maxHeight: 220, overflow: 'auto' }}>{importResult.conflicts.map((item: string, index: number) => <div key={index}>• {item}</div>)}</div>}
        />}
      </Space>}
    </Modal>
  </>;
}

export default function MasterData() {
  const [importing, setImporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const importExcel = async (file: File) => {
    try {
      setImporting(true);
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const result = await api.master.importExcel(file.name, base64);
      setImportOpen(false);
      setImportResult(result);
      setDataVersion((x) => x + 1);
      message.success('Excel 初始化导入完成');
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      await api.master.downloadImportTemplate();
      message.success('模板已下载');
    } catch (e) {
      message.error(errorText(e));
    }
  };

  const items = useMemo(() => [
    { key: 'siteFactory', label: '站点工厂', children: <SiteFactoryTab onImport={() => setImportOpen(true)} /> },
    { key: 'productSpecs', label: '工厂产品规格', children: <ProductSpecTab /> },
    { key: 'materials', label: '材质编码', children: <MaterialTab /> },
    { key: 'shipping', label: '国家面单模板', children: <ShippingTemplateTab /> },
  ], [dataVersion]);

  return (
    <div className="master-data-page">
      <Typography.Title level={4} style={{ marginTop: 0, marginBottom: 4 }}>维表管理</Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        维护订单匹配所需的站点、工厂、生产规格、材质编码和快递面单模板。
      </Typography.Paragraph>
      <Card key={dataVersion} styles={{ body: { paddingTop: 8 } }}>
        <Tabs defaultActiveKey="siteFactory" items={items} destroyInactiveTabPane={false} />
      </Card>
      <Modal
        title="导入站点工厂关系"
        open={importOpen}
        onCancel={() => !importing && setImportOpen(false)}
        footer={null}
        width={680}
        maskClosable={!importing}
        closable={!importing}
      >
        <Typography.Title level={5}>导入注意事项</Typography.Title>
        <ul style={{ paddingLeft: 22, lineHeight: 1.9, color: 'rgba(0,0,0,0.65)' }}>
          <li>支持 .xlsx 和 .xls，文件大小不能超过 30MB。</li>
          <li>不要修改“站点工厂”工作表名称和第一行字段名称。</li>
          <li>每一行维护一个站点及其对应工厂，站点名称和工厂编码不能为空。</li>
          <li>重复导入不会清空已有数据；同名站点会更新为本次文件中的工厂。</li>
          <li>导入完成后请检查结果弹窗中的“跳过”和“冲突”明细。</li>
        </ul>
        <div style={{ background: '#f5f7fa', borderRadius: 8, padding: 16, marginTop: 16 }}>
          <Typography.Text strong>第一次导入？</Typography.Text>
          <Typography.Paragraph type="secondary" style={{ margin: '6px 0 12px' }}>
            请先下载站点工厂导入模板，按照示例填写后再选择文件。
          </Typography.Paragraph>
          <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>下载导入模板</Button>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
          <Button disabled={importing} onClick={() => setImportOpen(false)}>取消</Button>
          <Upload
            accept=".xlsx,.xls"
            showUploadList={false}
            disabled={importing}
            beforeUpload={(file) => {
              void importExcel(file as File);
              return Upload.LIST_IGNORE;
            }}
          >
            <Button type="primary" icon={<UploadOutlined />} loading={importing}>选择文件并导入</Button>
          </Upload>
        </div>
      </Modal>
      <Modal title="站点工厂导入结果" open={!!importResult} onCancel={() => setImportResult(null)} footer={<Button type="primary" onClick={() => setImportResult(null)}>知道了</Button>}>
        {importResult && <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Typography.Text>文件：{importResult.fileName}</Typography.Text>
          <Typography.Text>站点关系：{importResult.sites} 条</Typography.Text>
          <Typography.Text>工厂：{importResult.factories} 条</Typography.Text>
          <Typography.Text>跳过：{importResult.skipped} 条</Typography.Text>
          {!!importResult.conflicts?.length && <Alert
            type="warning"
            showIcon
            message={`发现 ${importResult.conflicts.length} 项冲突或提示`}
            description={<div style={{ maxHeight: 220, overflow: 'auto' }}>{importResult.conflicts.map((x: string, i: number) => <div key={i}>• {x}</div>)}</div>}
          />}
        </Space>}
      </Modal>
    </div>
  );
}
