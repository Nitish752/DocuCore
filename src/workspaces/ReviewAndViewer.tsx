import { useCallback, useEffect, useState } from 'react';
import {
  downloadDocumentExport,
  getDocumentDetail,
  getDocumentExtraction,
  listReviewQueue,
  patchDocumentFields,
  submitReviewDecision,
} from '../lib/api.ts';
import type { WorkspaceId } from '../../shared/workspaces.ts';
import { DocumentCanvas, type CanvasFieldHighlight } from '../components/DocumentCanvas.tsx';
import { Button } from '../components/ui/Button.tsx';
import { DataTable, SplitPane } from '../components/ui/DataTable.tsx';
import { EmptyState, ErrorBanner, SkeletonRows } from '../components/ui/States.tsx';
import { StatusLabel } from '../components/ui/StatusLabel.tsx';

function triggerDownload(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReviewAndViewerWorkspace({
  workspaceId,
  selectedDocId,
  onSelectDoc,
  onNavigate,
}: {
  workspaceId: WorkspaceId;
  selectedDocId: string | null;
  onSelectDoc: (id: string) => void;
  onNavigate: (id: WorkspaceId) => void;
}) {
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof getDocumentDetail>> | null>(null);
  const [extraction, setExtraction] = useState<Awaited<ReturnType<typeof getDocumentExtraction>> | null>(null);
  const [queue, setQueue] = useState<Awaited<ReturnType<typeof listReviewQueue>>['tasks']>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);
  const [activeField, setActiveField] = useState<CanvasFieldHighlight | null>(null);
  const [rightTab, setRightTab] = useState<'fields' | 'validations' | 'diffs'>('fields');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [comment, setComment] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadDoc = useCallback(async (docId: string) => {
    setLoading(true);
    setError(null);
    setActionMsg(null);
    try {
      const [det, ext] = await Promise.all([
        getDocumentDetail(docId),
        getDocumentExtraction(docId).catch(() => null),
      ]);
      setDetail(det);
      setExtraction(ext);
      setActivePage(1);
      setEdits({});
      if (ext?.fields[0]) {
        const f = ext.fields[0];
        setActiveField({
          fieldPath: f.field_path,
          sourcePage: f.source_page,
          bboxNorm: f.bbox_norm,
          calibratedConfidence: Number(f.calibrated_confidence),
          validationStatus: f.validation_status,
        });
      } else {
        setActiveField(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load document');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadQueue = useCallback(async () => {
    try {
      const res = await listReviewQueue();
      setQueue(res.tasks);
    } catch {
      // Queue load errors handled via main error banner if needed
    }
  }, []);

  useEffect(() => {
    if (workspaceId === 'human-review') {
      void loadQueue();
    }
    if (selectedDocId) {
      void loadDoc(selectedDocId);
    } else {
      setDetail(null);
      setExtraction(null);
    }
  }, [workspaceId, selectedDocId, loadDoc, loadQueue]);

  const handleSaveCorrections = async () => {
    if (!selectedDocId || Object.keys(edits).length === 0) return;
    setError(null);
    try {
      await patchDocumentFields(selectedDocId, edits, comment || undefined);
      setActionMsg('Corrections saved and deterministic validation re-evaluated.');
      await loadDoc(selectedDocId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save corrections');
    }
  };

  const handleDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selectedDocId) return;
    setError(null);
    try {
      await submitReviewDecision(selectedDocId, {
        decision,
        comment: comment || undefined,
        overrideReasonCode: overrideReason || undefined,
      });
      setActionMsg(`Document marked ${decision}.`);
      await Promise.all([loadDoc(selectedDocId), loadQueue()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision submission failed');
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    if (!selectedDocId) return;
    setError(null);
    try {
      const res = await downloadDocumentExport(selectedDocId, format);
      triggerDownload(res.content, res.filename, format === 'csv' ? 'text/csv' : 'application/json');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  };

  if (workspaceId === 'human-review' && !selectedDocId) {
    return (
      <div className="space-y-4">
        <DataTable
          rows={queue}
          rowKey={(r) => r.id}
          emptyTitle="Review queue is empty"
          emptyDescription="Documents requiring verification or flagged by deterministic validation rules appear here."
          emptyActionLabel="Upload Document"
          onEmptyAction={() => onNavigate('upload')}
          columns={[
            {
              key: 'filename',
              header: 'Document',
              render: (r) => (
                <button
                  type="button"
                  onClick={() => onSelectDoc(r.document_id)}
                  className="font-medium text-blue-700 hover:underline text-left"
                >
                  {r.original_filename}
                </button>
              ),
            },
            {
              key: 'type',
              header: 'Type',
              render: (r) => <span className="font-mono text-xs">{r.classification_type}</span>,
            },
            {
              key: 'priority',
              header: 'Priority',
              render: (r) => (
                <StatusLabel
                  tone={r.priority === 'HIGH' ? 'error' : 'warning'}
                  label={r.priority === 'HIGH' ? 'Mandatory' : 'Needs Review'}
                />
              ),
            },
            {
              key: 'validation',
              header: 'Validation',
              render: (r) => (
                <StatusLabel
                  tone={
                    r.validation_summary_status === 'FAILED'
                      ? 'error'
                      : r.validation_summary_status === 'PASSED_WITH_WARNINGS'
                        ? 'warning'
                        : 'success'
                  }
                  label={r.validation_summary_status}
                />
              ),
            },
            {
              key: 'decision',
              header: 'Decision',
              align: 'right',
              render: (r) => <span className="font-mono text-xs">{r.decision}</span>,
            },
          ]}
        />
      </div>
    );
  }

  if (!selectedDocId) {
    return (
      <EmptyState
        title="No document selected"
        description="Select a processed document from the Document Library or upload a new file to inspect pages, extractions, and validation results."
        actionLabel="Open Document Library"
        onAction={() => onNavigate('library')}
      />
    );
  }

  if (loading && !detail) {
    return <SkeletonRows rows={6} columns={4} />;
  }

  if (error && !detail) {
    return <ErrorBanner title="Document Load Error" message={error} onRetry={() => loadDoc(selectedDocId)} />;
  }

  if (!detail) return null;

  if (workspaceId === 'document-detail') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 rounded-md bg-white p-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{detail.document.original_filename}</h2>
            <p className="text-xs font-mono text-slate-500 mt-0.5">
              {detail.document.classification_type} · {detail.document.page_count} page(s) ·{' '}
              {detail.document.review_status} · SHA-256 {detail.document.sha256_hash.slice(0, 12)}...
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => onNavigate('side-by-side')}>
              Open Side-by-Side Viewer
            </Button>
            <Button size="sm" variant="primary" onClick={() => onNavigate('human-review')}>
              Open in Human Review
            </Button>
          </div>
        </div>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">Pipeline Stage Execution Ledger</h3>
          <DataTable
            rows={detail.stages}
            rowKey={(s) => s.id}
            columns={[
              { key: 'stage', header: 'Stage', render: (s) => <span className="font-mono text-xs">{s.stage_name}</span> },
              {
                key: 'status',
                header: 'Status',
                render: (s) => (
                  <StatusLabel tone={s.status === 'COMPLETED' ? 'success' : 'error'} label={s.status} />
                ),
              },
              {
                key: 'provider',
                header: 'Provider / Model',
                render: (s) => <span className="font-mono text-xs">{s.model_name || s.provider_name || '—'}</span>,
              },
              {
                key: 'tokens',
                header: 'Tokens (In/Out)',
                align: 'right',
                render: (s) => <span>{`${s.tokens_in} / ${s.tokens_out}`}</span>,
              },
              {
                key: 'duration',
                header: 'Duration (ms)',
                align: 'right',
                render: (s) => <span>{s.duration_ms}</span>,
              },
            ]}
          />
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">Extracted Page Layout Text</h3>
          {detail.pages.map((p) => (
            <div key={p.id} className="border border-slate-200 rounded-md bg-white p-4">
              <p className="text-xs font-mono text-slate-500 mb-2">
                Page {p.page_number} · {p.is_digital_text ? 'Digital PDF Text' : 'Image / OCR'} · Mean OCR Conf{' '}
                {p.ocr_mean_confidence}
              </p>
              <pre className="text-xs font-mono text-slate-800 whitespace-pre-wrap overflow-x-auto">
                {p.ocr_text || '(No embedded text extracted)'}
              </pre>
            </div>
          ))}
        </section>
      </div>
    );
  }

  if (workspaceId === 'extraction-results') {
    return (
      <div className="space-y-4">
        {error ? <ErrorBanner title="Export Notice" message={error} /> : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 rounded-md bg-white p-4">
          <div className="text-xs font-mono text-slate-600">
            Schema {extraction?.run.schema_version ?? '—'} · Confidence{' '}
            {extraction?.run.overall_confidence ?? '0.0000'} · Validation{' '}
            {extraction?.run.validation_summary_status ?? 'PENDING'}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => handleExport('csv')}>
              Download CSV
            </Button>
            <Button size="sm" variant="primary" onClick={() => handleExport('json')}>
              Download JSON
            </Button>
          </div>
        </div>

        <DataTable
          rows={extraction?.fields ?? []}
          rowKey={(f) => f.id}
          columns={[
            { key: 'path', header: 'Field Path', render: (f) => <span className="font-mono text-xs">{f.field_path}</span> },
            { key: 'val', header: 'Normalized Value', render: (f) => <span className="font-mono text-xs">{f.raw_value ?? 'null'}</span> },
            { key: 'origin', header: 'Origin', render: (f) => <span className="text-xs text-slate-600">{f.value_origin}</span> },
            {
              key: 'conf',
              header: 'Calibrated Conf',
              align: 'right',
              render: (f) => <span>{(Number(f.calibrated_confidence) * 100).toFixed(1)}%</span>,
            },
            {
              key: 'page',
              header: 'Source Page',
              align: 'right',
              render: (f) => <span>{f.source_page ?? '—'}</span>,
            },
            {
              key: 'valStatus',
              header: 'Rule Status',
              render: (f) => (
                <StatusLabel
                  tone={f.validation_status === 'ERROR' ? 'error' : f.validation_status === 'WARNING' ? 'warning' : 'success'}
                  label={f.validation_status}
                />
              ),
            },
          ]}
        />
      </div>
    );
  }

  if (workspaceId === 'validation-results') {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between border border-slate-200 rounded-md bg-white p-4">
          <div>
            <p className="text-sm font-semibold text-slate-900">{detail.document.original_filename}</p>
            <p className="text-xs font-mono text-slate-500">
              Deterministic Summary: {extraction?.run.validation_summary_status ?? 'PENDING'}
            </p>
          </div>
          <Button size="sm" variant="primary" onClick={() => onNavigate('human-review')}>
            Review & Correct Fields
          </Button>
        </div>

        <DataTable
          rows={extraction?.validations ?? []}
          rowKey={(v) => v.id}
          columns={[
            { key: 'ruleId', header: 'Rule ID', render: (v) => <span className="font-mono text-xs">{v.rule_id}</span> },
            { key: 'name', header: 'Rule', render: (v) => <span className="text-sm">{v.rule_name}</span> },
            {
              key: 'status',
              header: 'Result',
              render: (v) => (
                <StatusLabel
                  tone={v.passed ? 'success' : v.severity === 'ERROR' ? 'error' : 'warning'}
                  label={v.passed ? 'Passed' : v.severity}
                />
              ),
            },
            { key: 'msg', header: 'Diagnostic Message', render: (v) => <span className="text-xs text-slate-700">{v.message}</span> },
          ]}
        />
      </div>
    );
  }

  // Side-by-Side Document Viewer & Human Review Workspace
  return (
    <div className="space-y-4">
      {workspaceId === 'human-review' && queue.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-slate-200 rounded-md bg-white px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">Review Queue:</span>
            <select
              aria-label="Select queued review task"
              value={selectedDocId}
              onChange={(e) => onSelectDoc(e.target.value)}
              className="px-2 py-1 border border-slate-200 rounded text-xs bg-white text-slate-900"
            >
              {queue.map((t) => (
                <option key={t.id} value={t.document_id}>
                  {t.original_filename} ({t.decision} · {t.priority})
                </option>
              ))}
            </select>
          </div>
          <span className="text-xs font-mono text-slate-500">
            Status: {detail.document.review_status}
          </span>
        </div>
      ) : null}

      {error ? <ErrorBanner title="Review Action Error" message={error} /> : null}
      {actionMsg ? (
        <div className="border border-green-200 bg-green-50 text-green-900 rounded-md px-4 py-2.5 text-xs font-medium">
          {actionMsg}
        </div>
      ) : null}

      <SplitPane
        leftTitle={`Document Canvas — ${detail.document.original_filename}`}
        rightTitle={`Extracted Fields & Review (${detail.document.review_status})`}
        left={
          <DocumentCanvas
            documentId={selectedDocId}
            mimeType={detail.document.mime_type}
            pages={detail.pages}
            activePage={activePage}
            onPageChange={setActivePage}
            activeField={activeField}
          />
        }
        right={
          <div className="space-y-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {([
                ['fields', `Fields (${extraction?.fields.length ?? 0})`],
                ['validations', `Rules (${extraction?.validations.length ?? 0})`],
                ['diffs', `Corrections (${extraction?.corrections.length ?? 0})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRightTab(key)}
                  className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                    rightTab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {rightTab === 'fields' ? (
              <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                {(extraction?.fields ?? []).map((f) => {
                  const isFocused = activeField?.fieldPath === f.field_path;
                  const currentVal = edits[f.field_path] ?? (f.raw_value ?? '');
                  return (
                    <div
                      key={f.id}
                      onClick={() => {
                        setActiveField({
                          fieldPath: f.field_path,
                          sourcePage: f.source_page,
                          bboxNorm: f.bbox_norm,
                          calibratedConfidence: Number(f.calibrated_confidence),
                          validationStatus: f.validation_status,
                        });
                        if (f.source_page) setActivePage(f.source_page);
                      }}
                      className={`p-2.5 border rounded-md transition-colors cursor-pointer ${
                        isFocused ? 'border-blue-700 bg-blue-50/40' : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-mono text-xs font-medium text-slate-800">{f.field_path}</span>
                        <span className="font-mono text-[11px] tabular-nums text-slate-500">
                          {(Number(f.calibrated_confidence) * 100).toFixed(0)}% ·{' '}
                          {f.source_page ? `p.${f.source_page}` : f.value_origin}
                        </span>
                      </div>
                      <input
                        type="text"
                        aria-label={`Edit ${f.field_path}`}
                        value={currentVal}
                        onChange={(e) =>
                          setEdits((prev) => ({ ...prev, [f.field_path]: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                  );
                })}
              </div>
            ) : null}

            {rightTab === 'validations' ? (
              <div className="space-y-2 max-h-[520px] overflow-y-auto">
                {(extraction?.validations ?? []).map((v) => (
                  <div key={v.id} className="p-3 border border-slate-200 rounded-md bg-white space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-slate-900">{v.rule_id}</span>
                      <StatusLabel
                        tone={v.passed ? 'success' : v.severity === 'ERROR' ? 'error' : 'warning'}
                        label={v.passed ? 'Passed' : v.severity}
                      />
                    </div>
                    <p className="text-xs text-slate-700">{v.message}</p>
                  </div>
                ))}
              </div>
            ) : null}

            {rightTab === 'diffs' ? (
              <div className="space-y-2 max-h-[520px] overflow-y-auto">
                {(extraction?.corrections ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No manual corrections recorded yet.</p>
                ) : (
                  extraction!.corrections.map((c) => (
                    <div key={c.id} className="p-3 border border-slate-200 rounded-md bg-white text-xs space-y-1">
                      <div className="flex justify-between font-mono text-slate-500">
                        <span>{c.field_path}</span>
                        <span>{new Date(c.corrected_at).toLocaleString()}</span>
                      </div>
                      <p className="font-mono">
                        <span className="text-red-700 line-through mr-2">{JSON.stringify(c.original_value)}</span>
                        <span className="text-green-700">{JSON.stringify(c.corrected_value)}</span>
                      </p>
                    </div>
                  ))
                )}
              </div>
            ) : null}

            <div className="pt-3 border-t border-slate-200 space-y-2">
              <input
                type="text"
                placeholder="Reviewer comment (optional)"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded bg-white text-slate-900"
              />
              {extraction?.run.validation_summary_status === 'FAILED' ? (
                <input
                  type="text"
                  placeholder="Override reason code (required if approving with failing rules)"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-amber-300 rounded bg-amber-50 text-slate-900"
                />
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={Object.keys(edits).length === 0}
                  onClick={handleSaveCorrections}
                >
                  Save Field Edits
                </Button>
                <Button size="sm" variant="danger" onClick={() => handleDecision('REJECTED')}>
                  Reject
                </Button>
                <Button size="sm" variant="primary" onClick={() => handleDecision('APPROVED')}>
                  Approve Extraction
                </Button>
              </div>
            </div>
          </div>
        }
      />
    </div>
  );
}
