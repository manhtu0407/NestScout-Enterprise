import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { acceptedImageTypes, materialReceiptThreshold, PressScale, RuleLine, type ScopeMaterial } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatMoney } from './content';
import { ActionButton } from './worker-action-button';
import type { WorkerCommand } from './worker-jobs';

const metrics = horizonLayout.workerJobs;
const card = horizonLayout.requestsScreen;
const maxImageBytes = 5 * 1024 * 1024;

export function MaterialReceipts({ title, changeId, materials, closed, busy, onRun, onInvalid }: {
  title: string; changeId: string; materials: readonly ScopeMaterial[]; closed: boolean; busy: boolean; onRun: (command: WorkerCommand) => void; onInvalid: (message: string) => void;
}) {
  const [skipped, setSkipped] = useState<readonly number[]>([]);
  const total = materials.reduce((sum, item) => sum + item.amount_minor, 0);
  const missing = materials.filter(item => item.receipt_path === null);
  const chosen = missing.filter(item => !skipped.includes(item.position)).map(item => item.position);
  const required = total >= materialReceiptThreshold;

  const attach = async () => {
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, quality: 0.8 });
    } catch {
      return onInvalid('Không mở được thư viện ảnh. Kiểm tra quyền truy cập ảnh rồi thử lại.');
    }
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset === undefined) return undefined;
    const mimeType = asset.mimeType ?? '';
    if (!acceptedImageTypes.includes(mimeType)) return onInvalid('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
    if (typeof asset.fileSize === 'number' && asset.fileSize > maxImageBytes) return onInvalid('Ảnh quá lớn. Mỗi ảnh tối đa 5 MB.');
    return onRun({ type: 'receipt', changeId, positions: chosen, file: { uri: asset.uri, mimeType } });
  };

  return (
    <View style={styles.block}>
      <RuleLine id="materials"><Text style={styles.title}>{`Vật tư ${formatMoney(total, 'VND')}`}</Text></RuleLine>
      {materials.map(item => {
        const text = `${item.name} · ${item.quantity} × ${formatMoney(item.unit_price_minor, 'VND')} = ${formatMoney(item.amount_minor, 'VND')}`;
        if (!required || closed || item.receipt_path !== null) return <Text key={item.position} style={styles.line}>{item.receipt_path !== null ? `${text} · Có ảnh hóa đơn` : required ? `${text} · Thiếu ảnh` : text}</Text>;
        const checked = !skipped.includes(item.position);
        return (
          <PressScale key={item.position} accessibilityRole="checkbox" accessibilityLabel={`Ảnh này có ${item.name}`} accessibilityState={{ checked, disabled: busy }} disabled={busy}
            onPress={() => setSkipped(current => (checked ? [...current, item.position] : current.filter(position => position !== item.position)))} style={styles.choice}>
            <Text style={styles.line}>{`${checked ? '☑' : '☐'} ${text} · Thiếu ảnh`}</Text>
          </PressScale>
        );
      })}
      {required && !closed && missing.length > 0 ? <>
        <RuleLine id="receipt-photo"><Text style={styles.hint}>Chọn các món có trong hóa đơn rồi thêm ảnh. Hãy thêm trước khi khách mở thanh toán; món thiếu ảnh bị tính hoa hồng như tiền công.</Text></RuleLine>
        <ActionButton wide secondary disabled={busy || chosen.length === 0} label={busy ? 'Đang tải lên…' : 'Thêm ảnh hóa đơn'} accessibilityLabel={`Thêm ảnh hóa đơn cho ${title}`} onPress={() => void attach()} />
      </> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: metrics.factsGap },
  title: { color: horizonColors.text, fontSize: card.statusSize, fontWeight: card.statusWeight },
  line: { color: horizonColors.text, fontSize: metrics.factSize, lineHeight: metrics.factLineHeight },
  choice: { minHeight: card.actionHeight, justifyContent: 'center' },
  hint: { color: horizonColors.muted, fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight },
});
