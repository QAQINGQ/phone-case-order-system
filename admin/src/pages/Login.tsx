import { useState } from 'react';
import { Button, Card, Form, Input, Typography, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api, getApiBase, setApiBase, setToken } from '../api';

export default function Login() {
  const nav = useNavigate();
  const [loading, setLoading] = useState(false);

  const onFinish = async (values: any) => {
    setLoading(true);
    try {
      setApiBase(values.apiBase);
      const res = await api.login(values.username, values.password);
      setToken(res.token);
      message.success('登录成功');
      nav('/dashboard');
    } catch (err: any) {
      message.error(err?.response?.data?.message || err?.message || '登录失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrap">
      <Card style={{ width: 380 }}>
        <Typography.Title level={4} style={{ marginTop: 0 }}>
          订单采集管理后台
        </Typography.Title>
        <Form
          layout="vertical"
          onFinish={onFinish}
          initialValues={{
            apiBase: getApiBase() || 'http://localhost:4000',
            username: 'admin',
          }}
        >
          <Form.Item name="apiBase" label="后端地址" rules={[{ required: true }]}>
            <Input placeholder="http://localhost:4000" />
          </Form.Item>
          <Form.Item name="username" label="账号" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true }]}>
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            登录
          </Button>
        </Form>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
          默认账号密码在 server/.env 里的 ADMIN_USER / ADMIN_PASSWORD。
        </Typography.Paragraph>
      </Card>
    </div>
  );
}
