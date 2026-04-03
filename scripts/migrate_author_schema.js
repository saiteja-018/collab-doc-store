const dotenv = require("dotenv");
const path = require("path");
const { MongoClient } = require("mongodb");

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017";
const DATABASE_NAME = process.env.DATABASE_NAME || "collab_docs";
const BATCH_SIZE = Number(process.env.MIGRATION_BATCH_SIZE || 1000);

async function migrateAuthorSchema() {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  const db = client.db(DATABASE_NAME);
  const collection = db.collection("documents");

  let totalUpdated = 0;
  let processed = 0;

  try {
    while (true) {
      const batch = await collection
        .find(
          { "metadata.author": { $type: "string" } },
          { projection: { _id: 1, "metadata.author": 1 } }
        )
        .limit(BATCH_SIZE)
        .toArray();

      if (batch.length === 0) {
        break;
      }

      const operations = batch.map((doc) => ({
        updateOne: {
          filter: { _id: doc._id, "metadata.author": { $type: "string" } },
          update: {
            $set: {
              "metadata.author": {
                id: null,
                name: doc.metadata.author,
                email: null
              }
            }
          }
        }
      }));

      const result = await collection.bulkWrite(operations, { ordered: false });
      processed += batch.length;
      totalUpdated += result.modifiedCount;

      console.log(
        `Processed: ${processed}, updated: ${result.modifiedCount}, total updated: ${totalUpdated}`
      );
    }

    console.log(`Migration complete. Total updated: ${totalUpdated}`);
  } finally {
    await client.close();
  }
}

migrateAuthorSchema().catch((error) => {
  console.error("Migration failed", error);
  process.exit(1);
});
