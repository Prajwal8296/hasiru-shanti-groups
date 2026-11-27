export const noticeType = {
  name: 'notice',
  title: 'Notice',
  type: 'document',
  fields: [
    { name: 'title', title: 'Title', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'entity', title: 'Entity', type: 'reference', to: [{ type: 'entity' }], validation: (Rule: any) => Rule.required() },
    { name: 'date', title: 'Published date', type: 'date', validation: (Rule: any) => Rule.required() },
    { name: 'pinned', title: 'Pinned', type: 'boolean', initialValue: false },
    { name: 'body', title: 'Body', type: 'array', of: [{ type: 'block' }] },
    { name: 'attachment', title: 'Attachment', type: 'file' },
    { name: 'locale', title: 'Language', type: 'string', options: { list: ['kn', 'en', 'hi'] }, validation: (Rule: any) => Rule.required() },
  ],
};
