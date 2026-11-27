export const productType = {
  name: 'product',
  title: 'Product or scheme',
  type: 'document',
  fields: [
    { name: 'name', title: 'Name', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'entity', title: 'Entity', type: 'reference', to: [{ type: 'entity' }], validation: (Rule: any) => Rule.required() },
    { name: 'kind', title: 'Kind', type: 'string', options: { list: ['deposit', 'loan', 'scheme', 'service'] } },
    { name: 'eligibility', title: 'Eligibility', type: 'text' },
    { name: 'documents', title: 'Documents required', type: 'array', of: [{ type: 'string' }] },
    { name: 'rates', title: 'Rates', type: 'string' },
    { name: 'locale', title: 'Language', type: 'string', options: { list: ['kn', 'en', 'hi'] } },
  ],
};
