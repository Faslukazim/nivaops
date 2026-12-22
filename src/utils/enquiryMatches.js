const STAYB_ENQUIRY_PROPERTIES = new Set([
  'ab8a2c26-c6fd-436d-8c10-6fa3a826743c',
  'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4',
]);

export const supportsStayBEnquiries = propertyId => STAYB_ENQUIRY_PROPERTIES.has(propertyId);
export const isVacancyMatch = row => row.match_kind === 'free' || row.match_kind === 'notice' || row.match_kind === 'short' || row.match_kind === 'relocate';
