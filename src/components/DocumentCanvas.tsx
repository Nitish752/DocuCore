import { useEffect, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { fetchDocumentBlobUrl } from '../lib/api.ts';
import { Button } from './ui/Button.tsx';

export interface CanvasPageData {
  page_number: number;
  width_px: number;
  height_px: number;
  is_digital_text: boolean;
  ocr_text: string;
  layout_ir_jsonb?: {
    lines?: Array<{ text: string; bbox: [number, number, number, number] }>;
  };
}

export interface CanvasFieldHighlight {
  fieldPath: string;
  sourcePage: number | null;
  bboxNorm: [number, number, number, number] | null;
  calibratedConfidence: number;
  validationStatus: string;
}

export function DocumentCanvas({
  documentId,
  mimeType,
  pages,
  activePage,
  onPageChange,
  activeField,
}: {
  documentId: string;
  mimeType: string;
  pages: CanvasPageData[];
  activePage: number;
  onPageChange: (page: number) => void;
  activeField?: CanvasFieldHighlight | null;
}) {
  const [viewMode, setViewMode] = useState<'layout' | 'raw'>('layout');
  const [zoom, setZoom] = useState(1);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let currentUrl: string | null = null;
    if (viewMode === 'raw') {
      fetchDocumentBlobUrl(documentId)
        .then((url) => {
          if (cancelled) {
            URL.revokeObjectURL(url);
          } else {
            currentUrl = url;
            setBlobUrl(url);
          }
        })
        .catch(() => {
          if (!cancelled) setBlobUrl(null);
        });
    }
    return () => {
      cancelled = true;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [documentId, viewMode]);

  const currentPage = pages.find((p) => p.page_number === activePage) ?? pages[0];
  const lines = currentPage?.layout_ir_jsonb?.lines ?? [];
  const showHighlight =
    activeField &&
    activeField.sourcePage === (currentPage?.page_number ?? 1) &&
    Array.isArray(activeField.bboxNorm) &&
    activeField.bboxNorm.length === 4;

  const highlightStyle = showHighlight
    ? {
        left: `${activeField!.bboxNorm![0] * 100}%`,
        top: `${activeField!.bboxNorm![1] * 100}%`,
        width: `${Math.max(0.02, activeField!.bboxNorm![2] - activeField!.bboxNorm![0]) * 100}%`,
        height: `${Math.max(0.015, activeField!.bboxNorm![3] - activeField!.bboxNorm![1]) * 100}%`,
      }
    : null;

  const boxColorClass =
    activeField?.validationStatus === 'ERROR' || (activeField?.calibratedConfidence ?? 1) < 0.7
      ? 'border-red-600 bg-red-500/15'
      : (activeField?.calibratedConfidence ?? 1) < 0.9
        ? 'border-amber-600 bg-amber-500/15'
        : 'border-green-600 bg-green-500/15';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setViewMode('layout')}
            className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
              viewMode === 'layout' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Evidence Overlay
          </button>
          <button
            type="button"
            onClick={() => setViewMode('raw')}
            className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
              viewMode === 'raw' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Original File
          </button>
        </div>

        <div className="flex items-center gap-2">
          {pages.length > 1 ? (
            <div className="flex items-center gap-1 text-xs font-mono tabular-nums text-slate-700">
              <Button
                size="sm"
                variant="secondary"
                disabled={activePage <= 1}
                onClick={() => onPageChange(activePage - 1)}
              >
                Prev
              </Button>
              <span className="px-2">
                Page {activePage} / {pages.length}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={activePage >= pages.length}
                onClick={() => onPageChange(activePage + 1)}
              >
                Next
              </Button>
            </div>
          ) : (
            <span className="text-xs font-mono text-slate-500">Page 1 / {Math.max(1, pages.length)}</span>
          )}

          {viewMode === 'layout' ? (
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {viewMode === 'raw' ? (
        blobUrl ? (
          mimeType.startsWith('image/') ? (
            <div className="border border-slate-200 rounded bg-slate-100 p-4 flex justify-center">
              <img
                src={blobUrl}
                alt="Uploaded document"
                referrerPolicy="no-referrer"
                className="max-h-[640px] object-contain"
              />
            </div>
          ) : (
            <iframe
              title="Uploaded PDF Document"
              src={blobUrl}
              className="w-full h-[640px] border border-slate-200 rounded bg-white"
            />
          )
        ) : (
          <div className="h-64 flex items-center justify-center text-sm text-slate-500 border border-slate-200 rounded bg-slate-50">
            Loading original file stream...
          </div>
        )
      ) : (
        <div className="overflow-auto border border-slate-200 rounded bg-slate-100 p-4 max-h-[660px]">
          <div
            className="relative mx-auto bg-white border border-slate-300 shadow-xs"
            style={{
              width: `${Math.round(580 * zoom)}px`,
              height: `${Math.round(750 * zoom)}px`,
            }}
          >
            {lines.length > 0 ? (
              lines.map((line, i) => (
                <div
                  key={i}
                  className="absolute font-mono text-[10px] leading-tight text-slate-800 whitespace-pre overflow-hidden"
                  style={{
                    left: `${line.bbox[0] * 100}%`,
                    top: `${line.bbox[1] * 100}%`,
                    width: `${Math.max(0.05, line.bbox[2] - line.bbox[0]) * 100}%`,
                  }}
                >
                  {line.text}
                </div>
              ))
            ) : (
              <pre className="p-4 text-xs font-mono text-slate-700 whitespace-pre-wrap">
                {currentPage?.ocr_text || 'No digital layout text extracted for this page (scanned/image page).'}
              </pre>
            )}

            {highlightStyle ? (
              <div
                aria-label={`Highlighted evidence for ${activeField?.fieldPath}`}
                className={`absolute border-2 rounded-xs pointer-events-none transition-all duration-150 ${boxColorClass}`}
                style={highlightStyle}
              />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
