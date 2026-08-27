const { MongoClient, ObjectId } = require('mongodb');

async function main() {
  const client = new MongoClient('mongodb://127.0.0.1:27019/collector');
  await client.connect();
  const collection = client.db().collection('factoryProductSpecs');
  const ids = ['6a8d8b0d88278653b4ad316a', '6a8d8b0d88278653b4ad314c'];
  const counts = [];
  for (const value of ids) {
    const id = new ObjectId(value);
    counts.push({
      id: value,
      byObjectId: await collection.countDocuments({ factoryId: id }),
      byString: await collection.countDocuments({ factoryId: id.toHexString() }),
    });
  }
  console.log(JSON.stringify(counts, null, 2));
  await client.close();
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
