import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RBAC_ROLES, type RbacRole } from '../../shared/types.ts';
import type { WorkspaceId } from '../../shared/workspaces.ts';
import {
  addOrgMember,
  createApiKey,
  createSchemaVersion,
  createWebhookEndpoint,
  getUsageAnalytics,
  listApiKeys,
  listAuditLogs,
  listDocumentTypes,
  listMembers,
  listSchemas,
  listWebhooks,
  publishSchemaVersion,
  replayWebhookDelivery,
  revokeApiKey,
  runRetentionPurge,
  updateDocumentType,
  updateMemberRole,
  updateOrgSettings,
  type AuthSessionResponse,
} from '../lib/api.ts';
import { Button } from '../components/ui/Button.tsx';
import { DataTable } from '../components/ui/DataTable.tsx';
import { ErrorBanner } from '../components/ui/States.tsx';
import { StatusLabel } from '../components/ui/StatusLabel.tsx';

export function AdminAndOpsWorkspace({
  workspaceId,
  session,
}: {
  workspaceId: WorkspaceId;
  session: AuthSessionResponse;
}) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Schemas & Doc Types
  const [schemas, setSchemas] = useState<Awaited<ReturnType<typeof listSchemas>>['schemas']>([]);
  const [docTypes, setDocTypes] = useState<Awaited<ReturnType<typeof listDocumentTypes>>['documentTypes']>([]);
  const [newSchemaVersion, setNewSchemaVersion] = useState('1.1.0');
  const [newSchemaDocTypeId, setNewSchemaDocTypeId] = useState('');

  // Members
  const [members, setMembers] = useState<Awaited<ReturnType<typeof listMembers>>['members']>([]);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberPassword, setMemberPassword] = useState('');
  const [memberRole, setMemberRole] = useState<RbacRole>('REVIEWER');

  // API keys & Webhooks
  const [apiKeys, setApiKeys] = useState<Awaited<ReturnType<typeof listApiKeys>>['apiKeys']>([]);
  const [keyName, setKeyName] = useState('');
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [webhooks, setWebhooks] = useState<Awaited<ReturnType<typeof listWebhooks>> | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [createdWhSecret, setCreatedWhSecret] = useState<string | null>(null);

  // Usage, Audit, Settings
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof getUsageAnalytics>> | null>(null);
  const [auditLogs, setAuditLogs] = useState<Awaited<ReturnType<typeof listAuditLogs>>['logs']>([]);
  const [retentionDays, setRetentionDays] = useState(session.organization.retentionDaysDefault);
  const [stpEnabled, setStpEnabled] = useState(session.organization.settings.stpEnabled !== false);
  const [maskPii, setMaskPii] = useState(session.organization.settings.maskSensitivePaymentFields !== false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      if (workspaceId === 'schemas' || workspaceId === 'document-types') {
        const [sRes, dtRes] = await Promise.all([listSchemas(), listDocumentTypes()]);
        setSchemas(sRes.schemas);
        setDocTypes(dtRes.documentTypes);
        if (!newSchemaDocTypeId && dtRes.documentTypes[0]) {
          setNewSchemaDocTypeId(dtRes.documentTypes[0].id);
        }
      } else if (workspaceId === 'users-orgs') {
        const res = await listMembers();
        setMembers(res.members);
      } else if (workspaceId === 'api-integrations') {
        const [kRes, wRes] = await Promise.all([listApiKeys(), listWebhooks()]);
        setApiKeys(kRes.apiKeys);
        setWebhooks(wRes);
      } else if (workspaceId === 'usage-analytics') {
        setUsage(await getUsageAnalytics());
      } else if (workspaceId === 'audit-history') {
        const res = await listAuditLogs();
        setAuditLogs(res.logs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace data');
    }
  }, [workspaceId, newSchemaDocTypeId]);

  useEffect(() => {
    setNotice(null);
    void loadData();
  }, [loadData]);

  if (workspaceId === 'schemas') {
    const handleCreateSchema = async (e: FormEvent) => {
      e.preventDefault();
      setError(null);
      try {
        await createSchemaVersion({
          documentTypeId: newSchemaDocTypeId,
          version: newSchemaVersion,
          jsonSchema: { type: 'object', properties: { total_amount: { type: 'string' } } },
        });
        setNotice(`Draft schema v${newSchemaVersion} created.`);
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to create schema');
      }
    };

    return (
      <div className="space-y-4">
        {error ? <ErrorBanner title="Schema Error" message={error} /> : null}
        {notice ? <div className="p-3 bg-green-50 border border-green-200 rounded text-xs text-green-900">{notice}</div> : null}

        <form onSubmit={handleCreateSchema} className="border border-slate-200 rounded-md bg-white p-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Document Type</label>
            <select
              value={newSchemaDocTypeId}
              onChange={(e) => setNewSchemaDocTypeId(e.target.value)}
              className="min-h-[36px] px-3 py-1.5 text-xs border border-slate-200 rounded bg-white"
            >
              {docTypes.map((dt) => (
                <option key={dt.id} value={dt.id}>
                  {dt.display_name} ({dt.key})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">SemVer Version</label>
            <input
              type="text"
              value={newSchemaVersion}
              onChange={(e) => setNewSchemaVersion(e.target.value)}
              className="min-h-[36px] px-3 py-1.5 text-xs font-mono border border-slate-200 rounded bg-white"
            />
          </div>
          <Button type="submit" size="sm" variant="primary">Create Draft Version</Button>
        </form>

        <DataTable
          rows={schemas}
          rowKey={(s) => s.id}
          columns={[
            { key: 'type', header: 'Document Type', render: (s) => <span className="font-medium">{s.document_type_name}</span> },
            { key: 'ver', header: 'Version', render: (s) => <span className="font-mono text-xs">{s.version}</span> },
            {
              key: 'pub',
              header: 'State',
              render: (s) => (
                <StatusLabel
                  tone={s.is_published ? 'success' : 'warning'}
                  label={s.is_published ? 'Published (Immutable)' : 'Draft'}
                />
              ),
            },
            {
              key: 'action',
              header: 'Action',
              align: 'right',
              render: (s) =>
                !s.is_published ? (
                  <Button size="sm" variant="secondary" onClick={() => publishSchemaVersion(s.id).then(loadData)}>
                    Publish
                  </Button>
                ) : (
                  <span className="text-xs text-slate-400">Locked</span>
                ),
            },
          ]}
        />
      </div>
    );
  }

  if (workspaceId === 'document-types') {
    return (
      <div className="space-y-4">
        {error ? <ErrorBanner title="Document Type Error" message={error} /> : null}
        <DataTable
          rows={docTypes}
          rowKey={(dt) => dt.id}
          columns={[
            { key: 'key', header: 'Key', render: (dt) => <span className="font-mono text-xs">{dt.key}</span> },
            { key: 'name', header: 'Display Name', render: (dt) => <span>{dt.display_name}</span> },
            {
              key: 'conf',
              header: 'STP Min Confidence',
              align: 'right',
              render: (dt) => <span>{dt.auto_approve_min_confidence}</span>,
            },
            {
              key: 'amt',
              header: 'Mandatory Review >=',
              align: 'right',
              render: (dt) => <span>{dt.mandatory_review_amount_threshold}</span>,
            },
            {
              key: 'active',
              header: 'Status',
              render: (dt) => (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => updateDocumentType(dt.id, { isActive: !dt.is_active }).then(loadData)}
                >
                  <StatusLabel tone={dt.is_active ? 'success' : 'neutral'} label={dt.is_active ? 'Active' : 'Paused'} />
                </Button>
              ),
            },
          ]}
        />
      </div>
    );
  }

  if (workspaceId === 'users-orgs') {
    const handleAddMember = async (e: FormEvent) => {
      e.preventDefault();
      setError(null);
      try {
        await addOrgMember({ email: memberEmail, fullName: memberName, password: memberPassword, role: memberRole });
        setMemberEmail('');
        setMemberName('');
        setMemberPassword('');
        setNotice('Member added with RBAC assignment.');
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to add member');
      }
    };

    return (
      <div className="space-y-4">
        {error ? <ErrorBanner title="Membership Error" message={error} /> : null}
        {notice ? <div className="p-3 bg-green-50 border border-green-200 rounded text-xs text-green-900">{notice}</div> : null}

        <form onSubmit={handleAddMember} className="border border-slate-200 rounded-md bg-white p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input required value={memberName} onChange={(e) => setMemberName(e.target.value)} className="w-full min-h-[36px] px-2.5 text-xs border border-slate-200 rounded" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input required type="email" value={memberEmail} onChange={(e) => setMemberEmail(e.target.value)} className="w-full min-h-[36px] px-2.5 text-xs border border-slate-200 rounded" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Temp Password</label>
            <input required minLength={8} type="password" value={memberPassword} onChange={(e) => setMemberPassword(e.target.value)} className="w-full min-h-[36px] px-2.5 text-xs border border-slate-200 rounded" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
            <select value={memberRole} onChange={(e) => setMemberRole(e.target.value as RbacRole)} className="w-full min-h-[36px] px-2.5 text-xs border border-slate-200 rounded bg-white">
              {RBAC_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <Button type="submit" size="sm" variant="primary">Add Member</Button>
        </form>

        <DataTable
          rows={members}
          rowKey={(m) => m.id}
          columns={[
            { key: 'name', header: 'Name', render: (m) => <span className="font-medium">{m.full_name}</span> },
            { key: 'email', header: 'Email', render: (m) => <span className="font-mono text-xs">{m.email}</span> },
            {
              key: 'role',
              header: 'Role',
              render: (m) => (
                <select
                  aria-label={`Role for ${m.email}`}
                  value={m.role}
                  disabled={session.user.role !== 'OWNER'}
                  onChange={(e) => updateMemberRole(m.id, e.target.value as RbacRole).then(loadData).catch((err) => setError(err.message))}
                  className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                >
                  {RBAC_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              ),
            },
            {
              key: 'joined',
              header: 'Joined',
              align: 'right',
              render: (m) => <span className="text-xs text-slate-500">{new Date(m.created_at).toLocaleDateString()}</span>,
            },
          ]}
        />
      </div>
    );
  }

  if (workspaceId === 'api-integrations') {
    const handleCreateKey = async (e: FormEvent) => {
      e.preventDefault();
      setError(null);
      try {
        const res = await createApiKey(keyName, ['documents:read', 'documents:write', 'exports:read']);
        setCreatedRawKey(res.rawKey);
        setKeyName('');
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to create API key');
      }
    };

    const handleCreateWebhook = async (e: FormEvent) => {
      e.preventDefault();
      setError(null);
      try {
        const res = await createWebhookEndpoint(webhookUrl, ['document.processed', 'document.approved', 'batch.completed']);
        setCreatedWhSecret(res.signingSecret);
        setWebhookUrl('');
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to create webhook');
      }
    };

    return (
      <div className="space-y-6">
        {error ? <ErrorBanner title="API / Webhook Error" message={error} /> : null}
        {createdRawKey ? (
          <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs font-mono text-blue-900">
            API Key Created (copy now, shown once): <strong>{createdRawKey}</strong>
          </div>
        ) : null}
        {createdWhSecret ? (
          <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs font-mono text-blue-900">
            Webhook HMAC Signing Secret: <strong>{createdWhSecret}</strong>
          </div>
        ) : null}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Scoped Service API Keys</h3>
          <form onSubmit={handleCreateKey} className="flex gap-2">
            <input required placeholder="Integration Key Name (e.g. ERP Sync)" value={keyName} onChange={(e) => setKeyName(e.target.value)} className="flex-1 max-w-sm min-h-[36px] px-3 text-xs border border-slate-200 rounded bg-white" />
            <Button type="submit" size="sm" variant="primary">Generate API Key</Button>
          </form>
          <DataTable
            rows={apiKeys}
            rowKey={(k) => k.id}
            columns={[
              { key: 'name', header: 'Name', render: (k) => <span>{k.name}</span> },
              { key: 'prefix', header: 'Key Prefix', render: (k) => <span className="font-mono text-xs">{k.key_prefix}...</span> },
              { key: 'status', header: 'Status', render: (k) => <StatusLabel tone={k.revoked_at ? 'error' : 'success'} label={k.revoked_at ? 'Revoked' : 'Active'} /> },
              {
                key: 'act',
                header: 'Action',
                align: 'right',
                render: (k) => !k.revoked_at ? <Button size="sm" variant="danger" onClick={() => revokeApiKey(k.id).then(loadData)}>Revoke</Button> : <span className="text-xs text-slate-400">—</span>,
              },
            ]}
          />
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">HMAC-Signed Webhook Endpoints & Deliveries</h3>
          <form onSubmit={handleCreateWebhook} className="flex gap-2">
            <input required type="url" placeholder="https://api.example.com/webhooks/edip" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} className="flex-1 max-w-md min-h-[36px] px-3 text-xs border border-slate-200 rounded bg-white" />
            <Button type="submit" size="sm" variant="primary">Register Endpoint</Button>
          </form>
          <DataTable
            rows={webhooks?.deliveries ?? []}
            rowKey={(d) => d.id}
            emptyTitle="No webhook deliveries yet"
            emptyDescription="Processed and approved document events dispatch signed payloads here."
            columns={[
              { key: 'evt', header: 'Event', render: (d) => <span className="font-mono text-xs">{d.event_type}</span> },
              { key: 'st', header: 'Status', render: (d) => <StatusLabel tone={d.status === 'DELIVERED' ? 'success' : 'error'} label={d.status} /> },
              { key: 'code', header: 'HTTP', align: 'right', render: (d) => <span>{d.http_status ?? '—'}</span> },
              {
                key: 'act',
                header: 'Replay',
                align: 'right',
                render: (d) => <Button size="sm" variant="secondary" onClick={() => replayWebhookDelivery(d.id).then(loadData)}>Replay</Button>,
              },
            ]}
          />
        </section>

        <div className="border border-slate-200 rounded-md bg-white p-4 text-xs text-slate-600">
          ERP Connectors (SAP, NetSuite, QuickBooks): Interface adapters remain deferred per approved MVP boundary; use REST API v1 and signed webhooks above.
        </div>
      </div>
    );
  }

  if (workspaceId === 'usage-analytics') {
    const currentMonth = usage?.ledger[0];
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="border border-slate-200 rounded-md bg-white p-4">
            <p className="text-xs text-slate-500">Documents Ingested (Month)</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums">{currentMonth?.documents_ingested ?? 0}</p>
          </div>
          <div className="border border-slate-200 rounded-md bg-white p-4">
            <p className="text-xs text-slate-500">Pages Processed / Quota</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums">
              {currentMonth?.pages_ingested ?? 0} / {session.organization.monthlyPageQuota}
            </p>
          </div>
          <div className="border border-slate-200 rounded-md bg-white p-4">
            <p className="text-xs text-slate-500">Human Field Corrections</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums">{usage?.correctionCount ?? 0}</p>
          </div>
          <div className="border border-slate-200 rounded-md bg-white p-4">
            <p className="text-xs text-slate-500">Measured Avg Stage Latency</p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums">{usage?.avgStageDurationMs ?? 0} ms</p>
          </div>
        </div>

        <DataTable
          rows={usage?.ledger ?? []}
          rowKey={(l) => l.period_month}
          columns={[
            { key: 'mo', header: 'Month', render: (l) => <span className="font-mono text-xs">{l.period_month}</span> },
            { key: 'docs', header: 'Documents', align: 'right', render: (l) => <span>{l.documents_ingested}</span> },
            { key: 'pages', header: 'Pages', align: 'right', render: (l) => <span>{l.pages_ingested}</span> },
            { key: 'tok', header: 'AI Tokens (In+Out)', align: 'right', render: (l) => <span>{l.llm_tokens_in + l.llm_tokens_out}</span> },
            { key: 'cost', header: 'Est. AI Cost (USD)', align: 'right', render: (l) => <span>${Number(l.estimated_ai_cost_usd).toFixed(4)}</span> },
          ]}
        />
      </div>
    );
  }

  if (workspaceId === 'audit-history') {
    return (
      <div className="space-y-4">
        {error ? <ErrorBanner title="Audit Log Error" message={error} /> : null}
        <DataTable
          rows={auditLogs}
          rowKey={(l) => String(l.id)}
          columns={[
            { key: 'ts', header: 'Timestamp', render: (l) => <span className="font-mono text-xs">{new Date(l.created_at).toLocaleString()}</span> },
            { key: 'act', header: 'Action', render: (l) => <span className="font-mono text-xs font-medium">{l.action}</span> },
            { key: 'actor', header: 'Actor', render: (l) => <span className="font-mono text-xs">{l.actor_type}</span> },
            { key: 'res', header: 'Resource', render: (l) => <span className="font-mono text-xs">{l.resource_type}</span> },
          ]}
        />
      </div>
    );
  }

  // System Settings
  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await updateOrgSettings({
        retentionDaysDefault: retentionDays,
        stpEnabled,
        maskSensitivePaymentFields: maskPii,
      });
      setNotice('Organization governance settings updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings');
    }
  };

  return (
    <div className="space-y-4 max-w-2xl">
      {error ? <ErrorBanner title="Settings Error" message={error} /> : null}
      {notice ? <div className="p-3 bg-green-50 border border-green-200 rounded text-xs text-green-900">{notice}</div> : null}

      <form onSubmit={handleSaveSettings} className="border border-slate-200 rounded-md bg-white p-5 space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Default Document Retention (days, 0–3650)
          </label>
          <input
            type="number"
            min={0}
            max={3650}
            value={retentionDays}
            onChange={(e) => setRetentionDays(Number(e.target.value))}
            className="w-40 min-h-[36px] px-3 text-xs font-mono border border-slate-200 rounded bg-white"
          />
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={stpEnabled} onChange={(e) => setStpEnabled(e.target.checked)} />
          <span>Enable Straight-Through Auto-Approval when calibrated confidence & deterministic rules pass</span>
        </label>

        <label className="flex items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={maskPii} onChange={(e) => setMaskPii(e.target.checked)} />
          <span>Mask sensitive payment fields for Viewer and Analyst roles</span>
        </label>

        <div className="flex items-center gap-3 pt-2">
          <Button type="submit" size="sm" variant="primary">Save Governance Settings</Button>
          <Button
            type="button"
            size="sm"
            variant="danger"
            onClick={() =>
              runRetentionPurge()
                .then((r) => setNotice(`Purged ${r.purgedCount} deleted/expired document(s).`))
                .catch((err) => setError(err.message))
            }
          >
            Run Retention Purge Now
          </Button>
        </div>
      </form>
    </div>
  );
}
