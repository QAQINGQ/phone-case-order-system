import { useState } from 'react';
import { Button, Form, Input, message } from 'antd';
import { ApiOutlined, LockOutlined, UserOutlined, ShopOutlined, PictureOutlined, BarChartOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { api, getApiBase, setApiBase, setToken } from '../api';

const features = [
  { icon: <ShopOutlined />, title: '多平台采集', desc: '自动抓取各平台订单数据' },
  { icon: <PictureOutlined />, title: '图片匹配', desc: '智能识别与匹配商品图片' },
  { icon: <BarChartOutlined />, title: '数据看板', desc: '可视化订单状态与趋势' },
];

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
    <div className="login-page">
      <div className="login-center">
        {/* 品牌 */}
        <div className="login-brand-mark">
          <svg width="32" height="32" viewBox="0 0 40 40" fill="none">
            <rect width="40" height="40" rx="10" fill="#18181b" />
            <path d="M12 20h4l3-7 4 14 3-7h4" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="login-brand-name">Collector</span>
        </div>

        {/* 标题区 */}
        <h1 className="login-title">订单采集管理系统</h1>
        <p className="login-desc">自动化采集 · 智能匹配 · 高效管理</p>

        {/* 功能卡片 */}
        <div className="login-features">
          {features.map((f) => (
            <div className="login-feature-card" key={f.title}>
              <div className="login-feature-icon">{f.icon}</div>
              <div className="login-feature-title">{f.title}</div>
              <div className="login-feature-desc">{f.desc}</div>
            </div>
          ))}
        </div>

        {/* 登录表单 */}
        <div className="login-card">
          <Form
            layout="vertical"
            onFinish={onFinish}
            initialValues={{
              apiBase: getApiBase() || 'http://localhost:4000',
              username: 'admin',
            }}
            className="login-form"
          >
            <div className="login-form-row">
              <Form.Item
                name="apiBase"
                label="后端地址"
                rules={[{ required: true, message: '请输入后端地址' }]}
                className="login-form-item-api"
              >
                <Input
                  prefix={<ApiOutlined />}
                  placeholder="http://localhost:4000"
                  size="large"
                />
              </Form.Item>
            </div>

            <div className="login-form-row">
              <Form.Item
                name="username"
                label="账号"
                rules={[{ required: true, message: '请输入账号' }]}
              >
                <Input
                  prefix={<UserOutlined />}
                  placeholder="请输入账号"
                  size="large"
                />
              </Form.Item>
              <Form.Item
                name="password"
                label="密码"
                rules={[{ required: true, message: '请输入密码' }]}
              >
                <Input.Password
                  prefix={<LockOutlined />}
                  placeholder="请输入密码"
                  size="large"
                />
              </Form.Item>
            </div>

            <Form.Item style={{ marginBottom: 0 }}>
              <Button
                type="primary"
                htmlType="submit"
                block
                size="large"
                loading={loading}
                className="login-btn"
              >
                {loading ? '验证中…' : '登 录'}
              </Button>
            </Form.Item>
          </Form>

          <p className="login-hint">
            默认账号密码见 <code>server/.env</code>
          </p>
        </div>

        <p className="login-footer">© {new Date().getFullYear()} Collector</p>
      </div>
    </div>
  );
}
