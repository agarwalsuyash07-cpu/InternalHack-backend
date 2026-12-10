/** "+91XXXXXXXXXX" from any common way of typing an Indian mobile number, or null. */
export function normalizePhone(typed: string): string | null {
  const match = typed.replace(/[\s()-]/g, '').match(/^(?:\+?91|0)?([6-9]\d{9})$/);
  return match ? `+91${match[1]}` : null;
}

export const formatPhone = (phone: string) => phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');

/** name@bank. Email addresses have a dot after the @, UPI IDs don't. */
export const validUpi = (id: string) => /^[a-z0-9._-]{2,}@[a-z0-9]{2,}$/i.test(id);
