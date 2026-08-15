import { useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Layout, Menu, Button, Typography } from 'antd';
import {
  DatabaseOutlined,
  DashboardOutlined,
  ApiOutlined,
  AppstoreOutlined,
  PictureOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Orders from './pages/Orders';
import Sources from './pages/Sources';
import MasterData from './pages/MasterData';
import ImageMatch from './pages/ImageMatch';
import { clearToken, getToken } from './api';

const { Sider, Header, Content } = Layout;

function Shell() {
  const nav = useNavigate();
  const loc = useLocation();
  const [, force] = useState(0);

  const items = [
    { key: '/dashboard', icon: <DashboardOutlined />, label: '概览' },
    { key: '/orders', icon: <DatabaseOutlined />, label: '订单数据' },
    { key: '/image-match', icon: <PictureOutlined />, label: '图片匹配' },
    { key: '/sources', icon: <ApiOutlined />, label: '采集源' },
    { key: '/master', icon: <AppstoreOutlined />, label: '主数据' },
  ];

  return (
    <Layout style={{ height: '100%' }}>
      <Sider theme="light" width={200}>
        <div style={{ padding: '18px 16px 12px' }}>
          <Typography.Text strong style={{ fontSize: 15 }}>
            订单采集后台
          </Typography.Text>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[loc.pathname]}
          items={items}
          onClick={(e) => nav(e.key)}
          style={{ borderInlineEnd: 'none' }}
        />
      </Sider>
      <Layout style={{ flexDirection: 'column', overflow: 'hidden' }}>
        <Header
          style={{
            background: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingInline: 20,
            borderBottom: '1px solid #f0f0f0',
            flexShrink: 0,
          }}
        >
          <Button
            icon={<LogoutOutlined />}
            onClick={() => {
              clearToken();
              force((n) => n + 1);
              nav('/login');
            }}
          >
            退出登录
          </Button>
        </Header>
        <Content style={{ padding: 20, overflow: 'auto', flex: 1, minHeight: 0 }}>
          <Routes>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/image-match" element={<ImageMatch />} />
            <Route path="/sources" element={<Sources />} />
            <Route path="/master" element={<MasterData />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Content>
      </Layout>
    </Layout>
  );
}

function Guard() {
  const loc = useLocation();
  if (!getToken() && loc.pathname !== '/login') {
    return <Navigate to="/login" replace />;
  }
  if (loc.pathname === '/login') {
    return <Login />;
  }
  return <Shell />;
}

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="*" element={<Guard />} />
      </Routes>
    </HashRouter>
  );
}
