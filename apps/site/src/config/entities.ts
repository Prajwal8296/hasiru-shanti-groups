/**
 * Single source of truth for the three legal entities behind the umbrella brand.
 * Every value marked TODO_CLIENT must be replaced and verified before launch;
 * `pnpm verify:content` fails while any remain.
 */

export type Entity = {
  slug: 'cooperative' | 'trust' | 'company';
  legalName: string;
  registrationNo: string;
  registrationAuthority: string;
  regulator: string;
  registeredAddress: string;
  phone: string;
  grievanceOfficer: string;
  inbox: string;
  accentColour: string;
  nav: { label: string; href: string }[];
  disclaimer: string;
};

export const entities: Entity[] = [
  {
    slug: 'cooperative',
    legalName: 'TODO_CLIENT: full registered name of the credit co-operative society',
    registrationNo: 'TODO_CLIENT: society registration number',
    registrationAuthority: 'TODO_CLIENT: Registrar / authority',
    regulator: 'TODO_CLIENT: regulator under the governing Act',
    registeredAddress: 'TODO_CLIENT: registered office address',
    phone: 'TODO_CLIENT: working phone number',
    grievanceOfficer: 'TODO_CLIENT: named grievance officer',
    inbox: 'TODO_CLIENT: cooperative enquiries inbox',
    accentColour: '#1B6B4A',
    nav: [
      { label: 'About', href: '/cooperative/about' },
      { label: 'Governance', href: '/cooperative/governance' },
      { label: 'Services', href: '/cooperative/services' },
      { label: 'Rates & Schemes', href: '/cooperative/rates' },
      { label: 'Downloads', href: '/documents/' },
      { label: 'Notices', href: '/notices/' },
    ],
    disclaimer:
      'This is a separate registered co-operative society. It is not a bank unless it holds an RBI banking licence, and deposits are not insured unless explicitly verified.',
  },
  {
    slug: 'trust',
    legalName: 'TODO_CLIENT: full registered name of the trust',
    registrationNo: 'TODO_CLIENT: trust registration number',
    registrationAuthority: 'TODO_CLIENT: Sub-Registrar / registering authority',
    regulator: 'TODO_CLIENT: applicable regulator or authority',
    registeredAddress: 'TODO_CLIENT: registered address of the trust',
    phone: 'TODO_CLIENT: working phone number',
    grievanceOfficer: 'TODO_CLIENT: named grievance officer',
    inbox: 'TODO_CLIENT: trust enquiries inbox',
    accentColour: '#3E7C59',
    nav: [
      { label: 'About', href: '/trust/about' },
      { label: 'Trustees', href: '/trust/governance' },
      { label: 'Our Work', href: '/trust/services' },
      { label: 'Schemes', href: '/trust/schemes' },
      { label: 'Downloads', href: '/documents/' },
      { label: 'Notices', href: '/notices/' },
    ],
    disclaimer:
      'This is a separate registered trust. Donations and schemes are handled by the trust, not by the co-operative society or the company.',
  },
  {
    slug: 'company',
    legalName: 'TODO_CLIENT: full registered name of the company',
    registrationNo: 'TODO_CLIENT: CIN',
    registrationAuthority: 'TODO_CLIENT: Registrar of Companies',
    regulator: 'TODO_CLIENT: MCA / ROC',
    registeredAddress: 'TODO_CLIENT: registered office address',
    phone: 'TODO_CLIENT: working phone number',
    grievanceOfficer: 'TODO_CLIENT: named grievance officer',
    inbox: 'TODO_CLIENT: company enquiries inbox',
    accentColour: '#245C7A',
    nav: [
      { label: 'About', href: '/company/about' },
      { label: 'Directors', href: '/company/governance' },
      { label: 'Services', href: '/company/services' },
      { label: 'Careers', href: '/company/careers' },
      { label: 'Downloads', href: '/documents/' },
      { label: 'Notices', href: '/notices/' },
    ],
    disclaimer:
      'This is a separate registered company. It is legally distinct from the co-operative society and the trust.',
  },
];

/** Legal policy flags. The safe default must never be changed without a verified source. */
export const sitePolicy = {
  verifiedDepositInsurance: false,
};

export function getEntity(slug: string): Entity | undefined {
  return entities.find((entity) => entity.slug === slug);
}
