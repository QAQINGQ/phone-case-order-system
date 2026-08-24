# 订单采集助手

浏览器插件 + 后端服务 + 管理后台，自动采集 OBrase / Hosonshop 订单数据并统一展示。

## 项目结构

```
phone case/
├── extension/          # 浏览器插件（WXT + React + Tailwind）
│   ├── entrypoints/
│   │   ├── background.ts       # Service Worker：消息路由、主动翻页、定时任务
│   │   ├── hook.content.ts     # 主世界拦截脚本（fetch/XHR 劫持）
│   │   ├── bridge.content.ts   # 隔离世界桥接层（postMessage 中转）
│   │   ├── injected.ts         # 备用注入脚本（world:MAIN 不生效时降级）
│   │   ├── popup/              # 弹出面板
│   │   └── options/            # 设置页
│   └── utils/                  # 采集工具、存储、API、分页、字段提取
├── server/             # 后端服务（NestJS + MongoDB）
│   ├── src/
│   │   ├── main.ts              # 入口（内嵌 MongoDB / 外置双模式）
│   │   ├── app.module.ts        # 根模块
│   │   ├── auth/                # JWT + API Key 双模式鉴权
│   │   ├── orders/              # 订单数据接收/查询/导出/统计
│   │   ├── sources/             # 采集源管理 + 请求模板
│   │   ├── image-match/         # 图片匹配（本地图库哈希索引 + 订单匹配）
│   │   └── common/              # 自适应 JSON 提取、SourceProfile 精确画像、MongoDB 连接管理
│   └── .env                     # 配置文件
├── admin/              # 管理后台（React + Vite + Ant Design）
│   └── src/pages/      # 登录 / 概览(图表) / 订单列表(动态列) / 图片匹配 / 采集源配置 / 主数据
└── README.md           # 本文档
```

## 快速开始

### 1. 启动后端

```bash
cd server
# 编辑 .env，确认 API_KEY 和 ADMIN_PASSWORD 已设置
npm run dev
# 默认 http://localhost:4000
# MONGO_MODE=embedded 时无需 Docker，首次运行会自动下载 mongod 二进制
```

### 2. 启动管理后台

```bash
cd admin
npm run dev
# 默认 http://localhost:5173
# 登录账号密码见 server/.env 的 ADMIN_USER / ADMIN_PASSWORD
```

### 3. 加载插件

```bash
cd extension
npm run dev          # 开发模式，自动加载到 Chrome
# 或 npm run build    # 构建生产包 → .output/chrome-mv3
```

在 `chrome://extensions` 打开「开发者模式」→「加载已解压的扩展程序」，选择 `extension/.output/chrome-mv3`。

### 4. 配置与使用

1. **插件设置**：右键插件图标 →「选项」→ 填写后端地址（`http://localhost:4000`）和 API Key（与 server/.env 一致）
2. **捕获请求模板**：打开 OBrase / Hosonshop 的订单页面，正常查询一次。插件会自动拦截接口响应并保存请求模板
3. **同步数据**：
   - 被动：每次在订单页面查询时自动上报
   - 主动：点 Popup 里的「同步全量」按钮，或开启定时自动同步
4. **查看数据**：打开管理后台 `http://localhost:5173`，登录后查看订单列表和统计图表

## 核心设计

### 数据采集方式

| 模式 | 说明 |
|------|------|
| **被动拦截** | 页面主世界劫持 fetch/XHR，命中目标 URL 时截获响应体，零延迟 |
| **主动翻页** | 基于捕获的真实请求模板，在页面上下文里逐页重放请求，拿到全量数据 |

### 字段映射：SourceProfile 精确画像 + 自适应兜底

每个站点在 `server/src/common/profiles.ts` 里有一份 `SourceProfile` 画像，把"自动猜"降级为"按规则取"，避免站点结构差异导致错误：

- **listPath / totalPath / pageCountPath**：记录数组、总条数、总页数的精确路径
- **idKeys**：业务去重主键候选（如 OBrase 用 `tid`），取不到才退化为内容哈希
- **timeKeys / volatileKeys**：下单时间候选；`volatileKeys` 里的字段（如 `moMd5Local`、`buyerEmail` 实际是个时间戳）每次拉取都会变，算内容哈希时**必须剔除**，否则"这条单有没有变"永远为真，每次同步都会把全量重插一遍
- **normMap**：把原始字段提炼成统一语义（`idCard`→国家、`outSid`→物流单号、`created`→下单时间并解析紧凑格式 `20260805174633`）
- **itemsKey / itemMap**：抽取子单明细（商品名 / 规格 / SKU / 数量 / 图片）
- **defaultColumns**：管理后台的推荐展示列

