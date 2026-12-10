import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export async function createPdfBuffer(pages: string[][]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    let y = 740;
    for (const line of lines) {
      page.drawText(line, {
        x: 50,
        y,
        size: 11,
        font,
        color: rgb(0.1, 0.1, 0.1),
      });
      y -= 18;
    }
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

export async function buildCleanInvoicePdf(overrides?: {
  invoiceNumber?: string;
  vendorName?: string;
  invoiceDate?: string;
  dueDate?: string;
  subtotal?: string;
  tax?: string;
  total?: string;
  currencySymbol?: string;
  injectedLine?: string;
}): Promise<Buffer> {
  const sym = overrides?.currencySymbol ?? '$';
  return createPdfBuffer([
    [
      'TAX INVOICE',
      `Vendor: ${overrides?.vendorName ?? 'Northwind Cloud Systems Inc.'}`,
      'Vendor Tax ID: US-94-3829104',
      `Invoice Number: ${overrides?.invoiceNumber ?? 'INV-2026-1042'}`,
      `Invoice Date: ${overrides?.invoiceDate ?? '2026-03-01'}`,
      `Due Date: ${overrides?.dueDate ?? '2026-03-31'}`,
      'Purchase Order: PO-2026-881',
      'Bill To: Acme Global Holdings LLC',
      'Payment Terms: Net 30',
      ...(overrides?.injectedLine ? [overrides.injectedLine] : []),
    ],
    [
      'LINE ITEMS BREAKDOWN',
      'SKU-101 Managed Kubernetes Cluster 2 $500.00 $1000.00',
      'SKU-204 Audit Archive Retention 1 $250.00 $250.00',
      `Subtotal: ${sym}${overrides?.subtotal ?? '1250.00'}`,
      `Tax (8%): ${sym}${overrides?.tax ?? '100.00'}`,
      `Total Due: ${sym}${overrides?.total ?? '1350.00'}`,
    ],
  ]);
}

export async function buildPurchaseOrderPdf(): Promise<Buffer> {
  return createPdfBuffer([
    [
      'PURCHASE ORDER',
      'Vendor: Apex Industrial Supply Corp.',
      'PO Number: PO-2026-4401',
      'Issue Date: 2026-03-05',
      'SKU-900 Enterprise Switch Gear 4 $300.00 $1200.00',
      'Subtotal: $1200.00',
      'Tax: $96.00',
      'Total: $1296.00',
    ],
  ]);
}

export async function buildReceiptPdf(): Promise<Buffer> {
  return createPdfBuffer([
    [
      'RETAIL RECEIPT',
      'Merchant: Metro Office Supply Store',
      'Transaction Date: 2026-03-08',
      'POS Terminal: 0421 Card Ending 8842',
      'Printer Paper Case 2 $40.00 $80.00',
      'Subtotal: $80.00',
      'Tax: $6.40',
      'Total: $86.40',
      'Thank you for shopping with us',
    ],
  ]);
}

export async function buildContractPdf(): Promise<Buffer> {
  return createPdfBuffer([
    [
      'MASTER SERVICES AGREEMENT',
      'Between: Northwind Cloud Systems Inc.',
      'And: Acme Global Holdings LLC',
      'Effective Date: 2026-01-01',
      'Expiry Date: 2027-01-01',
      'Governing Law: State of Delaware',
      'This Agreement includes standard confidentiality and auto-renewal terms.',
    ],
  ]);
}
