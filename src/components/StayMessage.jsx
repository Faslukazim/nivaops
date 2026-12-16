import { MessageCircle } from 'lucide-react';
import { isValidPhone, normalizePhone } from './ui';

export default function StayMessage({ phone, text, children }) {
  if (!isValidPhone(phone)) return <span className="text-xs text-slate2">Add a valid phone number for WhatsApp</span>;
  const number = normalizePhone(phone).slice(1);
  return (
    <a href={`https://wa.me/${number}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-tint">
      <MessageCircle size={16} aria-hidden="true" />{children}
    </a>
  );
}
