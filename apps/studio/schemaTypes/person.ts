export const personType = {
  name: 'person',
  title: 'Board member, trustee or director',
  type: 'document',
  fields: [
    { name: 'name', title: 'Name', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'role', title: 'Role', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'entities', title: 'Entities served', type: 'array', of: [{ type: 'reference', to: [{ type: 'entity' }] }] },
    { name: 'photo', title: 'Photo', type: 'image', options: { hotspot: true } },
    { name: 'bio', title: 'Bio', type: 'text' },
    { name: 'locale', title: 'Language', type: 'string', options: { list: ['kn', 'en', 'hi'] } },
  ],
};
