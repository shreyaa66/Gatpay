const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const inrCompact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 });

export function money(paise, currency = 'INR') {
  if (paise == null) return '—';
  if (currency !== 'INR') return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(paise / 100);
  return inr.format(paise / 100);
}

export const moneyCompact = (paise) => (paise == null ? '—' : inrCompact.format(paise / 100));

const dt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const d = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' });

export const dateTime = (unix) => (unix ? dt.format(new Date(unix * 1000)) : '—');
export const shortDate = (iso) => d.format(new Date(`${iso}T00:00:00`));

export const percent = (ratio) => (ratio == null ? '—' : `${(ratio * 100).toFixed(1)}%`);

export const titleCase = (s) => (s ? s.replace(/[_.]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');

const METHODS = { upi: 'UPI', card: 'Card', netbanking: 'Netbanking', wallet: 'Wallet', emi: 'EMI', paylater: 'Pay later', cardless_emi: 'Cardless EMI', bank_transfer: 'Bank transfer' };
export const methodLabel = (m) => (m ? METHODS[m] || titleCase(m) : '—');
