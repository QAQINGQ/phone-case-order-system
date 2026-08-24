"""
从 MongoDB 导出 Siamese 训练标注数据。

数据来源（系统运行中由人工确认/拒绝沉淀）：
- 正样本对：订单 matchConfirmed=true → (订单图URL, matchImage本地图)
- 难负样本：confirmCandidate 时未选中的候选 matchNegativeSamples
- 拒绝样本：rejectMatch 记录的 matchRejectedImages

用法：
  python export_data.py --mongodb "mongodb://127.0.0.1:27017/phone_case" \
      --gallery-root "D:\\图库\\phone-case" \
      --out training_pairs.jsonl

输出每行一个订单：
  {"orderId":..., "orderImageUrl":..., "pos": "相对路径", "neg": ["路径1","路径2"]}
"""
import argparse
import json
from pymongo import MongoClient


def main():
    parser = argparse.ArgumentParser(description="导出 Siamese 训练标注")
    parser.add_argument("--mongodb", default="mongodb://127.0.0.1:27017/phone_case",
                        help="MongoDB 连接串")
    parser.add_argument("--db", default="phone_case", help="数据库名")
    parser.add_argument("--gallery-root", required=True, help="本地图库根目录")
    parser.add_argument("--out", default="training_pairs.jsonl")
    args = parser.parse_args()

    client = MongoClient(args.mongodb)
    db = client[args.db]
    orders = db["orders"]

    exported = 0
    skipped = 0
    with open(args.out, "w", encoding="utf-8") as f:
        # 1) 已确认订单 → 正对
        confirmed = orders.find({"matchConfirmed": True, "matchImage": {"$ne": None}})
        for o in confirmed:
            url = (o.get("items") or [{}])[0].get("image")
            if not url:
                skipped += 1
                continue
            negs = set(o.get("matchNegativeSamples") or [])
            negs.update(o.get("matchRejectedImages") or [])
            negs.discard(o.get("matchImage"))
            f.write(json.dumps({
                "orderId": str(o["_id"]),
                "orderImageUrl": url,
                "pos": o["matchImage"],
                "neg": sorted(negs),
            }, ensure_ascii=False) + "\n")
            exported += 1

        # 2) 被拒绝但仍有订单图的订单 → 纯负对（无正图）
        rejected = orders.find({
            "matchRejectedImages": {"$exists": True, "$ne": []},
            "matchConfirmed": {"$ne": True},
        })
        for o in rejected:
            url = (o.get("items") or [{}])[0].get("image")
            if not url:
                continue
            f.write(json.dumps({
                "orderId": str(o["_id"]),
                "orderImageUrl": url,
                "pos": None,
                "neg": sorted(set(o.get("matchRejectedImages") or [])),
            }, ensure_ascii=False) + "\n")
            exported += 1

    print(f"导出完成：{exported} 条，跳过 {skipped} 条（无订单图） → {args.out}")


if __name__ == "__main__":
    main()
