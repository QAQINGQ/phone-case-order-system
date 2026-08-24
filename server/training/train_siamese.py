"""
InfoNCE 训练 Siamese 投影头（512 → 128 维）。

样本构建（每个订单 = 一个 anchor）：
  anchor = 订单图 embedding
  positive = 人工确认的本地图 embedding
  negatives = 该订单全部难负样本 embedding

InfoNCE loss：-log( exp(sim(a,p)/τ) / Σ_j exp(sim(a,n_j)/τ) )

训练完成后导出 ONNX（输入 512 维向量，输出 128 维 L2 归一化向量）。
"""
import argparse
import pickle
import torch
import torch.nn as nn
import torch.nn.functional as F
import numpy as np
from tqdm import tqdm


class ProjectionHead(nn.Module):
    def __init__(self, in_dim=512, out_dim=128, hidden=256):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(in_dim, hidden),
            nn.ReLU(inplace=True),
            nn.Linear(hidden, out_dim),
        )

    def forward(self, x):
        x = self.net(x)
        return F.normalize(x, dim=-1)


def build_batches(cache, pairs, device):
    """返回 [(anchor, pos, negs)]，向量均在 CPU float32。"""
    batches = []
    for p in pairs:
        a = cache.get(p["orderImageUrl"])
        if a is None:
            continue
        pos = cache.get(p["pos"]) if p["pos"] else None
        negs = [cache[n] for n in p["neg"] if n in cache]
        if pos is None or not negs:
            # 无正对或无负样本的样本无法构成三元组
            continue
        batches.append((a, pos, negs))
    return batches


def info_nce_loss(anchor, pos, negs, tau=0.07, device="cpu"):
    a = torch.tensor(anchor, device=device).unsqueeze(0)
    p = torch.tensor(pos, device=device).unsqueeze(0)
    n = torch.tensor(np.stack(negs), device=device)
    a = F.normalize(a, dim=-1)
    p = F.normalize(p, dim=-1)
    n = F.normalize(n, dim=-1)
    sim_pos = (a * p).sum(-1) / tau                       # [1]
    sim_neg = (a @ n.T) / tau                             # [1, N]
    logits = torch.cat([sim_pos, sim_neg], dim=1)         # [1, N+1]
    labels = torch.zeros(1, dtype=torch.long, device=device)
    return F.cross_entropy(logits, labels)


def main():
    parser = argparse.ArgumentParser(description="训练 Siamese 投影头")
    parser.add_argument("--cache", default="embeddings_cache.pkl")
    parser.add_argument("--out", default="siamese_projection.onnx")
    parser.add_argument("--epochs", type=int, default=40)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--tau", type=float, default=0.07)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = parser.parse_args()

    with open(args.cache, "rb") as f:
        data = pickle.load(f)
    cache, pairs = data["cache"], data["pairs"]

    batches = build_batches(cache, pairs, args.device)
    if len(batches) < 20:
        print(f"有效样本仅 {len(batches)} 条（需≥20），数据不足，跳过训练。请继续使用系统积累标注。")
        return

    print(f"有效样本 {len(batches)} 条，设备 {args.device}")
    model = ProjectionHead(in_dim=512, out_dim=128).to(args.device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)

    for epoch in range(args.epochs):
        np.random.shuffle(batches)
        total = 0.0
        for a, p, negs in tqdm(batches, desc=f"epoch {epoch + 1}/{args.epochs}", leave=False):
            opt.zero_grad()
            loss = info_nce_loss(a, p, negs, tau=args.tau, device=args.device)
            loss.backward()
            opt.step()
            total += loss.item()
        print(f"epoch {epoch + 1}: loss={total / len(batches):.4f}")

    # 导出 ONNX（输入 [1,512]，输出 [1,128] 归一化向量）
    model.eval()
    dummy = torch.randn(1, 512, device=args.device)
    torch.onnx.export(
        model, dummy, args.out,
        input_names=["embedding"],
        output_names=["projected"],
        opset_version=13,
        dynamic_axes={"embedding": {0: "batch"}, "projected": {0: "batch"}},
    )
    print(f"ONNX 导出完成 → {args.out}")
    torch.save(model.state_dict(), args.out.replace(".onnx", ".pt"))
    print("提示：把 ONNX 放到 server 目录，并在 .env 设 SIAMESE_MODEL 指向它，匹配即自动用微调模型。")


if __name__ == "__main__":
    main()
