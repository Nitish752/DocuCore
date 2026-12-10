import { CANONICAL_DOC_TYPE_SEEDS } from '../../shared/canonical-schemas.ts';
import type { TenantQueryFn } from './client.ts';

export async function seedDefaultTenantSchemas(
  txQuery: TenantQueryFn,
  tenantId: string,
): Promise<void> {
  for (const seed of CANONICAL_DOC_TYPE_SEEDS) {
    const existingTypes = await txQuery<{ id: string }>(
      `SELECT id FROM document_types WHERE tenant_id = $1 AND key = $2 LIMIT 1`,
      [tenantId, seed.key],
    );

    let docTypeId: string;
    if (existingTypes.length > 0) {
      docTypeId = existingTypes[0].id;
    } else {
      const insertedType = await txQuery<{ id: string }>(
        `INSERT INTO document_types (
           tenant_id, key, display_name, auto_approve_min_confidence, mandatory_review_amount_threshold
         ) VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [
          tenantId,
          seed.key,
          seed.displayName,
          seed.autoApproveMinConfidence,
          seed.mandatoryReviewAmountThreshold,
        ],
      );
      docTypeId = insertedType[0].id;
    }

    const existingSchema = await txQuery<{ id: string }>(
      `SELECT id FROM extraction_schemas
       WHERE tenant_id = $1 AND document_type_id = $2 AND version = $3 LIMIT 1`,
      [tenantId, docTypeId, seed.schemaVersion],
    );

    if (existingSchema.length === 0) {
      await txQuery(
        `INSERT INTO extraction_schemas (
           tenant_id, document_type_id, version, json_schema, is_published, is_immutable, published_at
         ) VALUES ($1, $2, $3, $4::jsonb, TRUE, TRUE, NOW())`,
        [tenantId, docTypeId, seed.schemaVersion, JSON.stringify(seed.jsonSchema)],
      );
    }
  }
}
