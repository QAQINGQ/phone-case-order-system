# Siamese 微调训练管线

在 CLIP 语义向量基础上，用系统运行中沉淀的人工确认/拒绝数据微调一个轻量投影头，
让匹配进一步贴合"手机壳是否同款"的判别。

## 架构

```
MongoDB 订单日志 ──export_data.py──▶ training_pairs.jsonl
                                          │
                    prepare_embeddings.py │ CLIP 图片编码器 → 512 维向量
                                          ▼
                                   embeddings_cache.pkl
                                          │
                     train_siamese.py     │ InfoNCE 微调 512→128 投影头
                                          ▼
                              siamese_projection.onnx (+ .pt)
                                          │
   server .env 设 SIAMESE_MODEL=siamese_projection.onnx
                                          ▼
                     匹配自动使用微调向量（否则纯 CLIP 向量）
```

## 使用步骤

```bash
# 0) 安装依赖（建议独立 venv）
cd server/training
pip install -r requirements.txt

# 0.5) 可选：验证 Node 端 CLIP 链路是否可用（在 server 目录执行）
cd ..
node -r ts-node/register .\training\verify-embedding.ts
# 输出 维度:512、自相似度 1.0、异图相似度<1 即通过

# 1) 导出标注（需要确认/拒绝数据积累；无数据时此步输出为空即跳过训练）
python export_data.py \
  --mongodb "mongodb://127.0.0.1:27017/phone_case" \
  --gallery-root "D:\\图库\\phone-case" \
  --out training_pairs.jsonl

# 2) 向量化（首次需下载 CLIP 模型，之后有缓存）
python prepare_embeddings.py \
  --pairs training_pairs.jsonl \
  --gallery-root "D:\\图库\\phone-case" \
  --model openai/clip-vit-base-patch32 \
  --out embeddings_cache.pkl

# 3) 训练并导出 ONNX（有效样本 <20 条会自动跳过）
python train_siamese.py \
  --cache embeddings_cache.pkl \
  --out siamese_projection.onnx \
  --epochs 40

# 4) 部署到服务端
# 把 siamese_projection.onnx 放到 server 目录，
# 在 server/.env 增加：SIAMESE_MODEL=D:\daima\phone case\server\siamese_projection.onnx
# 重启服务后，重新执行"开始本地索引"（featureVersion 变更会自动重建），
# 新 embedding 即经过投影头。
```

## 数据来源（闭环）

| 字段 | 含义 | 产生时机 |
|------|------|---------|
| `matchConfirmed=true` + `matchImage` | 正样本对 | 人工确认候选 |
| `matchNegativeSamples` | 难负样本（确认时未选的候选） | 人工确认候选 |
| `matchRejectedImages` | 被拒图片 | 人工标错/拒绝 |

> 注意：确认/拒绝数据需要真实使用一段时间才会积累足够样本。
> 在此之前系统自动使用**纯 CLIP 向量**（阶段 1），已比感知哈希有明显提升，
> 微调是**增量升级**，不阻塞任何现有功能。

## 阈值建议

训练完成后，用 `embeddings_cache.pkl` 里确认样本的相似度分布校准阈值：
- 统计正对相似度的 P5 分位（95% 正对高于该值）作为 autoThreshold
- 统计负对相似度的 P95 分位作为 reviewThreshold 下界

可在后台"图片匹配"页直接调整阈值。

## 注意事项

- **模型一致性**：Node 端 transformers.js 的 `Xenova/clip-vit-base-patch32` 与
  Python 端 `openai/clip-vit-base-patch32` 是同一权重的不同格式，向量空间一致，
  可安全混合使用。
- **重训节奏**：建议每周跑一次，标注翻倍后重训收益最大；建立评估集监控 recall@1 漂移。
- **数据噪声**：确认样本偶有误点，可过滤"相似度低于某分位但仍确认"的样本后再入训。
