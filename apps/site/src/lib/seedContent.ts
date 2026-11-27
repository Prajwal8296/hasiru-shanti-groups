/**
 * Offline fallback content for every compliance slot in the approved design (§5.5).
 * Values that only the client can supply are marked TODO_CLIENT and are never invented.
 */

export type SeedSection = {
  title: string;
  blocks: {
    heading: string;
    items?: string[];
    links?: { label: string; href: string }[];
  }[];
};

const sections: Record<string, SeedSection> = {
  'cooperative/governance': {
    title: 'Governance and statutory disclosures',
    blocks: [
      { heading: 'Registered bye-laws', items: ['TODO_CLIENT: current registered bye-laws', 'TODO_CLIENT: amendment history'] },
      { heading: 'Board of directors and office bearers', items: ['TODO_CLIENT: board list with designations'] },
      { heading: 'Annual report and audited accounts', items: ['TODO_CLIENT: latest annual report', 'TODO_CLIENT: audited accounts'] },
      { heading: 'AGM and election notices', items: ['TODO_CLIENT: AGM notice and minutes', 'TODO_CLIENT: election schedule'] },
      { heading: 'Member information and dispute route', items: ['TODO_CLIENT: member rights notice', 'TODO_CLIENT: grievance officer and escalation matrix'] },
    ],
  },
  'trust/governance': {
    title: 'Trust governance and registrations',
    blocks: [
      { heading: 'Trustees', items: ['TODO_CLIENT: trustee list with designations'] },
      { heading: 'Registration and tax approvals', items: ['Trust registration: TODO_CLIENT', '12A / 12AB: TODO_CLIENT', '80G: TODO_CLIENT', 'NGO Darpan ID: TODO_CLIENT', 'FCRA status: TODO_CLIENT'] },
      { heading: 'Annual report and audited accounts', items: ['TODO_CLIENT: annual report', 'TODO_CLIENT: audited accounts'] },
      { heading: 'Donation policy', items: ['TODO_CLIENT: donor policy and receiving legal entity'] },
    ],
  },
  'company/governance': {
    title: 'Company governance and disclosures',
    blocks: [
      { heading: 'Company identity', items: ['CIN: TODO_CLIENT', 'ROC and registered office: TODO_CLIENT', 'Directors: TODO_CLIENT'] },
      { heading: 'Annual return', items: ['MGT-7 / MGT-7A: TODO_CLIENT', 'Link in Board report: TODO_CLIENT'] },
      { heading: 'CSR disclosure', items: ['CSR policy, committee and projects: TODO_CLIENT (if section 135 applies)'] },
      { heading: 'POSH disclosure', items: ['Internal Complaints Committee order: TODO_CLIENT (if applicable)'] },
    ],
  },
  verify: {
    title: 'Verify our registrations',
    blocks: [
      {
        heading: 'Official registries',
        links: [
          { label: 'MCA21', href: 'https://www.mca.gov.in/' },
          { label: 'NGO Darpan', href: 'https://ngodarpan.gov.in/' },
          { label: 'CRCS', href: 'https://crcs.gov.in/' },
          { label: 'FCRA', href: 'https://fcraonline.nic.in/' },
          { label: 'Karnataka RCS', href: 'https://sahakarasindhu.karnataka.gov.in/' },
        ],
      },
      { heading: 'Our numbers', items: ['TODO_CLIENT: society registration number', 'TODO_CLIENT: trust registration number', 'TODO_CLIENT: company CIN'] },
    ],
  },
  grievance: {
    title: 'Grievance redressal',
    blocks: [
      { heading: 'Contact our grievance officers', items: ['Co-operative society: TODO_CLIENT', 'Trust: TODO_CLIENT', 'Company: TODO_CLIENT', 'Response timeline: TODO_CLIENT'] },
      {
        heading: 'Cybercrime reporting',
        items: ['National helpline: 1930'],
        links: [{ label: 'cybercrime.gov.in', href: 'https://cybercrime.gov.in/' }],
      },
      { heading: 'Regulator escalation', items: ['TODO_CLIENT: Registrar / Ombudsman / RBI CMS links as applicable'] },
    ],
  },
  privacy: {
    title: 'Privacy notice',
    blocks: [
      { heading: 'Digital Personal Data Protection Act 2023', items: ['This notice describes what personal data the website collects, why, and how it is used.', 'The site currently collects only contact-form details; no member data is stored.'] },
      { heading: 'Consent and withdrawal', items: ['Consent is requested through an unticked checkbox and recorded with each enquiry.', 'Withdraw consent by contacting the Grievance Officer.'] },
      { heading: 'Grievance Officer', items: ['TODO_CLIENT: name and contact of the Grievance Officer'] },
    ],
  },
  terms: {
    title: 'Terms of use',
    blocks: [
      { heading: 'Informational use', items: ['This website is informational and is not an offer of deposit or investment.'] },
      { heading: 'External links', items: ['Links to registries and payment portals leave this website; their terms apply.'] },
    ],
  },
  accessibility: {
    title: 'Accessibility statement',
    blocks: [
      { heading: 'Standard', items: ['We target WCAG 2.1 AA and IS 17802.', 'TODO_CLIENT: accessibility feedback contact'] },
    ],
  },
  'cookie-policy': {
    title: 'Cookie policy',
    blocks: [
      { heading: 'Essential only', items: ['This release sets no non-essential cookies.', 'Analytics, if added later, will be consent-gated.'] },
    ],
  },
  contact: {
    title: 'Contact',
    blocks: [
      { heading: 'Reach the right organisation', items: ['Co-operative society: TODO_CLIENT', 'Trust: TODO_CLIENT', 'Company: TODO_CLIENT'] },
    ],
  },
  documents: {
    title: 'Downloads',
    blocks: [
      { heading: 'Forms and reports', items: ['TODO_CLIENT: membership form', 'TODO_CLIENT: bye-laws', 'TODO_CLIENT: annual reports'] },
    ],
  },
};

export function getSeedSection(base: string): SeedSection | undefined {
  return sections[base];
}

export const seedSectionKeys = Object.keys(sections);
