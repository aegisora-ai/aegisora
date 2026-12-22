# @aegisora/storage

Persistence layer for the Aegisora AI governance platform.

## Purpose

Provides storage abstractions and repository implementations for governed runtime state and audit-related data.

## Concurrent file access

`FileStore` resolves relative paths at construction. Instances in the same
module and Node.js process serialize reads, saves and deletes for each resolved
path. Agent and decision repositories also serialize mutations across adapters
that share a path, so a concurrent create detects a record saved by an earlier
create. Different paths can run concurrently. Use a single writer or external
coordination across processes, worker threads or symlink aliases.

## Install

```bash
pnpm add @aegisora/storage
```

See the Aegisora repository documentation for the complete architecture, security model, governance flow, and integration guidance.

