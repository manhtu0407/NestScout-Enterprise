function field(id: string, value: string) {
  return id + value.length.toString().padStart(2, '0') + value;
}

function checksum(payload: string) {
  let crc = 0xffff;
  for (const character of payload) {
    crc ^= character.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function transferPayload({ bin, account, amount, memo }: { bin: string; account: string; amount: string; memo: string }) {
  if (!/^\d{6}$/u.test(bin) || !/^\d{6,19}$/u.test(account)
    || !/^[1-9]\d{0,12}$/u.test(amount) || !/^NS[0-9A-F]{20}$/u.test(memo)) return null;
  const destination = field('00', 'A000000727') + field('01', field('00', bin) + field('01', account)) + field('02', 'QRIBFTTA');
  const payload = '000201010212' + field('38', destination) + '5303704' + field('54', amount) + '5802VN'
    + field('62', field('08', memo)) + '6304';
  return payload + checksum(payload);
}
