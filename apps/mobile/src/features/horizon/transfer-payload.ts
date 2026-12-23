export type BusinessTransfer = { bank_bin: string; bank_name: string; account_number: string; account_holder: string; memo: string };

function field(id: string, value: string): string {
  return id + value.length.toString().padStart(2, '0') + value;
}

function checksum(payload: string): string {
  let crc = 0xffff;
  for (const character of payload) {
    crc ^= character.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function isBusinessTransfer(value: unknown): value is BusinessTransfer {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.bank_bin === 'string' && /^\d{6}$/u.test(row.bank_bin) && typeof row.bank_name === 'string' && row.bank_name !== ''
    && typeof row.account_number === 'string' && /^\d{6,19}$/u.test(row.account_number) && typeof row.account_holder === 'string' && row.account_holder !== ''
    && typeof row.memo === 'string' && /^NS[0-9A-F]{20}$/u.test(row.memo);
}

export function transferPayload(transfer: BusinessTransfer, amount: string): string {
  const destination = field('00', 'A000000727') + field('01', field('00', transfer.bank_bin) + field('01', transfer.account_number)) + field('02', 'QRIBFTTA');
  const payload = '000201010212' + field('38', destination) + '5303704' + field('54', amount) + '5802VN' + field('62', field('08', transfer.memo)) + '6304';
  return payload + checksum(payload);
}
