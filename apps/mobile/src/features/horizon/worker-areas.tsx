import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { forgetMyLocations, PressScale, readServiceAreas, readWorkAreas, RuleArt, saveWorkAreas, saveWorkLocation, SmallPill, type ServiceArea, type WorkAreas } from '@/features/shared';
import { readCurrentPosition, type PositionResult } from '@/lib/current-position';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { AreaChips } from './area-chips';
import { FadeIn } from './earnings-motion';
import { formatVisit } from './preferred-visit-picker';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';
import { workflowMessage } from './workflow-messages';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

const positionProblems: Readonly<Record<Exclude<PositionResult['status'], 'found'>, string>> = {
  denied: 'Chưa được phép dùng vị trí. Bạn có thể cho phép trong cài đặt điện thoại.',
  unavailable: 'Chưa lấy được vị trí. Thử lại nhé.',
  coarse: 'Vị trí chưa đủ chính xác. Hãy bật vị trí chính xác rồi thử lại.',
  outside: 'Bạn đang ở ngoài TP.HCM nên chưa lưu được điểm xuất phát.',
};

type Loaded = { areas: readonly ServiceArea[]; work: WorkAreas };

const sameCodes = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every(code => right.includes(code));

const namedAreas = 2;

function areaSummary(areas: readonly ServiceArea[], codes: readonly string[]): string {
  const names = areas.filter(area => codes.includes(area.code)).map(area => area.label);
  const rest = names.length - namedAreas;
  return names.slice(0, namedAreas).join(', ') + (rest > 0 ? ` và ${rest} nơi khác` : '');
}

export function WorkerAreas({ userId }: { userId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reads, setReads] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([readServiceAreas(userId, controller.signal), readWorkAreas(userId, controller.signal)]).then(([areas, work]) => {
      if (controller.signal.aborted) return;
      setFailed(false);
      setLoaded(work === null || areas.length === 0 ? null : { areas, work });
      setChosen(work?.areaCodes ?? []);
    }, () => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [reads, userId]);

  const change = async (action: () => Promise<Partial<WorkAreas> | string>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (typeof result === 'string') setError(result);
      else setLoaded(current => (current === null ? null : { ...current, work: { ...current.work, ...result } }));
    } catch (failure) {
      setError(workflowMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const saveAreas = () => change(async () => ({ areaCodes: await saveWorkAreas(userId, chosen, new AbortController().signal) }));
  const saveHere = () => change(async () => {
    const result = await readCurrentPosition();
    if (result.status !== 'found') return positionProblems[result.status];
    return { locatedAt: await saveWorkLocation(userId, result.position, new AbortController().signal) };
  });
  const forget = () => change(async () => {
    await forgetMyLocations(userId, new AbortController().signal);
    return { locatedAt: null };
  });

  if (failed && loaded === null) {
    return <SupportSection title="Nơi nhận việc">
      <SupportCard><SupportRow leading={<RuleArt id="retry" />} title="Chưa tải được khu vực" detail="Bấm để thử lại." onPress={() => setReads(count => count + 1)} /></SupportCard>
    </SupportSection>;
  }
  if (loaded === null) return null;
  const { areas, work } = loaded;
  const unsaved = chosen.length > 0 && !sameCodes(chosen, work.areaCodes);
  const everywhere = work.areaCodes.length === 0;
  return <SupportSection title="Nơi nhận việc">
    <SupportCard>
      <SupportRow leading={<RuleArt id="district" />} title={everywhere ? 'Nhận việc ở mọi nơi' : areaSummary(areas, work.areaCodes)}
        detail={everywhere ? 'Chọn quận nếu chỉ muốn làm gần.' : `Chỉ nhận việc ở ${work.areaCodes.length}/${areas.length} quận, huyện.`}
        trailing={<SmallPill label={open ? 'Thu gọn' : 'Chọn'} accessibilityLabel={open ? 'Thu gọn quận, huyện' : 'Chọn quận, huyện'} expanded={open} onPress={() => setOpen(current => !current)} />} />
      {open ? <FadeIn style={styles.picker}>
        <AreaChips areas={areas} selected={chosen} role="checkbox" disabled={busy} onToggle={code => setChosen(current => (current.includes(code) ? current.filter(item => item !== code) : [...current, code]))} />
        <PressScale accessibilityRole="button" accessibilityLabel="Lưu quận, huyện nhận việc" accessibilityState={{ busy, disabled: busy || !unsaved }} disabled={busy || !unsaved}
          onPress={() => { void saveAreas(); }} style={[supportStyles.primary, (busy || !unsaved) && styles.disabled]}>
          <Text style={supportStyles.primaryLabel}>{busy ? 'Đang lưu…' : chosen.length === 0 ? 'Chọn ít nhất 1 nơi' : `Lưu ${chosen.length} nơi`}</Text>
        </PressScale>
      </FadeIn> : null}
      <SupportRow leading={<RuleArt id="start-point" />} title={work.locatedAt === null ? 'Chưa đặt điểm xuất phát' : 'Đã đặt điểm xuất phát'}
        detail={work.locatedAt === null ? 'Tính bán kính từ chỗ bạn đang đứng.' : `Lưu ${formatVisit(work.locatedAt)}.`}
        trailing={<SmallPill label={work.locatedAt === null ? 'Đặt' : 'Cập nhật'} accessibilityLabel={work.locatedAt === null ? 'Dùng vị trí hiện tại' : 'Cập nhật vị trí'} disabled={busy} onPress={() => { void saveHere(); }} />} />
      {work.locatedAt === null ? null : <View style={styles.pair}><SmallPill danger label="Xóa vị trí đã lưu" disabled={busy} onPress={() => { void forget(); }} /></View>}
    </SupportCard>
    {error !== null ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <Text style={styles.note}>Vị trí được làm tròn khoảng 100 m và khách không thấy.</Text>
  </SupportSection>;
}

const styles = StyleSheet.create({
  note: { color: horizonColors.muted, fontSize: metrics.fieldHintSize, lineHeight: metrics.rowDetailLineHeight, marginLeft: metrics.sectionTitleInset, marginTop: metrics.fieldHintGap },
  picker: { gap: metrics.workerCardPadding, padding: metrics.rowPaddingHorizontal },
  pair: { flexDirection: 'row', paddingHorizontal: metrics.rowPaddingHorizontal, paddingBottom: metrics.rowPaddingHorizontal },
  disabled: { opacity: metrics.saveDisabledOpacity },
  error: { color: colors.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginLeft: metrics.sectionTitleInset, marginTop: metrics.fieldHintGap },
});
