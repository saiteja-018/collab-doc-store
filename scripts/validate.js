const assert = require("assert");
const path = require("path");
const dotenv = require("dotenv");
const { MongoClient } = require("mongodb");

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

const API_BASE = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3000}`;
const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017";
const DATABASE_NAME = process.env.DATABASE_NAME || "collab_docs";

async function waitForApi(timeoutMs = 180000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${API_BASE}/health`);
      if (res.ok) {
        return;
      }
    } catch (error) {
      // ignore and retry
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`API did not become healthy within ${timeoutMs}ms`);
}

async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });

  const contentType = res.headers.get("content-type") || "";
  const body = contentType.includes("application/json") ? await res.json() : await res.text();
  return { res, body };
}

function assertSortedBy(items, key) {
  for (let i = 1; i < items.length; i += 1) {
    assert(items[i - 1][key] >= items[i][key], `${key} is not sorted descending`);
  }
}

async function run() {
  await waitForApi();

  const client = new MongoClient(MONGO_URI);
  await client.connect();

  try {
    const db = client.db(DATABASE_NAME);
    const documents = db.collection("documents");

    const count = await documents.countDocuments();
    assert(count >= 1000, `expected >= 1000 docs, got ${count}`);

    const indexes = await documents.indexes();
    const slugUnique = indexes.find((idx) => idx.name === "slug_unique_idx");
    assert(slugUnique && slugUnique.unique, "missing unique slug index");

    const textIndex = indexes.find((idx) => idx.name === "title_content_text_idx");
    assert(textIndex, "missing text index for title/content");

    const sample = await documents.findOne({ "metadata.author": { $type: "object" } });
    assert(sample, "no sample document found with new author schema");

    assert(typeof sample.slug === "string");
    assert(typeof sample.title === "string");
    assert(typeof sample.content === "string");
    assert(typeof sample.version === "number");
    assert(Array.isArray(sample.tags));
    assert(typeof sample.metadata === "object");
    assert(typeof sample.metadata.author === "object");
    assert(sample.metadata.createdAt instanceof Date);
    assert(sample.metadata.updatedAt instanceof Date);
    assert(Array.isArray(sample.revision_history));

    const uniqueTerm = `occ-validation-${Date.now()}`;

    const createPayload = {
      title: `Validation Doc ${Date.now()}`,
      content: `This document includes ${uniqueTerm} and mongodb guide examples.`,
      tags: ["guide", "mongodb", "validation"],
      authorName: "Validator",
      authorEmail: "validator@example.com"
    };

    const create = await requestJson(`${API_BASE}/api/documents`, {
      method: "POST",
      body: JSON.stringify(createPayload)
    });

    assert.strictEqual(create.res.status, 201, "POST /api/documents should return 201");
    assert.strictEqual(create.body.version, 1, "new doc version should be 1");
    assert(create.body.slug, "new doc slug missing");

    const inserted = await documents.findOne({ slug: create.body.slug });
    assert(inserted, "created document missing in database");

    const getExisting = await requestJson(`${API_BASE}/api/documents/${create.body.slug}`);
    assert.strictEqual(getExisting.res.status, 200, "GET existing should return 200");

    const getMissing = await requestJson(`${API_BASE}/api/documents/non-existent-slug-xyz`);
    assert.strictEqual(getMissing.res.status, 404, "GET missing should return 404");

    const putSuccess = await requestJson(`${API_BASE}/api/documents/${create.body.slug}`, {
      method: "PUT",
      body: JSON.stringify({
        title: create.body.title,
        content: `${create.body.content}\nUpdated paragraph for OCC success path.`,
        version: 1,
        tags: ["guide", "mongodb", "validation"]
      })
    });

    assert.strictEqual(putSuccess.res.status, 200, "PUT with correct version should return 200");
    assert.strictEqual(putSuccess.body.version, 2, "version should increment to 2");
    assert(
      Array.isArray(putSuccess.body.revision_history) &&
        putSuccess.body.revision_history.some((r) => r.version === 2),
      "revision history should include version 2"
    );

    const putConflict = await requestJson(`${API_BASE}/api/documents/${create.body.slug}`, {
      method: "PUT",
      body: JSON.stringify({
        title: create.body.title,
        content: "Outdated attempt",
        version: 1
      })
    });

    assert.strictEqual(putConflict.res.status, 409, "outdated version should return 409");
    assert.strictEqual(putConflict.body.latest.version, 2, "409 should return latest document state");

    const stillLatest = await documents.findOne({ slug: create.body.slug });
    assert.strictEqual(stillLatest.version, 2, "database should remain at latest version");

    const searchOnly = await requestJson(`${API_BASE}/api/search?q=${encodeURIComponent(uniqueTerm)}`);
    assert.strictEqual(searchOnly.res.status, 200, "search should return 200");
    assert(Array.isArray(searchOnly.body), "search response should be array");
    assert(searchOnly.body.length > 0, "search should return at least one doc");
    assert(typeof searchOnly.body[0].score === "number", "search doc should include score");

    const searchWithTags = await requestJson(
      `${API_BASE}/api/search?q=${encodeURIComponent(uniqueTerm)}&tags=guide,mongodb`
    );
    assert.strictEqual(searchWithTags.res.status, 200, "tag-filtered search should return 200");
    assert(
      searchWithTags.body.every((doc) =>
        ["guide", "mongodb"].every((t) => Array.isArray(doc.tags) && doc.tags.includes(t))
      ),
      "tag-filtered search should include all specified tags"
    );

    const mostEdited = await requestJson(`${API_BASE}/api/analytics/most-edited`);
    assert.strictEqual(mostEdited.res.status, 200, "most-edited should return 200");
    assert(Array.isArray(mostEdited.body), "most-edited should return array");
    assert(mostEdited.body.length <= 10, "most-edited should return top 10 max");
    assertSortedBy(mostEdited.body, "editCount");

    await documents.insertMany([
      {
        slug: `pair-alpha-beta-1-${Date.now()}`,
        title: "Pair AB One",
        content: "Pair data",
        version: 1,
        tags: ["alpha", "beta"],
        metadata: {
          author: { id: null, name: "Pair", email: null },
          createdAt: new Date(),
          updatedAt: new Date(),
          wordCount: 2
        },
        revision_history: []
      },
      {
        slug: `pair-alpha-beta-2-${Date.now()}`,
        title: "Pair AB Two",
        content: "Pair data",
        version: 1,
        tags: ["alpha", "beta", "gamma"],
        metadata: {
          author: { id: null, name: "Pair", email: null },
          createdAt: new Date(),
          updatedAt: new Date(),
          wordCount: 2
        },
        revision_history: []
      }
    ]);

    const cooccurrence = await requestJson(`${API_BASE}/api/analytics/tag-cooccurrence`);
    assert.strictEqual(cooccurrence.res.status, 200, "tag-cooccurrence should return 200");
    assert(Array.isArray(cooccurrence.body), "tag-cooccurrence should return array");

    const alphaBeta = cooccurrence.body.find(
      (item) =>
        Array.isArray(item.tags) &&
        item.tags.length === 2 &&
        item.tags.includes("alpha") &&
        item.tags.includes("beta")
    );
    assert(alphaBeta && alphaBeta.count >= 2, "alpha-beta pair should be counted");

    const oldSlug = `old-schema-${Date.now()}`;
    await documents.insertOne({
      slug: oldSlug,
      title: "Old Schema Doc",
      content: "Legacy author schema",
      version: 1,
      tags: ["legacy"],
      metadata: {
        author: "Old Author Name",
        createdAt: new Date(),
        updatedAt: new Date(),
        wordCount: 3
      },
      revision_history: []
    });

    const lazyUpgrade = await requestJson(`${API_BASE}/api/documents/${oldSlug}`);
    assert.strictEqual(lazyUpgrade.res.status, 200, "lazy migration read should return 200");
    assert.strictEqual(typeof lazyUpgrade.body.metadata.author, "object");
    assert.strictEqual(lazyUpgrade.body.metadata.author.name, "Old Author Name");

    console.log("All validation checks passed.");
  } finally {
    await client.close();
  }
}

run().catch((error) => {
  console.error("Validation failed:", error);
  process.exit(1);
});
