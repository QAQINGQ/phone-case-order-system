import React from 'react';
import ReactDOM from 'react-dom/client';
import { App as AntApp, ConfigProvider, message, notification, Modal } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'dayjs/locale/zh-cn';
import App from './App';
import './style.css';

/**
 * antd v5 静态方法（message/notification/Modal）默认不消费 ConfigProvider 的 theme context。
 * 用 App 组件包裹后，把静态方法绑定到 context 版本，消除 "Static function can not consume context" 警告，
 * 保证 message 提示在所有页面稳定显示。
 */
function GlobalApp() {
  const app = AntApp.useApp();
  // 让全局静态方法走 context（动态主题/国际化生效）
  message.success = app.message.success;
  message.error = app.message.error;
  message.warning = app.message.warning;
  message.info = app.message.info;
  message.loading = app.message.loading;
  notification.success = app.notification.success;
  notification.error = app.notification.error;
  notification.warning = app.notification.warning;
  notification.info = app.notification.info;
  Modal.confirm = app.modal.confirm;
  Modal.warning = app.modal.warning;
  Modal.error = app.modal.error;
  Modal.success = app.modal.success;
  return <App />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{ token: { colorPrimary: '#2f6fed', borderRadius: 6 } }}
    >
      <AntApp>
        <GlobalApp />
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
