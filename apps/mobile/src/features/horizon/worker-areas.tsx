import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { forgetMyLocations, PressScale, readServiceAreas, readWorkAreas, RuleArt, saveWorkAreas, saveWorkLocation, type ServiceArea, type WorkAreas } from '@/features/shared';
import { readCurrentPosition, type PositionResult } from '@/lib/current-position';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { AreaChips } from './area-chips';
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

export function WorkerAreas({ userId }: { userId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [chosen, setChosen] = useState<readonly string[]>([]);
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
    return <SupportSection title="Quận, huyện nhận việc">
      <SupportCard><SupportRow leading={<RuleArt id="retry" />} title="Chưa tải được khu vực" detail="Bấm để thử lại." onPress={() => setReads(count => count + 1)} /></SupportCard>
    </SupportSection>;
  }
  if (loaded === null) return null;
  const { areas, work } = loaded;
  const unsaved = chosen.length > 0 && !sameCodes(chosen, work.areaCodes);
  return <>
    <SupportSection title={`Quận, huyện nhận việc · ${chosen.length}/${areas.length}`}>
      <SupportCard>
        <SupportRow leading={<RuleArt id="district" />} title={work.areaCodes.length === 0 ? 'Nhận việc ở mọi nơi' : `Nhận việc ở ${work.areaCodes.length} nơi`}
          detail={work.areaCodes.length === 0 ? 'Bạn chưa chọn nên việc ở mọi quận, huyện đều có thể gửi tới bạn.' : 'Chỉ việc trong các nơi đã chọn được gửi tới bạn.'} />
      </SupportCard>
      <View style={styles.chips}>
        <AreaChips areas={areas} selected={chosen} role="checkbox" disabled={busy} onToggle={code => setChosen(current => (current.includes(code) ? current.filter(item => item !== code) : [...current, code]))} />
      </View>
      <PressScale accessibilityRole="button" accessibilityLabel="Lưu quận, huyện nhận việc" accessibilityState={{ busy, disabled: busy || !unsaved }} disabled={busy || !unsaved}
        onPress={() => { void saveAreas(); }} style={[supportStyles.primary, (busy || !unsaved) && styles.disabled]}>
        <Text style={supportStyles.primaryLabel}>{busy ? 'Đang lưu…' : 'Lưu khu vực'}</Text>
      </PressScale>
    </SupportSection>
    <SupportSection title="Điểm xuất phát">
      <SupportCard>
        <SupportRow leading={<RuleArt id="start-point" />} title={work.locatedAt === null ? 'Dùng vị trí hiện tại' : 'Cập nhật theo vị trí hiện tại'} onPress={busy ? undefined : () => { void saveHere(); }}
          detail={work.locatedAt === null ? 'Hãy bấm khi bạn đang ở nơi thường xuất phát. Bán kính sẽ tính từ đây.' : `Đã lưu ${formatVisit(work.locatedAt)}. Bán kính tính từ đây.`} />
        {work.locatedAt === null ? null : <SupportRow leading={<RuleArt id="forget-location" />} danger title="Xóa vị trí đã lưu" onPress={busy ? undefined : () => { void forget(); }} />}
      </SupportCard>
      <Text style={styles.note}>Vị trí được làm tròn khoảng 100 m và không hiện cho khách. Không lưu vị trí thì App chỉ lọc theo quận, huyện.</Text>
      {error !== null ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </SupportSection>
  </>;
}

const styles = StyleSheet.create({
  note: { color: horizonColors.muted, fontSize: metrics.fieldHintSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionTitleGap, marginLeft: metrics.sectionTitleInset, marginTop: metrics.fieldHintGap },
  chips: { marginBottom: metrics.sectionGap, marginTop: metrics.sectionTitleGap },
  disabled: { opacity: metrics.saveDisabledOpacity },
  error: { color: colors.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginLeft: metrics.sectionTitleInset },
});
