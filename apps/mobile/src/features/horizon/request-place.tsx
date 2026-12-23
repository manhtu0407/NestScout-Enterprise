import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { prepareRequestPlace, PressScale, readServiceAreas, RuleArt, type ServiceArea } from '@/features/shared';
import { readCurrentPosition, type Position, type PositionResult } from '@/lib/current-position';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { AreaChips } from './area-chips';
import { LiquidSwitch } from './liquid-switch';
import { SlideToConfirm } from './slide-to-confirm';

const metrics = horizonLayout.kaelRuntime;
const colors = horizonColors.kaelRuntime;

type NearbyStatus = 'off' | 'reading' | PositionResult['status'];
type Nearby = { status: NearbyStatus; position?: Position };

const nearbyNotes: Readonly<Record<NearbyStatus, string>> = {
  off: 'Chỉ bật khi bạn đang ở nơi cần làm.',
  reading: 'Đang lấy vị trí…',
  found: 'Đã có vị trí. Chỉ mời thợ nhận việc trong bán kính tới đây.',
  denied: 'Chưa được phép dùng vị trí. App vẫn chọn thợ theo quận, huyện.',
  unavailable: 'Chưa lấy được vị trí. App vẫn chọn thợ theo quận, huyện.',
  coarse: 'Vị trí chưa đủ chính xác. App vẫn chọn thợ theo quận, huyện.',
  outside: 'Bạn đang ở ngoài TP.HCM. App vẫn chọn thợ theo quận, huyện.',
};

const chosenAreas = new Map<string, string>();

const plain = (text: string) => text.normalize('NFC').toLocaleLowerCase('vi');

export function areaNamedIn(areas: readonly ServiceArea[], location: string): string | null {
  const text = plain(location);
  const named = areas.filter(({ label }) => {
    const numbered = /^quận (\d+)$/u.exec(plain(label));
    return numbered === null ? text.includes(plain(label)) : new RegExp(`(^|[^\\p{L}\\d])(quận|q\\.?)\\s*${numbered[1]}(?!\\d)`, 'u').test(text);
  });
  return named.length === 1 ? named[0]?.code ?? null : null;
}

type Props = { userId: string; submissionKey: string; location: string; label: string; accessibilityLabel: string; disabled: boolean; onReady: () => void };

export function RequestPlaceConfirm({ userId, submissionKey, location, label, accessibilityLabel, disabled, onReady }: Props) {
  const [areas, setAreas] = useState<readonly ServiceArea[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(() => chosenAreas.get(submissionKey) ?? null);
  const [changing, setChanging] = useState(false);
  const [nearby, setNearby] = useState<Nearby>({ status: 'off' });
  const [saving, setSaving] = useState(false);
  const [failures, setFailures] = useState(0);
  const locating = useRef(0);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    readServiceAreas(userId, controller.signal).then(
      found => { if (!controller.signal.aborted) setAreas(found); },
      () => { if (!controller.signal.aborted) setAreas([]); },
    );
    return () => controller.abort();
  }, [userId]);

  const code = chosen ?? (areas === null ? null : areaNamedIn(areas, location));
  const area = areas?.find(item => item.code === code);
  const choose = (next: string) => {
    chosenAreas.set(submissionKey, next);
    setChosen(next);
    setChanging(false);
  };
  const locate = async (wanted: boolean) => {
    const turn = locating.current + 1;
    locating.current = turn;
    setNearby({ status: wanted ? 'reading' : 'off' });
    if (!wanted) return;
    const result = await readCurrentPosition();
    if (locating.current === turn && lifetime.current?.signal.aborted === false) setNearby(result);
  };
  const confirm = useCallback(async () => {
    const signal = lifetime.current?.signal;
    if (signal === undefined || signal.aborted) return;
    if (area === undefined) {
      onReady();
      return;
    }
    setSaving(true);
    try {
      await prepareRequestPlace(userId, submissionKey, { areaCode: area.code, position: nearby.position }, signal);
      if (!signal.aborted) onReady();
    } catch {
      if (!signal.aborted) setFailures(count => count + 1);
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }, [area, nearby.position, onReady, submissionKey, userId]);

  const listed = areas !== null && areas.length > 0;
  const locked = disabled || saving;
  const waiting = areas === null || (listed && area === undefined) || nearby.status === 'reading';
  return <>
    {listed ? <View style={styles.place}>
      {area !== undefined && !changing ? <View style={styles.row}>
        <RuleArt id="district" />
        <Text style={[styles.label, styles.text]}>Quận, huyện: <Text style={styles.value}>{area.label}</Text></Text>
        <PressScale accessibilityRole="button" accessibilityLabel="Đổi quận, huyện" disabled={locked} onPress={() => setChanging(true)} style={styles.change}>
          <Text style={styles.value}>Đổi</Text>
        </PressScale>
      </View> : <>
        <Text style={styles.label}>Nơi cần làm thuộc quận, huyện nào?</Text>
        <AreaChips areas={areas} selected={area === undefined ? [] : [area.code]} role="radio" disabled={locked} onToggle={choose}/>
      </>}
      <View style={styles.row}>
        <RuleArt id="nearby" />
        <View style={styles.text}>
          <Text style={styles.value}>Tìm thợ gần chỗ tôi</Text>
          <Text accessibilityLiveRegion="polite" style={styles.note}>{nearbyNotes[nearby.status]}</Text>
        </View>
        <LiquidSwitch accessibilityLabel="Tìm thợ gần chỗ tôi" value={nearby.status === 'reading' || nearby.status === 'found'} onValueChange={wanted => { if (!locked) void locate(wanted); }}/>
      </View>
      {nearby.status === 'found' ? <Text style={styles.note}>Vị trí được làm tròn khoảng 100 m, không hiện cho thợ và tự xóa 30 ngày sau khi đơn xong hoặc hủy.</Text> : null}
    </View> : null}
    {failures > 0 && !saving ? <Text accessibilityRole="alert" style={styles.error}>Chưa lưu được khu vực nên yêu cầu chưa được gửi. Trượt lại để thử.</Text> : null}
    <SlideToConfirm key={failures} label={label} accessibilityLabel={accessibilityLabel} disabled={locked || waiting} onConfirm={() => { void confirm(); }}/>
  </>;
}

const styles = StyleSheet.create({
  place: { gap: metrics.cardGap },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: metrics.taskRowGap },
  text: { flex: 1 },
  label: { flexShrink: 1, color: colors.detailLabel, fontSize: metrics.taskTitleSize, lineHeight: metrics.taskTitleLineHeight },
  value: { color: colors.taskTitle, fontSize: metrics.taskTitleSize, lineHeight: metrics.taskTitleLineHeight, fontWeight: metrics.declineWeight },
  change: { minHeight: metrics.declineHeight, justifyContent: 'center' },
  note: { color: colors.detailLabel, fontSize: metrics.detailLabelSize, lineHeight: metrics.detailLabelLineHeight },
  error: { color: colors.failed, fontSize: metrics.detailLabelSize, lineHeight: metrics.detailLabelLineHeight },
});
