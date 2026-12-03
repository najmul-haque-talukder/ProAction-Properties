const PIPELINE_STAGES = [
  {
    id: 1,
    slug: 'new-lead',
    name: 'New Lead',
    description: 'Wholesaler or other source submits the property.',
    checklist: [
      'Enter property information',
      'Enter seller contact information',
      'Identify referral source',
      'Assign lead to team member'
    ]
  },
  {
    id: 2,
    slug: 'seller-contacted',
    name: 'Seller Contacted',
    description: 'Speak with the seller, determine interest and viability, and schedule a property visit.',
    checklist: [
      'Contact seller',
      "Determine seller's situation and motivation",
      'Discuss potential short sale',
      'Determine preliminary viability',
      'Schedule property visit'
    ]
  },
  {
    id: 3,
    slug: 'property-evaluation',
    name: 'Property Evaluation',
    description: 'Complete inspection, photographs, repair estimate, title review, and property valuation.',
    checklist: [
      'Complete property visit',
      'Take interior and exterior photos',
      'Prepare repair estimate',
      'Determine property value',
      'Review title information',
      'Determine whether to proceed'
    ]
  },
  {
    id: 4,
    slug: 'seller-signed',
    name: 'Seller Signed',
    description: 'Obtain appropriate authorizations and agreements.',
    checklist: [
      'Obtain seller signatures',
      'Obtain authorization to release information',
      'Complete required agreements',
      'Upload signed documents'
    ]
  },
  {
    id: 5,
    slug: 'short-sale-started',
    name: 'Short Sale Started',
    description: 'List the property on MLS, obtain a purchase contract, and send the new contract to the title company.',
    checklist: [
      'List property on MLS',
      'Obtain purchase contract',
      'Send contract to title company',
      'Open title file'
    ]
  },
  {
    id: 6,
    slug: 'create-short-sale-package',
    name: 'Create Short Sale Package',
    description: 'Collect and organize all documentation needed for lender submission.',
    checklist: [
      'Listing Agreement',
      'Cover Letter',
      'Authorization to Release Information',
      'Purchase Contract',
      'Hardship Letter',
      'Short Sale Application',
      'BPO / Valuation Information',
      'Repair Estimate',
      'Home Inspection Report with Photos',
      "Buyer's Representation Agreement",
      'Order Preliminary HUD / Estimated Settlement Statement',
      'Review package for completeness',
      'Submit package to lender'
    ]
  },
  {
    id: 7,
    slug: 'lender-communication',
    name: 'Lender Communication',
    description: 'Manage lender communication, additional requests, appraiser coordination, and negotiations.',
    checklist: [
      'Confirm lender received package',
      'Identify assigned lender representative',
      'Follow up with lender',
      'Respond to document requests',
      'Coordinate appraiser request',
      'Handle lender counteroffers',
      'Record all communication and next follow-up date'
    ]
  },
  {
    id: 8,
    slug: 'appraiser-meeting',
    name: 'Appraiser Meeting',
    description: "Coordinate and attend the lender's appraisal or BPO appointment.",
    checklist: [
      'Confirm appraisal/BPO appointment',
      'Coordinate property access',
      'Meet appraiser or BPO agent',
      'Provide supporting property information and factual repair documentation as appropriate',
      'Confirm appraisal/BPO is completed'
    ]
  },
  {
    id: 9,
    slug: 'appraisal-value-follow-up',
    name: 'Appraisal Value Follow-Up',
    description: 'Contact the lender to determine whether the appraisal/BPO value has been received and reviewed.',
    checklist: [
      'Follow up with lender',
      'Confirm appraisal/BPO completion',
      'Request valuation status or value if lender will disclose it',
      "Record lender's response",
      'Determine next steps'
    ]
  },
  {
    id: 10,
    slug: 'lender-approval',
    name: 'Lender Approval',
    description: 'Once the appraisal value is received, determine whether it is acceptable and request short-sale approval.',
    checklist: [
      'Review appraisal/BPO value if available',
      'Determine whether value is acceptable',
      'Request approval from lender',
      'Negotiate counteroffers if needed',
      'Receive written short-sale approval',
      'Review approval conditions',
      'Confirm approval expiration date',
      'Forward approval to title company'
    ]
  },
  {
    id: 11,
    slug: 'closing',
    name: 'Closing',
    description: 'Complete title, financing, and closing requirements.',
    checklist: [
      'Confirm title requirements',
      'Confirm buyer financing or proof of funds',
      'Verify lender approval conditions',
      'Review final settlement statement',
      'Schedule closing',
      'Confirm all parties are ready to close'
    ]
  },
  {
    id: 12,
    slug: 'closed-funded',
    name: 'Closed / Funded',
    description: 'Verify closing, disbursement, and compensation.',
    checklist: [
      'Confirm closing completed',
      'Confirm funds disbursed',
      'Obtain final settlement statement',
      'Verify compensation received',
      'Reconcile transaction expenses',
      'Mark property as closed'
    ]
  }
];

const TEAM_ROLES = [
  'Admin',
  'Acquisitions',
  'Transaction Coordinator',
  'Field Inspector'
];

const DOCUMENT_CATEGORIES = [
  'Contracts & Agreements',
  'Photos',
  'Repair Estimates',
  'Inspection Reports',
  'Lender Approvals',
  'Short Sale Package',
  'Title & Settlement',
  'Authorization & Hardship',
  'Other'
];

const ACCESS_LEVELS = [
  { id: 'all', label: 'All Team Members' },
  { id: 'acquisitions_tc_admin', label: 'Acquisitions, TC & Admin' },
  { id: 'tc_admin', label: 'Transaction Coordinator & Admin Only' },
  { id: 'admin_only', label: 'Admin Only (Restricted)' }
];

const CONTACT_CATEGORIES = [
  'Buyer',
  'Seller',
  'Investor',
  'General Lead'
];

const DOCUMENT_STATUSES = [
  'Draft',
  'Pending Review',
  'Approved',
  'Signed',
  'Archived'
];

const AGREEMENT_TYPES = [
  'Buyer Representation Agreement',
  'Seller Authorization Agreement',
  'Property Listing Agreement',
  'Investment Agreement',
  'Purchase and Sale Agreement',
  'Property Disclosure Documents'
];

module.exports = {
  PIPELINE_STAGES,
  TEAM_ROLES,
  DOCUMENT_CATEGORIES,
  ACCESS_LEVELS,
  CONTACT_CATEGORIES,
  DOCUMENT_STATUSES,
  AGREEMENT_TYPES
};
