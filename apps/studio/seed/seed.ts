/**
 * Seed documents for Sanity. Import with:
 *   npx sanity dataset import seed/seed.json production
 * Replace every TODO_CLIENT value with verified client data first.
 */
import { entities } from '../../site/src/config/entities';

export const seedDocuments = [
  ...entities.map((entity, index) => ({
    _id: `entity.${entity.slug}`,
    _type: 'entity',
    slug: { _type: 'slug', current: entity.slug },
    legalName: entity.legalName,
    registrationNo: entity.registrationNo,
    registrationAuthority: entity.registrationAuthority,
    regulator: entity.regulator,
    registeredAddress: entity.registeredAddress,
    phone: entity.phone,
    grievanceOfficer: entity.grievanceOfficer,
    inbox: entity.inbox,
    accentColour: entity.accentColour,
    disclaimer: entity.disclaimer,
    _revision: index,
  })),
  {
    _id: 'siteSettings.shared',
    _type: 'siteSettings',
    umbrellaName: 'Hasiru Shanti Groups',
    helpline: '1930',
    cybercrimeLink: 'https://cybercrime.gov.in/',
  },
];

export default seedDocuments;
