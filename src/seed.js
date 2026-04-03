const { XMLParser } = require("fast-xml-parser");
const { slugify } = require("./utils");

const TAG_POOL = [
  "mongodb",
  "guide",
  "api",
  "api-design",
  "backend",
  "search",
  "analytics",
  "wiki",
  "scaling",
  "docker",
  "nodejs",
  "concurrency"
];

function makeFallbackWikipediaXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<mediawiki>
  <page><title>MongoDB Basics</title><revision><text>MongoDB is a document database focused on flexibility and scale.</text></revision></page>
  <page><title>Optimistic Concurrency Control</title><revision><text>OCC prevents lost updates by comparing versions during atomic writes.</text></revision></page>
  <page><title>Aggregation Pipelines</title><revision><text>Aggregation enables analytics, rollups, and complex transformations.</text></revision></page>
  <page><title>Full Text Search</title><revision><text>Text indexes can rank and retrieve documents by relevance score.</text></revision></page>
  <page><title>Schema Migration</title><revision><text>Migrations can be lazy on read and completed by batch background jobs.</text></revision></page>
</mediawiki>`;
}

async function downloadWikipediaStub(url) {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "collab-doc-store-seeder/1.0"
      }
    });

    if (!res.ok) {
      throw new Error(`Failed to download stub: HTTP ${res.status}`);
    }

    return await res.text();
  } catch (error) {
    console.warn("Could not download Wikipedia stub, using fallback XML.", error.message);
    return makeFallbackWikipediaXml();
  }
}

function extractTemplates(xmlText) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    allowBooleanAttributes: true,
    parseTagValue: true,
    trimValues: true
  });

  const parsed = parser.parse(xmlText);
  const pages = parsed?.mediawiki?.page
    ? Array.isArray(parsed.mediawiki.page)
      ? parsed.mediawiki.page
      : [parsed.mediawiki.page]
    : [];

  const templates = pages
    .map((page) => {
      const title = String(page?.title || "Untitled").trim();
      const revisionText =
        page?.revision?.text?.["#text"] || page?.revision?.text || "No content";
      const content = String(revisionText || "No content").trim();
      return { title, content };
    })
    .filter((t) => t.title.length > 0 && t.content.length > 0);

  if (templates.length > 0) {
    return templates;
  }

  return [
    {
      title: "Collaborative Editing",
      content: "Collaborative editing requires conflict handling, indexing, and robust analytics."
    }
  ];
}

function pickTags(seed) {
  const count = 2 + (seed % 3);
  const tags = new Set();
  for (let i = 0; i < count; i += 1) {
    tags.add(TAG_POOL[(seed + i * 3) % TAG_POOL.length]);
  }
  return Array.from(tags);
}

function createSeedDocument(index, template) {
  const title = `${template.title} ${index + 1}`;
  const content = `${template.content}\n\nSection ${index + 1}: This document covers mongo search, analytics, and collaborative APIs.`;
  const slug = `${slugify(title)}-${index + 1}`;
  const tags = pickTags(index);
  const now = new Date(Date.now() - Math.floor(Math.random() * 14 * 24 * 60 * 60 * 1000));

  const base = {
    slug,
    title,
    content,
    version: 1,
    tags,
    metadata: {
      author: {
        id: `seed-user-${(index % 200) + 1}`,
        name: `Seed User ${(index % 200) + 1}`,
        email: `seed${(index % 200) + 1}@example.com`
      },
      createdAt: now,
      updatedAt: now,
      wordCount: content.split(/\s+/).filter(Boolean).length
    },
    revision_history: [
      {
        version: 1,
        updatedAt: now,
        authorId: `seed-user-${(index % 200) + 1}`,
        contentDiff: "Initial version"
      }
    ]
  };

  if (index % 10 === 0) {
    base.metadata.author = `Legacy Author ${(index % 100) + 1}`;
  }

  return base;
}

async function ensureIndexes(collection) {
  await collection.createIndex({ slug: 1 }, { unique: true, name: "slug_unique_idx" });
  await collection.createIndex(
    { title: "text", content: "text" },
    { name: "title_content_text_idx" }
  );
}

async function seedIfNeeded(db, options = {}) {
  const {
    seedCount = 10000,
    wikipediaStubUrl = "https://en.wikipedia.org/wiki/Special:Export/MongoDB"
  } = options;

  const collection = db.collection("documents");
  await ensureIndexes(collection);

  const existingCount = await collection.estimatedDocumentCount();
  if (existingCount > 0) {
    console.log(`Seed skipped. Existing documents: ${existingCount}`);
    return;
  }

  console.log(`Seeding database with ${seedCount} documents...`);

  const xml = await downloadWikipediaStub(wikipediaStubUrl);
  const templates = extractTemplates(xml);

  const batchSize = 1000;
  let inserted = 0;
  for (let i = 0; i < seedCount; i += batchSize) {
    const docs = [];
    for (let j = i; j < Math.min(i + batchSize, seedCount); j += 1) {
      const template = templates[j % templates.length];
      docs.push(createSeedDocument(j, template));
    }

    await collection.insertMany(docs, { ordered: false });
    inserted += docs.length;
    console.log(`Seed progress: ${inserted}/${seedCount}`);
  }

  console.log("Seeding complete.");
}

module.exports = {
  seedIfNeeded,
  ensureIndexes
};
