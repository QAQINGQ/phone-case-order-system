"""
在 CLIP embedding 之上微调轻量 Siamese 投影头（512→128 维，L2 归一化）。

为什么在 embedding 之上微调：
- 数据量小（几百对确认样本）时，微调全模型容易过拟合；只训投影头更稳
- 训练快（CPU 几分钟），可每周增量重训
- 导出 ONNX 只是一个小的 MLP，Node 端替换成本极低

数据流：
  training_pairs.jsonl（export_data.py 产物）
        │
        ▼
  prepare_embeddings.py  用 CLIP 图片编码器把 订单图/本地图 全部转成 512 维向量
        │  （保存 cache.pkl，避免重复推理）
        ▼
  train_siamese.py  InfoNCE loss 训练投影头 → 导出 siamese_projection.onnx

用法：
  python prepare_embeddings.py --pairs training_pairs.jsonl \
      --gallery-root "D:\\图库\\phone-case" --model openai/clip-vit-base-patch32
  python train_siamese.py --cache embeddings_cache.pkl \
      --out siamese_projection.onnx --epochs 40
"""
import argparse
import pickle
import json
import os
import requests
import numpy as np
from PIL import Image
from tqdm import tqdm
from transformers import CLIPProcessor, CLIPModel


def load_image_bytes(path_or_url):
    """本地路径直接读文件；http(s) 下载。"""
    if path_or_url.startswith(("http://", "https://")):
        r = requests.get(path_or_url, timeout=30,
                         headers={"User-Agent": "Mozilla/5.0"})
        r.raise_for_status()
        return r.content
    with open(path_or_url, "rb") as f:
        return f.read()


def main():
    parser = argparse.ArgumentParser(description="把标注图片转成 CLIP embedding")
    parser.add_argument("--pairs", required=True, help="export_data.py 输出的 jsonl")
    parser.add_argument("--gallery-root", required=True, help="本地图库根目录")
    parser.add_argument("--model", default="openai/clip-vit-base-patch32")
    parser.add_argument("--out", default="embeddings_cache.pkl")
    args = parser.parse_args()

    # 逐条读取标注，收集所有需要向量化的图片（去重）
    pairs = []
    seen_paths = {}
    order_of = []
    with open(args.pairs, encoding="utf-8") as f:
        for line in f:
            p = json.loads(line)
            pairs.append(p)
            order_of.append(p["orderImageUrl"])
            if p["pos"]:
                order_of.append(p["pos"])
            order_of.extend(p["neg"])

    # 去重（保持顺序）
    unique = list(dict.fromkeys(order_of))

    print(f"共 {len(pairs)} 条标注，需向量化 {len(unique)} 张图，加载模型 {args.model} …")
    model = CLIPModel.from_pretrained(args.model)
    processor = CLIPProcessor.from_pretrained(args.model)
    model.eval()

    cache = {}
    for key in tqdm(unique, desc="embedding"):
        try:
            if key.startswith(("http://", "https://")):
                buf = load_image_bytes(key)
            else:
                # 本地图相对 gallery-root
                buf = load_image_bytes(os.path.join(args.gallery_root, key))
            img = Image.open(__import__("io").BytesIO(buf)).convert("RGB")
            inputs = processor(images=img, return_tensors="pt")
            with __import__("torch").no_grad():
                emb = model.get_image_features(**inputs)
            v = emb[0].detach().numpy()
            v = v / (np.linalg.norm(v) + 1e-8)
            cache[key] = v.astype("float32")
        except Exception as e:  # 下载失败/损坏图跳过
            tqdm.write(f"跳过 {key}: {e}")

    with open(args.out, "wb") as f:
        pickle.dump({"cache": cache, "pairs": pairs}, f)
    print(f"完成：{len(cache)}/{len(unique)} 张图向量化 → {args.out}")


if __name__ == "__main__":
    main()
