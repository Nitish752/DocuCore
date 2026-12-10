export interface CanonicalDocTypeSeed {
  key: 'invoice' | 'receipt' | 'purchase_order' | 'contract';
  displayName: string;
  autoApproveMinConfidence: string;
  mandatoryReviewAmountThreshold: string;
  schemaVersion: string;
  jsonSchema: Record<string, unknown>;
}

export const CANONICAL_DOC_TYPE_SEEDS: CanonicalDocTypeSeed[] = [
  {
    key: 'invoice',
    displayName: 'Vendor Invoice',
    autoApproveMinConfidence: '0.900',
    mandatoryReviewAmountThreshold: '10000.00',
    schemaVersion: '1.0.0',
    jsonSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'invoice@1.0.0',
      type: 'object',
      required: ['invoice_number', 'invoice_date', 'currency', 'vendor', 'total_amount'],
      properties: {
        invoice_number: { type: 'string' },
        invoice_date: { type: 'string', format: 'date' },
        due_date: { type: ['string', 'null'], format: 'date' },
        purchase_order_number: { type: ['string', 'null'] },
        currency: { type: 'string', minLength: 3, maxLength: 3 },
        vendor: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string' },
            address: { type: ['string', 'null'] },
            tax_id: { type: ['string', 'null'] },
          },
        },
        customer: {
          type: ['object', 'null'],
          properties: {
            name: { type: ['string', 'null'] },
            address: { type: ['string', 'null'] },
          },
        },
        subtotal_amount: { type: ['string', 'null'] },
        tax_amount: { type: ['string', 'null'] },
        discount_amount: { type: ['string', 'null'] },
        shipping_amount: { type: ['string', 'null'] },
        total_amount: { type: 'string' },
        payment_terms: { type: ['string', 'null'] },
        payment_info: {
          type: ['object', 'null'],
          properties: {
            iban: { type: ['string', 'null'] },
            bank_account_last4: { type: ['string', 'null'] },
          },
        },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['description', 'line_total'],
            properties: {
              line_number: { type: ['integer', 'null'] },
              sku: { type: ['string', 'null'] },
              description: { type: 'string' },
              quantity: { type: ['string', 'null'] },
              unit_price: { type: ['string', 'null'] },
              line_total: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    key: 'receipt',
    displayName: 'Expense Receipt',
    autoApproveMinConfidence: '0.880',
    mandatoryReviewAmountThreshold: '2500.00',
    schemaVersion: '1.0.0',
    jsonSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'receipt@1.0.0',
      type: 'object',
      required: ['merchant_name', 'transaction_date', 'currency', 'total_amount'],
      properties: {
        merchant_name: { type: 'string' },
        transaction_date: { type: 'string', format: 'date' },
        currency: { type: 'string', minLength: 3, maxLength: 3 },
        subtotal_amount: { type: ['string', 'null'] },
        tax_amount: { type: ['string', 'null'] },
        total_amount: { type: 'string' },
        payment_method_last4: { type: ['string', 'null'] },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['description', 'line_total'],
            properties: {
              description: { type: 'string' },
              quantity: { type: ['string', 'null'] },
              unit_price: { type: ['string', 'null'] },
              line_total: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    key: 'purchase_order',
    displayName: 'Purchase Order',
    autoApproveMinConfidence: '0.900',
    mandatoryReviewAmountThreshold: '25000.00',
    schemaVersion: '1.0.0',
    jsonSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'purchase_order@1.0.0',
      type: 'object',
      required: ['po_number', 'issue_date', 'currency', 'vendor', 'total_amount'],
      properties: {
        po_number: { type: 'string' },
        issue_date: { type: 'string', format: 'date' },
        delivery_date: { type: ['string', 'null'], format: 'date' },
        currency: { type: 'string', minLength: 3, maxLength: 3 },
        vendor: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string' },
            address: { type: ['string', 'null'] },
          },
        },
        subtotal_amount: { type: ['string', 'null'] },
        tax_amount: { type: ['string', 'null'] },
        total_amount: { type: 'string' },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['description', 'line_total'],
            properties: {
              sku: { type: ['string', 'null'] },
              description: { type: 'string' },
              quantity: { type: ['string', 'null'] },
              unit_price: { type: ['string', 'null'] },
              line_total: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    key: 'contract',
    displayName: 'Legal Agreement (Extensible Baseline)',
    autoApproveMinConfidence: '0.950',
    mandatoryReviewAmountThreshold: '0.00',
    schemaVersion: '1.0.0',
    jsonSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'contract@1.0.0',
      type: 'object',
      required: ['contract_title', 'parties'],
      properties: {
        contract_title: { type: 'string' },
        contract_type: { type: ['string', 'null'] },
        parties: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string' },
              role: { type: ['string', 'null'] },
            },
          },
        },
        effective_date: { type: ['string', 'null'], format: 'date' },
        expiry_date: { type: ['string', 'null'], format: 'date' },
        auto_renewal: { type: ['boolean', 'null'] },
        renewal_notice_days: { type: ['integer', 'null'] },
        governing_law: { type: ['string', 'null'] },
      },
    },
  },
];
