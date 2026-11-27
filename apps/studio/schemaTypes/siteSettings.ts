export const siteSettingsType = {
  name: 'siteSettings',
  title: 'Site settings',
  type: 'document',
  fields: [
    { name: 'umbrellaName', title: 'Umbrella name', type: 'string', initialValue: 'Hasiru Shanti Groups' },
    { name: 'logo', title: 'Logo', type: 'image' },
    { name: 'footer', title: 'Footer text', type: 'text' },
    { name: 'socials', title: 'Social links', type: 'array', of: [{ type: 'object', fields: [{ name: 'label', type: 'string' }, { name: 'url', type: 'url' }] }] },
    { name: 'cybercrimeLink', title: 'Cybercrime reporting link', type: 'url', initialValue: 'https://cybercrime.gov.in/' },
    { name: 'helpline', title: 'Helpline', type: 'string', initialValue: '1930' },
  ],
};
