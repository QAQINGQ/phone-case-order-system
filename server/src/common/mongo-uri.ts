import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';

const logger = new Logger('MongoBootstrap');

let embeddedServer: any = null;

/**
 * 解析最终使用的 MongoDB 连接串。
 *
 * 两种模式：
 * - external（默认）：直接使用 .env 里的 MONGO_URI，指向 Docker / 本机 / Atlas 的 MongoDB
 * - embedded：本机没装 Docker 也没装 MongoDB 时使用。会在 server/.data/mongo 下
 *   启动一个真实的 mongod 进程并持久化数据，首次运行需要联网下载 mongod 二进制
 */
export async function resolveMongoUri(): Promise<string> {
  const mode = (process.env.MONGO_MODE || 'external').toLowerCase();

  if (mode !== 'embedded') {
    const uri = process.env.MONGO_URI;
    if (!uri) {
      throw new Error(
        '未配置 MONGO_URI。请在 server/.env 中设置连接串，或把 MONGO_MODE 改为 embedded 使用内嵌数据库。',
      );
    }
    return uri;
  }

  const dbPath = path.resolve(process.cwd(), '.data', 'mongo');
  fs.mkdirSync(dbPath, { recursive: true });

  logger.log(`内嵌 MongoDB 模式，数据目录：${dbPath}`);
  logger.log('首次启动需要下载 mongod 二进制，可能耗时数分钟，请耐心等待…');

  // 延迟加载，external 模式下完全不碰这个包
  const { MongoMemoryServer } = await import('mongodb-memory-server-core');
  embeddedServer = await MongoMemoryServer.create({
    instance: {
      dbPath,
      storageEngine: 'wiredTiger',
      port: Number(process.env.EMBEDDED_MONGO_PORT || 27019),
    },
  });

  const uri = embeddedServer.getUri('collector');
  logger.log(`内嵌 MongoDB 已就绪：${uri}`);
  return uri;
}

export async function stopEmbeddedMongo(): Promise<void> {
  if (embeddedServer) {
    await embeddedServer.stop();
    embeddedServer = null;
  }
}
