export function formatCurrencyVND(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(amount);
}

/**
 * Ticket tier names are often typed in capitals ("HẸN HÒ", "SAY ĐẮM"), which
 * reads as shouting in a list. A name written entirely in capitals that has
 * Vietnamese letters becomes title case ("Hẹn Hò"); anything else is kept as
 * typed, so codes like "VIP", "GA" or "SVIP ZONE" stay as they are.
 */
export function displayTierName(name: string): string {
  const upper = name.toLocaleUpperCase('vi-VN');
  const isAllCaps = name === upper && name !== name.toLocaleLowerCase('vi-VN');
  const hasVietnamese = /[À-ỹĐđ]/.test(name);
  if (!isAllCaps || !hasVietnamese) return name;
  return name
    .split(/(\s+)/)
    .map((word) =>
      TIER_CODES.test(word)
        ? word
        : word.charAt(0) + word.slice(1).toLocaleLowerCase('vi-VN'),
    )
    .join('');
}

/** Seating codes that stay in capitals inside a tier name ("VIP Đặc Biệt"). */
const TIER_CODES = /^(S?VIP|VVIP|GA|FOH|PIT|CAT|ZONE)\d*$/;
