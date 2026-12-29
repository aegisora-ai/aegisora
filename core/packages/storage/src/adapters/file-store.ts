import {
  randomUUID,
} from "node:crypto";

import {
  promises as fs,
} from "node:fs";

import {
  dirname,
  resolve,
} from "node:path";

import { enqueueByPath, repositoryFilePath } from "../mutation-queue";

import type {
  StorageAdapter,
  StorageQuery,
  StorageRecord,
} from "../types/storage";

// Atomic rename protects a single write. The entire read/modify/write cycle
// must also be ordered across instances using the same file.
const pendingByPath = new Map<string, Promise<unknown>>();

export class FileStore implements StorageAdapter {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = resolve(filePath);
  }

  get [repositoryFilePath](): string {
    return this.filePath;
  }

  private async readRecords():
    Promise<StorageRecord[]> {

    try {

      const raw =
        await fs.readFile(
          this.filePath,
          "utf8",
        );

      if (!raw.trim()) {
        return [];
      }

      const parsed =
        JSON.parse(raw);

      if (!Array.isArray(parsed)) {
        throw new Error(
          "Storage file must contain an array.",
        );
      }

      return parsed.map(
        (record) => {
          const createdAt = record?.createdAt === undefined ? undefined : record.createdAt === null ? new Date(NaN) : new Date(record.createdAt);
          const updatedAt = record?.updatedAt === undefined ? undefined : record.updatedAt === null ? new Date(NaN) : new Date(record.updatedAt);
          if (
            !record ||
            typeof record !== "object" ||
            typeof record.id !== "string" ||
            !record.id.trim() ||
            (createdAt !== undefined && Number.isNaN(createdAt.getTime())) ||
            (updatedAt !== undefined && Number.isNaN(updatedAt.getTime()))
          ) {
            throw new Error(
              "Storage file must contain records with a valid id and timestamps.",
            );
          }
          return { ...record, createdAt, updatedAt };
        },
      );

    } catch (error) {

      const code =
        error &&
        typeof error === "object" &&
        "code" in error
          ? String(
              (error as { code: unknown }).code,
            )
          : "";

      if (code === "ENOENT") {
        return [];
      }

      throw error;
    }
  }

  private async writeRecords(
    records: StorageRecord[],
  ): Promise<void> {

    await fs.mkdir(
      dirname(this.filePath),
      {
        recursive: true,
      },
    );

    const tmpPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(
        tmpPath,
        JSON.stringify(
          records,
          null,
          2,
        ),
        "utf8",
      );

      await fs.rename(tmpPath, this.filePath);
    } catch (error) {
      await fs.unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  }

  async save<T extends StorageRecord>(
    record: T,
  ): Promise<T> {
    return enqueueByPath(pendingByPath, this.filePath, async () => {
      const records =
        await this.readRecords();

      const index =
        records.findIndex(
          (item) =>
            item.id === record.id,
        );

      if (index >= 0) {
        records[index] = record;
      } else {
        records.push(record);
      }

      await this.writeRecords(
        records,
      );

      return record;
    });
  }

  async find<T extends StorageRecord>(
    query: StorageQuery,
  ): Promise<T | null> {
    return enqueueByPath(pendingByPath, this.filePath, async () => {
      const records =
        await this.readRecords();

      const result =
        records.find(
          (record) => {

            if (
              query.id !== undefined &&
              record.id !== query.id
            ) {
              return false;
            }

            if (
              query.agentId !== undefined &&
              (!("agentId" in record) ||
                record.agentId !== query.agentId)
            ) {
              return false;
            }

            if (
              query.requestId !== undefined &&
              (!("requestId" in record) ||
                record.requestId !== query.requestId)
            ) {
              return false;
            }

            return true;
          },
        );

      return (
        (result as T) ??
        null
      );
    });
  }

  async list<T extends StorageRecord>():
    Promise<T[]> {
    return enqueueByPath(pendingByPath, this.filePath, async () =>
      (await this.readRecords()) as T[],
    );
  }

  async delete(
    id: string,
  ): Promise<boolean> {
    return enqueueByPath(pendingByPath, this.filePath, async () => {
      const records =
        await this.readRecords();

      const next =
        records.filter(
          (item) => item.id !== id,
        );

      if (
        next.length ===
        records.length
      ) {
        return false;
      }

      await this.writeRecords(
        next,
      );

      return true;
    });
  }
}
