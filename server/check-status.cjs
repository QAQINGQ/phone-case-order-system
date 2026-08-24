const mongoose = require('mongoose');
(async () => {
  await mongoose.connect('mongodb://127.0.0.1:27019/collector');
  const c = mongoose.connection.db.collection('orders');
  const dist = await c.aggregate([{ $group: { _id: '$matchStatus', n: { $sum: 1 } } }]).toArray();
  console.log('=== 订单匹配状态分布 ===');
  for (const d of dist) console.log(d._id || '(null)', '=>', d.n);
  const matched = await c.find({ matchStatus: 'matched' }).countDocuments();
  console.log('\n已匹配:', matched);
  await mongoose.disconnect();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
