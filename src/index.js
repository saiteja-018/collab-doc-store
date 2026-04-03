const express = require("express");
const morgan = require("morgan");
const { ObjectId } = require("mongodb");
const { connectDb, getDb, closeDb } = require("./db");
const { port, seedCount, wikipediaStubUrl } = require("./config");
const {
  slugify,
  normalizeAuthor,
  upgradeAuthorSchemaInMemory,
  parseTags,
  diffSummary
} = require("./utils");
const { seedIfNeeded } = require("./seed");

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(morgan("dev"));

app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

app.post("/api/documents", async (req, res, next) => {
  try {
    const { title, content, tags, authorName, authorEmail } = req.body || {};

    if (!title || !content || !authorName) {
      return res.status(400).json({
        error: "title, content and authorName are required"
      });
    }

    const collection = getDb().collection("documents");
    const baseSlug = slugify(title) || `doc-${Date.now()}`;
    let slug = baseSlug;
    let suffix = 2;

    while (await collection.findOne({ slug }, { projection: { _id: 1 } })) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const now = new Date();
    const document = {
      slug,
      title: String(title),
      content: String(content),
      version: 1,
      tags: parseTags(tags),
      metadata: {
        author: normalizeAuthor(authorName, authorEmail),
        createdAt: now,
        updatedAt: now,
        wordCount: String(content)
          .split(/\s+/)
          .filter(Boolean).length
      },
      revision_history: [
        {
          version: 1,
          updatedAt: now,
          authorId: null,
          contentDiff: "Initial version"
        }
      ]
    };

    const result = await collection.insertOne(document);
    document._id = result.insertedId;

    return res.status(201).json(document);
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({ error: "slug conflict" });
    }
    return next(error);
  }
});

app.get("/api/documents/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;
    const collection = getDb().collection("documents");
    const document = await collection.findOne({ slug });

    if (!document) {
      return res.status(404).json({ error: "Document not found" });
    }

    const transformed = upgradeAuthorSchemaInMemory(document);
    return res.status(200).json(transformed);
  } catch (error) {
    return next(error);
  }
});

app.delete("/api/documents/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;
    const collection = getDb().collection("documents");
    const result = await collection.deleteOne({ slug });

    if (result.deletedCount === 0) {
      return res.status(404).json({ error: "Document not found" });
    }

    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
});

app.put("/api/documents/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;
    const { title, content, version, tags, authorName, authorEmail } = req.body || {};

    if (!title || !content || typeof version !== "number") {
      return res.status(400).json({
        error: "title, content and version are required"
      });
    }

    const collection = getDb().collection("documents");
    const current = await collection.findOne({ slug });

    if (!current) {
      return res.status(404).json({ error: "Document not found" });
    }

    const now = new Date();
    const updatedVersion = version + 1;

    const updateResult = await collection.findOneAndUpdate(
      { slug, version },
      {
        $set: {
          title: String(title),
          content: String(content),
          tags: parseTags(tags).length > 0 ? parseTags(tags) : current.tags,
          "metadata.updatedAt": now,
          "metadata.wordCount": String(content)
            .split(/\s+/)
            .filter(Boolean).length,
          ...(authorName
            ? {
                "metadata.author": normalizeAuthor(
                  authorName,
                  authorEmail || current?.metadata?.author?.email || null
                )
              }
            : {})
        },
        $inc: { version: 1 },
        $push: {
          revision_history: {
            $each: [
              {
                version: updatedVersion,
                updatedAt: now,
                authorId: current?.metadata?.author?.id || null,
                contentDiff: diffSummary(current, title, content)
              }
            ],
            $slice: -20
          }
        }
      },
      { returnDocument: "after" }
    );

    if (!updateResult) {
      const latest = await collection.findOne({ slug });
      return res.status(409).json({
        error: "Version conflict",
        latest: latest ? upgradeAuthorSchemaInMemory(latest) : null
      });
    }

    return res.status(200).json(upgradeAuthorSchemaInMemory(updateResult));
  } catch (error) {
    return next(error);
  }
});

app.get("/api/search", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim();
    const tags = parseTags(req.query.tags);

    if (!q) {
      return res.status(400).json({ error: "Query parameter q is required" });
    }

    const collection = getDb().collection("documents");
    const query = {
      $text: { $search: q }
    };

    if (tags.length > 0) {
      query.tags = { $all: tags };
    }

    const docs = await collection
      .find(query, {
        projection: {
          score: { $meta: "textScore" },
          slug: 1,
          title: 1,
          content: 1,
          version: 1,
          tags: 1,
          metadata: 1,
          revision_history: 1
        }
      })
      .sort({ score: { $meta: "textScore" } })
      .limit(100)
      .toArray();

    return res.status(200).json(docs.map((doc) => upgradeAuthorSchemaInMemory(doc)));
  } catch (error) {
    return next(error);
  }
});

app.get("/api/analytics/most-edited", async (req, res, next) => {
  try {
    const collection = getDb().collection("documents");
    const result = await collection
      .aggregate([
        {
          $project: {
            _id: 0,
            slug: 1,
            title: 1,
            editCount: { $size: { $ifNull: ["$revision_history", []] } }
          }
        },
        { $sort: { editCount: -1, slug: 1 } },
        { $limit: 10 }
      ])
      .toArray();

    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
});

app.get("/api/analytics/tag-cooccurrence", async (req, res, next) => {
  try {
    const collection = getDb().collection("documents");

    const pipeline = [
      {
        $project: {
          tags: { $setUnion: [{ $ifNull: ["$tags", []] }, []] }
        }
      },
      {
        $project: {
          pairs: {
            $reduce: {
              input: {
                $map: {
                  input: { $range: [0, { $size: "$tags" }] },
                  as: "i",
                  in: {
                    $map: {
                      input: {
                        $range: [
                          { $add: ["$$i", 1] },
                          { $size: "$tags" }
                        ]
                      },
                      as: "j",
                      in: [
                        { $arrayElemAt: ["$tags", "$$i"] },
                        { $arrayElemAt: ["$tags", "$$j"] }
                      ]
                    }
                  }
                }
              },
              initialValue: [],
              in: { $concatArrays: ["$$value", "$$this"] }
            }
          }
        }
      },
      { $unwind: "$pairs" },
      {
        $group: {
          _id: "$pairs",
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          _id: 0,
          tags: "$_id",
          count: 1
        }
      },
      { $sort: { count: -1, tags: 1 } },
      { $limit: 100 }
    ];

    const result = await collection.aggregate(pipeline).toArray();
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({
    error: "Internal server error",
    details: process.env.NODE_ENV === "development" ? err.message : undefined
  });
});

async function start() {
  await connectDb();
  await seedIfNeeded(getDb(), { seedCount, wikipediaStubUrl });
  app.listen(port, () => {
    console.log(`API listening on port ${port}`);
  });
}

start().catch(async (error) => {
  console.error("Failed to start application", error);
  await closeDb();
  process.exit(1);
});

process.on("SIGINT", async () => {
  await closeDb();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  await closeDb();
  process.exit(0);
});
