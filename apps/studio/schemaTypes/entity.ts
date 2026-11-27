export const entityType = {
  name: 'entity',
  title: 'Legal entity',
  type: 'document',
  fields: [
    { name: 'slug', title: 'Slug', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'legalName', title: 'Registered legal name', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'registrationNo', title: 'Registration number', type: 'string', validation: (Rule: any) => Rule.required() },
    { name: 'registrationAuthority', title: 'Registration authority', type: 'string' },
    { name: 'regulator', title: 'Regulator', type: 'string' },
    { name: 'registeredAddress', title: 'Registered address', type: 'string' },
    { name: 'phone', title: 'Phone', type: 'string' },
    { name: 'grievanceOfficer', title: 'Grievance officer', type: 'string' },
    { name: 'inbox', title: 'Enquiries inbox', type: 'string' },
    { name: 'accentColour', title: 'Accent colour', type: 'string' },
    {
      name: 'nav',
      title: 'Navigation',
      type: 'array',
      of: [{ type: 'object', fields: [{ name: 'label', type: 'string' }, { name: 'href', type: 'string' }] }],
    },
    { name: 'disclaimer', title: 'Legal identity statement', type: 'text' },
  ],
};
