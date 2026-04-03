function slugify(input) {
  return String(input)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120);
}

function normalizeAuthor(authorName, authorEmail) {
  return {
    id: null,
    name: authorName || "Unknown Author",
    email: authorEmail || null
  };
}

function upgradeAuthorSchemaInMemory(document) {
  if (!document || !document.metadata) {
    return document;
  }

  if (typeof document.metadata.author === "string") {
    document.metadata.author = {
      id: null,
      name: document.metadata.author,
      email: null
    };
  }

  return document;
}

function parseTags(tagsInput) {
  if (!tagsInput) {
    return [];
  }

  if (Array.isArray(tagsInput)) {
    return tagsInput.filter(Boolean).map((t) => String(t).trim().toLowerCase());
  }

  return String(tagsInput)
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

function diffSummary(oldDoc, newTitle, newContent) {
  const changes = [];

  if (oldDoc.title !== newTitle) {
    changes.push("title");
  }
  if (oldDoc.content !== newContent) {
    changes.push("content");
  }

  if (changes.length === 0) {
    return "No content changes.";
  }

  return `Updated ${changes.join(" and ")}.`;
}

module.exports = {
  slugify,
  normalizeAuthor,
  upgradeAuthorSchemaInMemory,
  parseTags,
  diffSummary
};
