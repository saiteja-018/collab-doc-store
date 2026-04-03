const { MongoClient } = require("mongodb");
const { mongoUri, databaseName } = require("./config");

let client;
let db;

async function connectDb() {
  if (db) {
    return db;
  }

  client = new MongoClient(mongoUri, {
    maxPoolSize: 30
  });

  await client.connect();
  db = client.db(databaseName);
  return db;
}

function getDb() {
  if (!db) {
    throw new Error("Database not connected. Call connectDb first.");
  }
  return db;
}

async function closeDb() {
  if (client) {
    await client.close();
  }
  client = null;
  db = null;
}

module.exports = {
  connectDb,
  getDb,
  closeDb
};
