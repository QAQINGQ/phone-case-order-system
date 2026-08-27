const { MongoClient } = require('mongodb');

async function main() {
  const client = new MongoClient('mongodb://127.0.0.1:27019/collector');
  await client.connect();
  const order = await client.db().collection('orders').findOne({
    $or: [{ orderNo: '577540952529146695' }, { 'raw.platformOid': '577540952529146695' }],
  });
  console.log(JSON.stringify({
    id: order?._id,
    source: order?.source,
    salesSite: order?.salesSite,
    norm: order?.norm,
    shippingTemplateName: order?.shippingTemplateName,
    shippingTemplateRuleId: order?.shippingTemplateRuleId,
    encodeParts: order?.encodeParts,
    encodeMatch: order?.encodeMatch,
    rawPlatformType: order?.raw?.platformType,
    rawReceiverCountry: order?.raw?.receiverCountry,
  }, null, 2));
  await client.close();
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
