# Collaborative Document Store

Production-ready collaborative wiki backend using Node.js, Express, and MongoDB.

## Features

- Document CRUD API
- Optimistic concurrency control (OCC) for conflict-safe updates
- Full-text search with relevance scoring and tag filters
- Analytics pipelines (most-edited and tag co-occurrence)
- Lazy on-read schema upgrade (`metadata.author` string -> object)
- Background migration script with batched `bulkWrite`
- Automatic first-run data seeding (default: 10,000 docs)
- Dockerized app + MongoDB with health checks and persistence volume

## Quick Start

1. Copy environment variables:

```powershell
Copy-Item .env.example .env
```

2. Start services:

```powershell
docker compose up --build
```

3. Run validation in another terminal:

```powershell
docker compose exec api node scripts/validate.js
```

## API Endpoints

- `POST /api/documents`
- `GET /api/documents/:slug`
- `PUT /api/documents/:slug`
- `DELETE /api/documents/:slug`
- `GET /api/search?q=<query>&tags=<tag1>,<tag2>`
- `GET /api/analytics/most-edited`
- `GET /api/analytics/tag-cooccurrence`

## Migration Script

```powershell
npm run migrate:author
```

Script path: `scripts/migrate_author_schema.js`

## Postman Collection

Import this file into Postman:

- `postman/Collaborative-Document-Store.postman_collection.json`

The collection includes:

- health check
- create/get/update/delete document flow
- OCC conflict request (`409`)
- search and search with tags
- analytics endpoints
