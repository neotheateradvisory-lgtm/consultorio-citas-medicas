function isPeruvianPhone(value) {
  if (typeof value !== 'string') return false;
  let phone = value.trim().replace(/[\s().-]/g, '');
  if (!phone) return true;
  if (!/^\+?\d+$/.test(phone)) return false;

  if (phone.startsWith('+')) {
    if (!phone.startsWith('+51')) return false;
    phone = phone.slice(3);
  } else if (phone.startsWith('51') && (phone.length === 11 || phone.length === 12)) {
    phone = phone.slice(2);
  }

  if (phone.length === 9 && phone.startsWith('0')) phone = phone.slice(1);
  return /^9\d{8}$/.test(phone) || /^\d{8}$/.test(phone);
}

module.exports = { isPeruvianPhone };
