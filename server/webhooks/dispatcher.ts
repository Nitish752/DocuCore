import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { DatabaseContext } from '../db/client.ts';
import { ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';

function isPrivateOrBlockedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  const cleanIp = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (net.isIPv4(cleanIp)) {
    const [a, b] = cleanIp.split('.').map(Number);
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }

  const lower = cleanIp.toLowerCase();
  if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  return false;
}

export async function assertSafeWebhookUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError('Invalid webhook URL');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError('Webhook URL must use http or https protocol');
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new ForbiddenError('Webhook URL cannot target localhost or internal hostnames');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new ForbiddenError('Webhook URL targets a restricted or private IP address');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) {
      throw new ValidationError('Webhook hostname did not resolve');
    }
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        throw new ForbiddenError('Webhook hostname resolves to a restricted private/metadata IP');
      }
    }
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof ValidationError) {
      throw err;
    }
    // In offline/hermetic environments where public DNS is disabled, block known private patterns cleanly
    throw new ValidationError('Unable to verify public DNS resolution for webhook URL');
  }

  return parsed;
}

export function signWebhookPayload(secret: string, timestampSec: number, rawBody: string): string {
  const mac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `v1=${mac}`;
}

export class WebhookDispatcher {
  private readonly db: DatabaseContext;
  private readonly logger: Logger;

  constructor(db: DatabaseContext, logger: Logger) {
    this.db = db;
    this.logger = logger;
  }

  public async emitEvent(params: {
    tenantId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    const endpoints = await this.db.withTenantContext(params.tenantId, async (txQuery) => {
      return txQuery<{
        id: string;
        url: string;
        signing_secret: string;
        subscribed_events: string[];
      }>(
        `SELECT id, url, signing_secret, subscribed_events
         FROM webhook_endpoints
         WHERE is_active = TRUE`,
      );
    });

    for (const ep of endpoints) {
      const subscribed = Array.isArray(ep.subscribed_events) ? ep.subscribed_events : [];
      if (subscribed.length > 0 && !subscribed.includes(params.eventType) && !subscribed.includes('*')) {
        continue;
      }

      const deliveryRows = await this.db.withTenantContext(params.tenantId, async (txQuery) => {
        return txQuery<{ id: string }>(
          `INSERT INTO webhook_deliveries (tenant_id, endpoint_id, event_type, payload_jsonb, status)
           VALUES ($1, $2, $3, $4::jsonb, 'PENDING')
           RETURNING id`,
          [params.tenantId, ep.id, params.eventType, JSON.stringify(params.payload)],
        );
      });

      await this.attemptDelivery({
        tenantId: params.tenantId,
        deliveryId: deliveryRows[0].id,
        url: ep.url,
        secret: ep.signing_secret,
        eventType: params.eventType,
        payload: params.payload,
      });
    }
  }

  public async attemptDelivery(params: {
    tenantId: string;
    deliveryId: string;
    url: string;
    secret: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<{ status: 'DELIVERED' | 'FAILED' | 'DLQ'; httpStatus: number | null }> {
    const rawBody = JSON.stringify({
      event: params.eventType,
      timestamp: new Date().toISOString(),
      data: params.payload,
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = signWebhookPayload(params.secret, ts, rawBody);

    let httpStatus: number | null = null;
    let delivered = false;
    let lastError: string | null = null;

    try {
      await assertSafeWebhookUrl(params.url);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(params.url, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'X-EDIP-Event': params.eventType,
            'X-EDIP-Timestamp': String(ts),
            'X-EDIP-Signature': sig,
          },
          body: rawBody,
          signal: controller.signal,
        });
        httpStatus = res.status;
        delivered = res.ok;
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Delivery error';
      this.logger.warn('Webhook delivery failed', {
        tenantId: params.tenantId,
        deliveryId: params.deliveryId,
        error: lastError,
      });
    }

    const updated = await this.db.withTenantContext(params.tenantId, async (txQuery) => {
      const current = await txQuery<{ attempt_count: number }>(
        'SELECT attempt_count FROM webhook_deliveries WHERE id = $1 LIMIT 1',
        [params.deliveryId],
      );
      const attempts = (current[0]?.attempt_count ?? 0) + 1;
      const nextStatus: 'DELIVERED' | 'FAILED' | 'DLQ' = delivered
        ? 'DELIVERED'
        : attempts >= 6
          ? 'DLQ'
          : 'FAILED';

      await txQuery(
        `UPDATE webhook_deliveries
         SET attempt_count = $1,
             http_status = $2,
             status = $3,
             last_error = $4,
             next_retry_at = CASE WHEN $3::text = 'FAILED' THEN NOW() + INTERVAL '30 seconds' ELSE NULL END
         WHERE id = $5`,
        [attempts, httpStatus, nextStatus, lastError, params.deliveryId],
      );
      return nextStatus;
    });

    return { status: updated, httpStatus };
  }

  public async replayDelivery(tenantId: string, deliveryId: string) {
    const rows = await this.db.withTenantContext(tenantId, async (txQuery) => {
      return txQuery<{
        id: string;
        endpoint_id: string;
        event_type: string;
        payload_jsonb: Record<string, unknown>;
        url: string;
        signing_secret: string;
      }>(
        `SELECT d.id, d.endpoint_id, d.event_type, d.payload_jsonb, e.url, e.signing_secret
         FROM webhook_deliveries d
         JOIN webhook_endpoints e ON e.id = d.endpoint_id
         WHERE d.id = $1 LIMIT 1`,
        [deliveryId],
      );
    });
    if (rows.length === 0) {
      throw new NotFoundError('Webhook delivery record not found');
    }
    const row = rows[0];
    return this.attemptDelivery({
      tenantId,
      deliveryId: row.id,
      url: row.url,
      secret: row.signing_secret,
      eventType: row.event_type,
      payload: row.payload_jsonb,
    });
  }
}
