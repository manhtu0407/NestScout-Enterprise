import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { acceptedImageTypes, CheckMark, materialReceiptThreshold, MoneyRow, PressScale, RuleLine, type ScopeMaterial } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatMoney } from './content';
import { ActionButton } from './worker-action-button';
import type { WorkerCommand } from './worker-jobs';

const metrics = horizonLayout.workerJobs;
const card = horizonLayout.requestsScreen;
const parts = horizonLayout.ruleParts;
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
      <RuleLine id="materials"><MoneyRow strong label="Vật tư" value={formatMoney(total, 'VND')} /></RuleLine>
      {materials.map(item => {
        const proof = item.receipt_path !== null ? ' · Có ảnh hóa đơn' : required ? ' · Thiếu ảnh' : '';
        const line = <MoneyRow label={item.name} note={`${item.quantity} × ${formatMoney(item.unit_price_minor, 'VND')}${proof}`} value={formatMoney(item.amount_minor, 'VND')} />;
        if (!required || closed || item.receipt_path !== null) return <View key={item.position}>{line}</View>;
        const checked = !skipped.includes(item.position);
        return (
          <PressScale key={item.position} accessibilityRole="checkbox" accessibilityLabel={`Ảnh này có ${item.name}`} accessibilityState={{ checked, disabled: busy }} aria-checked={checked} disabled={busy}
            onPress={() => setSkipped(current => (checked ? [...current, item.position] : current.filter(position => position !== item.position)))} style={styles.choice}>
            <CheckMark checked={checked} />
            <View style={styles.line}>{line}</View>
          </PressScale>
        );
      })}
      {required && !closed && missing.length > 0 ? <>
        <Text style={styles.hint}>Chọn món có trong hóa đơn rồi thêm ảnh trước khi khách thanh toán. Thiếu ảnh thì tính hoa hồng như tiền công.</Text>
        <View style={styles.action}>
          <ActionButton secondary disabled={busy || chosen.length === 0} label={busy ? 'Đang tải lên…' : 'Thêm ảnh hóa đơn'} accessibilityLabel={`Thêm ảnh hóa đơn cho ${title}`} onPress={() => void attach()} />
        </View>
      </> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: card.blockGap, padding: parts.panelPadding, borderRadius: parts.panelRadius, backgroundColor: horizonColors.requestsScreen.tileFill },
  line: { flex: 1, minWidth: 0 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: parts.gap, minHeight: card.actionHeight },
  action: { flexDirection: 'row' },
  hint: { color: horizonColors.muted, fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight },
});
