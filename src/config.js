const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

module.exports = {
  port: Number(process.env.PORT || 3000),
  mongoUri: process.env.MONGO_URI || "mongodb://mongo:27017",
  databaseName: process.env.DATABASE_NAME || "collab_docs",
  seedCount: Number(process.env.SEED_COUNT || 10000),
  wikipediaStubUrl:
    process.env.WIKIPEDIA_STUB_URL ||
    "https://raw.githubusercontent.com/karpathy/char-rnn/master/data/tinyshakespeare/input.txt"
};
