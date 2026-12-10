import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.ts';

export interface StoredObjectMetadata {
  key: string;
  byteSize: number;
  sha256: string;
  contentType: string;
}

export interface StorageProvider {
  readonly providerName: 'local-fs';
  putObject: (params: {
    tenantId: string;
    objectKey: string;
    body: Buffer;
    contentType: string;
  }) => Promise<StoredObjectMetadata>;
  getObject: (params: { tenantId: string; objectKey: string }) => Promise<Buffer>;
  deleteObject: (params: { tenantId: string; objectKey: string }) => Promise<void>;
  healthCheck: () => Promise<boolean>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildTenantObjectKey(
  tenantId: string,
  documentId: string,
  artifactName: string,
): string {
  if (!UUID_REGEX.test(tenantId) || !UUID_REGEX.test(documentId)) {
    throw new ValidationError('Invalid tenant or document identifier for storage key');
  }
  const safeArtifact = artifactName.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safeArtifact || safeArtifact === '.' || safeArtifact === '..') {
    throw new ValidationError('Invalid artifact name');
  }
  return `tenants/${tenantId}/documents/${documentId}/${safeArtifact}`;
}

export class LocalStorageProvider implements StorageProvider {
  public readonly providerName = 'local-fs' as const;
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  private resolveSafePath(tenantId: string, objectKey: string): string {
    if (!UUID_REGEX.test(tenantId)) {
      throw new ValidationError('Invalid tenantId for storage path resolution');
    }

    const expectedPrefix = `tenants/${tenantId}/`;
    if (!objectKey.startsWith(expectedPrefix)) {
      throw new ForbiddenError('Storage key does not match authenticated tenant prefix');
    }

    const normalizedKey = path.posix.normalize(objectKey);
    if (normalizedKey !== objectKey || normalizedKey.includes('..')) {
      throw new ForbiddenError('Path traversal detected in storage key');
    }

    const tenantBase = path.resolve(this.rootDir, 'tenants', tenantId);
    const resolved = path.resolve(this.rootDir, objectKey);

    if (!resolved.startsWith(tenantBase + path.sep)) {
      throw new ForbiddenError('Resolved storage path escaped tenant boundary');
    }

    return resolved;
  }

  public async putObject(params: {
    tenantId: string;
    objectKey: string;
    body: Buffer;
    contentType: string;
  }): Promise<StoredObjectMetadata> {
    const targetPath = this.resolveSafePath(params.tenantId, params.objectKey);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, params.body);

    const sha256 = crypto.createHash('sha256').update(params.body).digest('hex');
    return {
      key: params.objectKey,
      byteSize: params.body.byteLength,
      sha256,
      contentType: params.contentType,
    };
  }

  public async getObject(params: { tenantId: string; objectKey: string }): Promise<Buffer> {
    const targetPath = this.resolveSafePath(params.tenantId, params.objectKey);
    try {
      return await fs.readFile(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError('Stored document artifact not found');
      }
      throw err;
    }
  }

  public async deleteObject(params: { tenantId: string; objectKey: string }): Promise<void> {
    const targetPath = this.resolveSafePath(params.tenantId, params.objectKey);
    await fs.rm(targetPath, { force: true });
  }

  public async healthCheck(): Promise<boolean> {
    await fs.mkdir(this.rootDir, { recursive: true });
    await fs.access(this.rootDir);
    return true;
  }
}