没有画像的站点则回退到通用自适应提取（按常见字段名逐层查找、深搜得分最高的数组）。

### 去重与变更检测

- 以 `source + dedupKey`（业务订单号）为唯一索引
- 内容哈希**排除 volatileKeys** 后比较：变了则更新并记一次 `updateCount`，没变只刷新 `lastSeenAt`，避免无意义的写放大
- 调整过画像后无需重新采集，调用 `reprocess` 接口即可用新规则重算历史数据

### 已配置的采集源画像

| 源 | 列表路径 | 去重主键 | 状态字段 | 国家字段 | 子单字段 |
|----|----------|----------|----------|----------|----------|
| **obrase** | `data.list[]` | `tid` | `status` / `statusEn` | `idCard`（国家塞在里面） | `orders[]` |
| **hosonshop** | `data.records[]` | `platformOid` / `id` | `platformStatus` | `receiverCountry` | `goodsList[]` |

- hosonshop 分页参数为 `current` / `size`（MyBatis-Plus 风格），插件主动翻页已按此配置
- 两个源的子单字段名不同（obrase 用 `orders`，hosonshop 用 `goodsList`），且 hosonshop 的商品标题字段名是 `tittle`（少一个 e），画像里已专门处理

### 双模式鉴权

- **插件端**：`X-Api-Key` 头，简单稳定，无过期时间
- **管理后台**：JWT Bearer Token，12 小时有效期

### 内嵌 MongoDB

默认 `MONGO_MODE=embedded`，无需安装 Docker 或 MongoDB。首次启动会下载 mongod 二进制到本地缓存，后续直接复用。数据持久化在 `server/.data/mongo/` 目录。

切换为外置数据库：编辑 `.env` 改 `MONGO_MODE=external` 并填写 `MONGO_URI`。

## API 接口

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/login` | 管理后台登录 |
| POST | `/api/orders/upload` | 插件上报采集数据 |
| GET | `/api/orders` | 分页查询订单（支持 source / status / country / keyword / dateRange） |
| GET | `/api/orders/fields` | 字段探测：返回标准化字段(normFields，带中文名) + 原始字段(rawFields) + 默认列 |
| GET | `/api/orders/facets` | 枚举值聚合：状态 / 国家 / 承运商 / 店铺，供后台下拉筛选 |
| GET | `/api/orders/stats` | 统计概览（按源、按天、按状态） |
| GET | `/api/orders/export` | 导出 CSV |
| DELETE | `/api/orders/:id` | 删除单条 |
| DELETE | `/api/orders/clear?source=` | 清空某源全部数据 |
| GET | `/api/sources` | 采集源列表 |
| PUT | `/api/sources/:key` | 更新采集源配置 |
| GET | `/api/image-match/config` | 图片匹配配置（图库 id / 名称 / 阈值） |
| PUT | `/api/image-match/config` | 保存图片匹配配置 |
| POST | `/api/image-match/ingest` | 批量上报图库索引（每图 64 灰度值） |
| GET | `/api/image-match/stats` | 图库索引统计 |
| DELETE | `/api/image-match/index` | 清空图库索引 |
| POST | `/api/image-match/match-url` | 按图片 URL 匹配本地图库 |
| POST | `/api/image-match/match-order` | 按订单匹配并保存结果 |

## 注意事项

- 两个目标站点需要**先登录**才能采集，插件的拦截和翻页都依赖浏览器的登录态
- 主动翻页的随机间隔建议不低于 800ms，避免触发风控
- 如果后端部署在非 localhost 地址，需要在插件 Options 页面点击「测试连接」授权该域名

## 图片匹配

管理后台「图片匹配」页可以把订单图片匹配到**本机图库文件夹**里的图片：

1. **图库建立**：点击「选择图库文件夹」（需 Chrome / Edge，走 File System Access API）→ 浏览器遍历文件夹内 jpg/png/webp 等图片 → 每张图在前端 canvas 缩成 8×8 灰度 → 仅把 64 字节灰度数据上报后端，建立哈希索引（图片本体不离开本机）
2. **匹配**：后端下载订单 CDN 图 → 同样算 8×8 平均哈希(aHash) → 与图库索引逐张算汉明距离，距离 ≤ 阈值（默认 10）即命中
3. **结果**：匹配到的本地图相对路径 + 相似度保存到订单（`matchImage` / `matchStatus` / `matchSimilarity`），列表刷新后保留；本地图由浏览器直接读文件预览
4. 文件夹句柄会存入 IndexedDB，刷新页面无需重新选择；换文件夹时后端自动重建索引
