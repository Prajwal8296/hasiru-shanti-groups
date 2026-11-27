export const pageType = {
  name: 'page',
  title: 'Page',
  type: 'document',
  fields: [
    { name: 'title', title: 'Title', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'slug', title: 'Slug', type: 'slug', validation: (Rule: any) => Rule.required() },
    {
      name: 'entity',
      title: 'Entity (leave blank for a shared page)',
      type: 'reference',
      to: [{ type: 'entity' }],
      validation: (Rule: any) =>
        Rule.custom((value: unknown) =>
          value === undefined ||
          (typeof value === 'object' && value !== null && '_ref' in value)
            ? true
            : 'Select an entity or leave blank for a shared page',
        ),
    },
    { name: 'scope', title: 'Scope', type: 'string', options: { list: ['entity', 'shared'] }, initialValue: 'entity' },
    { name: 'body', title: 'Body', type: 'array', of: [{ type: 'block' }] },
    { name: 'locale', title: 'Language', type: 'string', options: { list: ['kn', 'en', 'hi'] }, validation: (Rule: any) => Rule.required() },
    {
      name: 'seo',
      title: 'SEO',
      type: 'object',
      fields: [{ name: 'title', type: 'string' }, { name: 'description', type: 'text' }],
    },
  ],
};
