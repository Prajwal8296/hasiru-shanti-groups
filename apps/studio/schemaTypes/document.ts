export const documentType = {
  name: 'document',
  title: 'Downloadable document',
  type: 'document',
  fields: [
    { name: 'title', title: 'Title', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'entity', title: 'Entity', type: 'reference', to: [{ type: 'entity' }], validation: (Rule: any) => Rule.required() },
    { name: 'file', title: 'File', type: 'file', validation: (Rule: any) => Rule.required() },
    { name: 'classification', title: 'Classification', type: 'string', options: { list: ['form', 'bylaw', 'annual-report', 'audit', 'policy', 'notice'] } },
    { name: 'public', title: 'Public', type: 'boolean', initialValue: true },
    { name: 'effectiveDate', title: 'Effective date', type: 'date' },
    { name: 'locale', title: 'Language', type: 'string', options: { list: ['kn', 'en', 'hi'] } },
  ],
};
