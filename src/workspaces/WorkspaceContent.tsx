import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { SystemHealthResponse } from '../../shared/types.ts';
import { WORKSPACES, type WorkspaceId, type WorkspaceMeta } from '../../shared/workspaces.ts';
import {
  cancelJob,
  downloadBatchExport,
  getUsageAnalytics,
  listBatches,
  listDocuments,
  listJobs,
  retryJob,
  uploadBatchDocuments,
  uploadSingleDocument,
  type AuthSessionResponse,
  type DocumentListItem,
} from '../lib/api.ts';
import { Button } from '../components/ui/Button.tsx';
import { DataTable } from '../components/ui/DataTable.tsx';
import { ErrorBanner } from '../components/ui/States.tsx';
import { StatusLabel } from '../components/ui/StatusLabel.tsx';
import { AdminAndOpsWorkspace } from './AdminAndOps.tsx';
import { ReviewAndViewerWorkspace } from './ReviewAndViewer.tsx';

interface WorkspaceContentProps {
  workspace: WorkspaceMeta;
  session: AuthSessionResponse;
  health: SystemHealthResponse | null;
  healthLoading: boolean;
  healthError: string | null;
  selectedDocId: string | null;
  onSelectDoc: (id: string, navigateTo?: WorkspaceId) => void;
  onRefreshHealth: () => void;
  onNavigate: (id: WorkspaceId) => void;
}

