// Safari autofill and WhatsApp copy/paste may introduce formatting or invisible direction marks.
export const normalizeIndianMobile = value => {
  const formatted=String(value||'').normalize('NFKC').replace(/[\s().\-\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g,'')
  return formatted.replace(/^(?:\+91|91|0)(?=[6-9]\d{9}$)/,'')
}

