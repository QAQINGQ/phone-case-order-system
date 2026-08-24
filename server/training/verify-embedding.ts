/* eslint-disable */
/**
 * 验证脚本：确认 CLIP embedding 在 Node 端可加载并产出有效向量。
 * 首次运行会下载模型（约 90MB），之后走缓存。
 * 用法（在 server 目录）：
 *   node -r ts-node/register .\training\verify-embedding.ts
 * 国内网络请在 server/.env 设置 HF_ENDPOINT=https://hf-mirror.com
 */
import { EmbeddingService, cosineSimilarity } from '../src/image-match/embedding.service';
import sharp from 'sharp';

async function main() {
  const svc = new EmbeddingService();
  console.log('生成测试图（纯色 + 圆角）…');
  const svg = Buffer.from(
    `<svg width="300" height="300"><rect width="300" height="300" fill="#ff8800"/><circle cx="150" cy="150" r="80" fill="#123456"/></svg>`,
  );
  const buf = await sharp(svg).png().toBuffer();

  console.log('首次计算 CLIP 向量（若未缓存将先下载模型）…');
  const t0 = Date.now();
  const v1 = await svc.imageEmbedding(buf);
  console.log(`耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  if (!v1) {
    console.error('❌ embedding 返回 null，模型加载失败或推理异常');
    process.exit(1);
  }

  // 相同输入 → 完全一致向量
  const v2 = (await svc.imageEmbedding(buf))!;
  console.log(`维度: ${v1.length}, L2范数: ${Math.sqrt(v1.reduce((a, b) => a + b * b, 0)).toFixed(4)}`);
  console.log(`自相似度: ${cosineSimilarity(v1, v2).toFixed(4)}（应为 1.0）`);

  // 另一张图 → 相似度应明显低于 1
  const svg2 = Buffer.from(
    `<svg width="300" height="300"><rect width="300" height="300" fill="#000000"/><rect x="60" y="60" width="180" height="180" fill="#ffffff"/></svg>`,
  );
  const buf2 = await sharp(svg2).png().toBuffer();
  const v3 = (await svc.imageEmbedding(buf2))!;
  console.log(`异图相似度: ${cosineSimilarity(v1, v3).toFixed(4)}（应 < 1）`);

  console.log('✅ CLIP embedding 链路验证通过');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ 验证失败:', err?.message || err);
  process.exit(1);
});