export function WorkspaceContent({
  workspace,
  session,
  health,
  healthLoading,
  healthError,
  selectedDocId,
  onSelectDoc,
  onRefreshHealth,
  onNavigate,
}: WorkspaceContentProps) {
  const [docs, setDocs] = useState<DocumentListItem[]>([]);
  const [jobs, setJobs] = useState<Awaited<ReturnType<typeof listJobs>>['jobs']>([]);
  const [batches, setBatches] = useState<Awaited<ReturnType<typeof listBatches>>['batches']>([]);
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof getUsageAnalytics>> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters & Upload state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [docTypeHint, setDocTypeHint] = useState('');
  const [extractionMode, setExtractionMode] = useState<'auto' | 'deterministic' | 'gemini'>('auto');
  const [uploadStatusMsg, setUploadStatusMsg] = useState<string | null>(null);
  const [batchName, setBatchName] = useState('');

  const loadWorkspace = useCallback(async () => {
    setError(null);
    if (workspace.id === 'dashboard') {
      setLoading(true);
      try {
        const [uRes, dRes] = await Promise.all([getUsageAnalytics(), listDocuments()]);
        setUsage(uRes);
        setDocs(dRes.documents);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load dashboard metrics');
      } finally {
        setLoading(false);
      }
    } else if (workspace.id === 'library') {
      setLoading(true);
      try {
        const res = await listDocuments({
          q: searchQuery || undefined,
          reviewStatus: statusFilter || undefined,
        });
        setDocs(res.documents);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load document library');
      } finally {
        setLoading(false);
      }
    } else if (workspace.id === 'monitor') {
      setLoading(true);
      try {
        const res = await listJobs();
        setJobs(res.jobs);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load job queue');
      } finally {
        setLoading(false);
      }
    } else if (workspace.id === 'batches') {
      setLoading(true);
      try {
        const res = await listBatches();
        setBatches(res.batches);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load batches');
      } finally {
        setLoading(false);
      }
    }
  }, [workspace.id, searchQuery, statusFilter]);

  useEffect(() => {
    setUploadStatusMsg(null);
    void loadWorkspace();
  }, [loadWorkspace]);

  if (
    workspace.id === 'document-detail' ||
    workspace.id === 'extraction-results' ||
    workspace.id === 'side-by-side' ||
    workspace.id === 'human-review' ||
    workspace.id === 'validation-results'
  ) {
    return (
      <ReviewAndViewerWorkspace
        workspaceId={workspace.id}
        selectedDocId={selectedDocId}
        onSelectDoc={(id) => onSelectDoc(id)}
        onNavigate={onNavigate}
      />
    );
  }

  if (
    workspace.id === 'schemas' ||
    workspace.id === 'document-types' ||
    workspace.id === 'api-integrations' ||
    workspace.id === 'users-orgs' ||
    workspace.id === 'usage-analytics' ||
    workspace.id === 'audit-history' ||
    workspace.id === 'settings'
  ) {
    return <AdminAndOpsWorkspace workspaceId={workspace.id} session={session} />;
  }

  if (workspace.id === 'dashboard') {
    const ledger = usage?.ledger[0];
    const pendingReviewCount = usage?.statusCounts
      .filter((s) => s.review_status === 'NEEDS_REVIEW' || s.review_status === 'MANDATORY_REVIEW')
      .reduce((acc, s) => acc + Number(s.count), 0) ?? 0;
    const approvedCount = usage?.statusCounts
      .filter((s) => s.review_status === 'AUTO_APPROVED' || s.review_status === 'APPROVED')
      .reduce((acc, s) => acc + Number(s.count), 0) ?? 0;

    return (
      <div className="space-y-6">
        {healthError ? (
          <ErrorBanner title="Health endpoint unreachable" message={healthError} onRetry={onRefreshHealth} />
        ) : null}
        {error ? <ErrorBanner title="Dashboard Error" message={error} onRetry={loadWorkspace} /> : null}

        <section>
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-base font-semibold text-slate-900">Operational Overview ({session.organization.name})</h2>
            <span className="text-xs font-mono text-slate-500">
              {health ? `${health.database.engine.toUpperCase()} · FORCE RLS ${health.database.rlsSupported ? 'Active' : 'Off'}` : 'Checking...'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="border border-slate-200 rounded-md bg-white p-4">
              <p className="text-xs text-slate-500">Documents Processed</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                {ledger?.documents_ingested ?? docs.length}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {ledger?.pages_ingested ?? 0} page(s) this month
              </p>
            </div>
            <div className="border border-slate-200 rounded-md bg-white p-4">
              <p className="text-xs text-slate-500">Pending Human Review</p>
              <p className="mt-1 text-2xl font-semibold text-amber-700 font-mono tabular-nums">
                {pendingReviewCount}
              </p>
              <button type="button" onClick={() => onNavigate('human-review')} className="mt-1 text-xs text-blue-700 hover:underline">
                Open Review Queue
              </button>
            </div>
            <div className="border border-slate-200 rounded-md bg-white p-4">
              <p className="text-xs text-slate-500">Approved & Auto-Approved</p>
              <p className="mt-1 text-2xl font-semibold text-green-700 font-mono tabular-nums">
                {approvedCount}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {usage?.correctionCount ?? 0} human field edits logged
              </p>
            </div>
            <div className="border border-slate-200 rounded-md bg-white p-4">
              <p className="text-xs text-slate-500">System Health</p>
              <p className="mt-1 text-lg font-semibold text-slate-900 font-mono">
                {healthLoading ? 'Checking...' : health?.status === 'healthy' ? 'Healthy' : 'Degraded'}
              </p>
              <div className="mt-2">
                <StatusLabel
                  tone={health?.database.rlsSupported ? 'success' : 'warning'}
                  label={`${WORKSPACES.length} Workspaces Active`}
                />
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Recent Documents</h2>
            <Button size="sm" variant="primary" onClick={() => onNavigate('upload')}>
              Upload Document
            </Button>
          </div>
          <DataTable
            loading={loading}
            rows={docs.slice(0, 10)}
            rowKey={(d) => d.id}
            emptyTitle="No documents ingested yet"
            emptyDescription="Upload a digital or scanned invoice, receipt, or purchase order to execute the full OCR, extraction, validation, and review pipeline."
            emptyActionLabel="Upload First Document"
            onEmptyAction={() => onNavigate('upload')}
            columns={[
              {
                key: 'file',
                header: 'Filename',
                render: (d) => (
                  <button
                    type="button"
                    onClick={() => onSelectDoc(d.id, 'side-by-side')}
                    className="font-medium text-blue-700 hover:underline text-left"
                  >
                    {d.original_filename}
                  </button>
                ),
              },
              { key: 'type', header: 'Type', render: (d) => <span className="font-mono text-xs">{d.classification_type}</span> },
              {
                key: 'review',
                header: 'Review Status',
                render: (d) => (
                  <StatusLabel
                    tone={
                      d.review_status === 'AUTO_APPROVED' || d.review_status === 'APPROVED'
                        ? 'success'
                        : d.review_status === 'MANDATORY_REVIEW' || d.review_status === 'REJECTED'
                          ? 'error'
                          : 'warning'
                    }
                    label={d.review_status}
                  />
                ),
              },
              {
                key: 'conf',
                header: 'Confidence',
                align: 'right',
                render: (d) => <span>{d.overall_confidence ? `${(Number(d.overall_confidence) * 100).toFixed(1)}%` : '—'}</span>,
              },
            ]}
          />
        </section>
      </div>
    );
  }

  if (workspace.id === 'upload') {
    const handleUploadSubmit = async (e: FormEvent) => {
      e.preventDefault();
      if (uploadFiles.length === 0) return;
      setLoading(true);
      setError(null);
      setUploadStatusMsg(null);
      try {
        if (uploadFiles.length === 1) {
          const res = await uploadSingleDocument({
            file: uploadFiles[0],
            docTypeHint: docTypeHint || undefined,
            extractionMode,
          });
          const docId = String(res.documentId);
          setUploadStatusMsg(`Processed document ${uploadFiles[0].name} successfully.`);
          onSelectDoc(docId, 'side-by-side');
        } else {
          const res = await uploadBatchDocuments({
            files: uploadFiles,
            name: batchName || `Upload ${new Date().toLocaleTimeString()}`,
            extractionMode,
          });
          setUploadStatusMsg(`Batch processed: ${res.completedCount} completed, ${res.failedCount} failed.`);
          onNavigate('batches');
        }
        setUploadFiles([]);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setLoading(false);
      }
    };

    return (
      <div className="max-w-2xl space-y-4">
        {error ? <ErrorBanner title="Ingestion Rejected" message={error} /> : null}
        {uploadStatusMsg ? <div className="p-3 bg-green-50 border border-green-200 rounded text-xs text-green-900">{uploadStatusMsg}</div> : null}

        <form onSubmit={handleUploadSubmit} className="border border-slate-200 rounded-md bg-white p-6 space-y-4">
          <div>
            <label htmlFor="doc-file-input" className="block text-sm font-medium text-slate-900 mb-1">
              Select PDF or Image Files (PDF, PNG, JPEG, TIFF, WEBP · Max 25 MB)
            </label>
            <input
              id="doc-file-input"
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.webp"
              onChange={(e) => setUploadFiles(Array.from(e.target.files ?? []))}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-md file:border file:border-slate-200 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-900 hover:file:bg-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Document Type Hint</label>
              <select
                value={docTypeHint}
                onChange={(e) => setDocTypeHint(e.target.value)}
                className="w-full min-h-[38px] px-3 text-xs border border-slate-200 rounded bg-white"
              >
                <option value="">Auto-classify</option>
                <option value="invoice">Invoice</option>
                <option value="receipt">Receipt</option>
                <option value="purchase_order">Purchase Order</option>
                <option value="contract">Contract (Baseline)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Extraction Engine</label>
              <select
                value={extractionMode}
                onChange={(e) => setExtractionMode(e.target.value as 'auto' | 'deterministic' | 'gemini')}
                className="w-full min-h-[38px] px-3 text-xs border border-slate-200 rounded bg-white"
              >
                <option value="auto">Auto (Gemini when keyed, else Layout)</option>
                <option value="deterministic">Deterministic Layout Extractor</option>
                <option value="gemini">Gemini 4 Hydrogen (Requires Key)</option>
              </select>
            </div>
          </div>

          {uploadFiles.length > 1 ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Batch Name</label>
              <input
                type="text"
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
                placeholder="October AP Invoices"
                className="w-full min-h-[38px] px-3 text-xs border border-slate-200 rounded bg-white"
              />
            </div>
          ) : null}

          <Button type="submit" variant="primary" disabled={loading || uploadFiles.length === 0}>
            {loading ? 'Ingesting & Validating...' : `Process ${uploadFiles.length || ''} File(s)`}
          </Button>
        </form>
      </div>
    );
  }

  if (workspace.id === 'library') {
    return (
      <div className="space-y-4">
        {error ? <ErrorBanner title="Library Error" message={error} onRetry={loadWorkspace} /> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search filename, OCR text, or extracted JSON..."
              aria-label="Search documents"
              className="w-72 min-h-[36px] px-3 text-xs bg-white border border-slate-200 rounded-md"
            />
            <select
              aria-label="Filter by review status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[36px] px-3 text-xs bg-white border border-slate-200 rounded-md"
            >
              <option value="">All Statuses</option>
              <option value="AUTO_APPROVED">Auto-Approved</option>
              <option value="NEEDS_REVIEW">Needs Review</option>
              <option value="MANDATORY_REVIEW">Mandatory Review</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
          <Button size="sm" variant="primary" onClick={() => onNavigate('upload')}>Upload Document</Button>
        </div>

        <DataTable
          loading={loading}
          rows={docs}
          rowKey={(d) => d.id}
          emptyTitle="No matching documents"
          emptyDescription="Upload documents or clear your search filter."
          emptyActionLabel="Upload Document"
          onEmptyAction={() => onNavigate('upload')}
          columns={[
            {
              key: 'name',
              header: 'Document',
              render: (d) => (
                <button type="button" onClick={() => onSelectDoc(d.id, 'side-by-side')} className="font-medium text-blue-700 hover:underline text-left">
                  {d.original_filename}
                </button>
              ),
            },
            { key: 'type', header: 'Type', render: (d) => <span className="font-mono text-xs">{d.classification_type}</span> },
            {
              key: 'val',
              header: 'Validation',
              render: (d) => (
                <StatusLabel
                  tone={d.validation_summary_status === 'FAILED' ? 'error' : d.validation_summary_status === 'PASSED_WITH_WARNINGS' ? 'warning' : 'success'}
                  label={d.validation_summary_status ?? 'PENDING'}
                />
              ),
            },
            { key: 'rev', header: 'Review', render: (d) => <span className="font-mono text-xs">{d.review_status}</span> },
            {
              key: 'tot',
              header: 'Total',
              align: 'right',
              render: (d) => {
                const p = d.structured_payload;
                return <span>{p?.total_amount ? `${p.currency ?? ''} ${p.total_amount}` : '—'}</span>;
              },
            },
          ]}
        />
      </div>
    );
  }

  if (workspace.id === 'monitor') {
    return (
      <div className="space-y-4">
        {error ? <ErrorBanner title="Monitor Error" message={error} onRetry={loadWorkspace} /> : null}
        <DataTable
          loading={loading}
          rows={jobs}
          rowKey={(j) => j.id}
          emptyTitle="No processing jobs yet"
          emptyDescription="Upload a document to monitor stage execution, retries, and job durability."
          emptyActionLabel="Upload Document"
          onEmptyAction={() => onNavigate('upload')}
          columns={[
            {
              key: 'file',
              header: 'Document',
              render: (j) => (
                <button type="button" onClick={() => onSelectDoc(j.document_id, 'document-detail')} className="text-blue-700 hover:underline font-medium">
                  {j.original_filename}
                </button>
              ),
            },
            { key: 'stage', header: 'Stage', render: (j) => <span className="font-mono text-xs">{j.current_stage}</span> },
            {
              key: 'status',
              header: 'Status',
              render: (j) => (
                <StatusLabel
                  tone={j.status === 'COMPLETED' ? 'success' : j.status === 'FAILED' ? 'error' : 'warning'}
                  label={j.status}
                />
              ),
            },
            { key: 'att', header: 'Attempts', align: 'right', render: (j) => <span>{j.attempt_count}</span> },
            {
              key: 'act',
              header: 'Actions',
              align: 'right',
              render: (j) => (
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => retryJob(j.id).then(loadWorkspace)}>Retry</Button>
                  {j.status !== 'COMPLETED' && j.status !== 'CANCELLED' ? (
                    <Button size="sm" variant="danger" onClick={() => cancelJob(j.id).then(loadWorkspace)}>Cancel</Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      </div>
    );
  }

  // Batches
  return (
    <div className="space-y-4">
      {error ? <ErrorBanner title="Batch Error" message={error} onRetry={loadWorkspace} /> : null}
      <div className="flex justify-end">
        <Button size="sm" variant="primary" onClick={() => onNavigate('upload')}>New Batch Upload</Button>
      </div>
      <DataTable
        loading={loading}
        rows={batches}
        rowKey={(b) => b.id}
        emptyTitle="No batches submitted yet"
        emptyDescription="Select multiple files in Document Upload to run a tracked batch."
        emptyActionLabel="Upload Batch"
        onEmptyAction={() => onNavigate('upload')}
        columns={[
          { key: 'name', header: 'Batch Name', render: (b) => <span className="font-medium">{b.name}</span> },
          {
            key: 'status',
            header: 'Status',
            render: (b) => (
              <StatusLabel
                tone={b.status === 'COMPLETED' ? 'success' : b.status === 'FAILED' ? 'error' : 'warning'}
                label={b.status}
              />
            ),
          },
          { key: 'counts', header: 'Completed / Total', align: 'right', render: (b) => <span>{`${b.completed_count} / ${b.total_count}`}</span> },
          {
            key: 'exp',
            header: 'Exports',
            align: 'right',
            render: (b) => (
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadBatchExport(b.id, 'csv').then((r) => {
                      const blob = new Blob([r.content], { type: 'text/csv' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = r.filename;
                      a.click();
                      URL.revokeObjectURL(url);
                    })
                  }
                >
                  CSV
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadBatchExport(b.id, 'json').then((r) => {
                      const blob = new Blob([r.content], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = r.filename;
                      a.click();
                      URL.revokeObjectURL(url);
                    })
                  }
                >
                  JSON
                </Button>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
