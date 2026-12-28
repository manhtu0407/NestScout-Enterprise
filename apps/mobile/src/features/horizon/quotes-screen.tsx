import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Icon, hasCommercialQuoteTerms, isDefinitiveFailure, isFixtureBasis, isOpenPriceBasis, isStaffBasis, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { GuideTarget } from '@/features/onboarding';
import { formatMoney, type QuoteItem, type QuoteStatus } from './content';
import { workflowMessage } from './workflow-messages';
import { LedgerRow } from './ledger-row';
import { SlideToConfirm } from './slide-to-confirm';
import { SupportEmpty, SupportSection, SupportShell, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

type Decision = Exclude<QuoteStatus, 'pending'>;

type Localize = ReturnType<typeof useLocalizedCopy>;

type Props = { items?: readonly QuoteItem[]; onBack: () => void; onAskKael?: (quote: QuoteItem) => void; onDecide?: (quote: QuoteItem, status: Decision) => Promise<void> };

type Step = 'review' | 'decline';

type Entry = { quote: QuoteItem; status: QuoteStatus; earlier?: QuoteItem };

function latestPerRequest(items: readonly QuoteItem[]): QuoteItem[] {
  const latest = new Map<string, QuoteItem>();
  for (const item of items) {
    const current = latest.get(item.requestId);
    if (!current || item.version > current.version) latest.set(item.requestId, item);
  }
  return [...latest.values()];
}

export function QuotesScreen({ items = [], onBack, onAskKael, onDecide }: Props) {
  const localize = useLocalizedCopy();
  const [confirming, setConfirming] = useState<{ id: string; step: Step } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const entries: Entry[] = latestPerRequest(items).map(quote => ({
    quote,
    status: quote.status,
    earlier: items.filter(item => item.requestId === quote.requestId && item.version < quote.version).sort((a, b) => b.version - a.version)[0],
  }));
  const actionable = (entry: Entry) => entry.status === 'pending' && !entry.quote.expired;
  const waiting = entries.filter(actionable);
  const expired = entries.filter(entry => entry.status === 'pending' && entry.quote.expired);
  const answered = entries.filter(entry => entry.status !== 'pending');
  const decide = async (id: string, status: Decision) => {
    const quote = items.find(item => item.id === id);
    if (!onDecide || !quote) {
      setFailure({ id, message: localize('Chưa cập nhật được. Mở lại mục này nhé.', "Not updated. Reopen this section.") });
      return;
    }
    if (status === 'accepted' && !hasCommercialQuoteTerms(quote.basis, quote.productionPriceVerified)) {
      setFailure({ id, message: acceptanceUnavailableMessage(quote.basis, localize) });
      return;
    }
    setBusyId(id);
    setFailure(null);
    try {
      await onDecide(quote, status);
      setConfirming(null);
    } catch (error) {
      setFailure({ id, message: workflowMessage(error) });
      if (isDefinitiveFailure(error)) setConfirming(null);
    } finally {
      setBusyId(null);
    }
  };
  const first = waiting[0] ?? expired[0] ?? answered[0];
  const render = (entry: Entry) => (
    <GuideTarget key={entry.quote.id} id="quotes-first" active={entry === first}>
    <QuoteCard
      entry={entry}
      step={confirming?.id === entry.quote.id ? confirming.step : null}
      busy={busyId === entry.quote.id}
      canDecide={onDecide !== undefined}
      failure={failure?.id === entry.quote.id ? failure.message : null}
      onStep={step => { setFailure(null); setConfirming(step === null ? null : { id: entry.quote.id, step }); }}
      onDecide={decide}
      onAskKael={onAskKael}
    />
    </GuideTarget>
  );
  return (
    <SupportShell title={localize("Báo giá", "Quotes")} onBack={onBack}>
      {items.length === 0 ? (
        <GuideTarget id="quotes-empty"><SupportEmpty art="quote" title={localize("Chưa có báo giá", "No quotes yet")} body={localize("Báo giá cho yêu cầu sẽ hiện ở đây.", "Quotes for your requests appear here.")} /></GuideTarget>
      ) : (
        <>
          {waiting.length > 0 ? <SupportSection title={localize(`Chờ bạn quyết định · ${waiting.length}`, "Awaiting your decision · " + (waiting.length))}><View style={styles.list}>{waiting.map(render)}<Text style={styles.listNote}>{localize("Nếu phát sinh thêm việc hoặc đổi giá, bạn sẽ được hỏi và phải đồng ý trước.", "Any extra work or change in price requires your approval first.")}</Text></View></SupportSection> : null}
          {expired.length > 0 ? <SupportSection title={localize("Đã hết hạn", "Expired")}><View style={styles.list}>{expired.map(render)}</View></SupportSection> : null}
          {answered.length > 0 ? <SupportSection title={localize("Đã trả lời", "Responded")}><View style={styles.list}>{answered.map(render)}</View></SupportSection> : null}
        </>
      )}
    </SupportShell>
  );
}

type CardProps = {
  entry: Entry;
  step: Step | null;
  busy: boolean;
  canDecide: boolean;
  failure: string | null;
  onStep: (step: Step | null) => void;
  onDecide: (id: string, status: Decision) => void;
  onAskKael?: (quote: QuoteItem) => void;
};

function QuoteCard({ entry, step, busy, canDecide, failure, onStep, onDecide, onAskKael }: CardProps) {
  const localize = useLocalizedCopy();
  const { quote, status, earlier } = entry;
  const recognised = isFixtureBasis(quote.basis);
  const fromKael = quote.basis === 'kael_evidence';
  const fromStaff = isStaffBasis(quote.basis);
  const lapsed = isOpenPriceBasis(quote.basis) && (status === 'rejected' || (status === 'pending' && quote.expired));
  const verified = !lapsed && (hasCommercialQuoteTerms(quote.basis, quote.productionPriceVerified) || (isOpenPriceBasis(quote.basis) && status === 'accepted'));
  const amount = formatMoney(quote.amountMinor, quote.currency);
  const version = localize(`Phiên bản ${quote.version}`, `Version ${quote.version}`) + (fromStaff ? ` · ${localize('NestScout báo giá', 'Quoted by NestScout')}` : '');
  return (
    <View style={styles.card}>
      <View style={styles.heading}>
        <View style={styles.titleRow}>
          <Text numberOfLines={2} style={styles.requestTitle}>{quote.requestTitle}</Text>
          {status === 'accepted' ? <Badge label={localize("Đã chấp nhận", "Accepted")} tone="success" dot /> : null}
          {status === 'rejected' ? <Badge label={localize("Đã từ chối", "Declined")} tone="danger" dot /> : null}
        </View>
        <Text style={styles.meta}>{status === 'pending' && !quote.expired ? `${version} · ${quote.expiresLabel}` : version}</Text>
      </View>
      {verified
        ? <Text accessibilityLabel={localize(`Giá báo ${amount}`, "Quoted price: " + (amount))} style={styles.amount}>{amount}</Text>
        : <View style={styles.heading}>
          <Text style={styles.noPrice}>{lapsed ? localize("Giá không còn hiệu lực", "This price is no longer valid") : localize("Chưa có giá chính thức", "No verified price yet")}</Text>
          {step === 'review' || lapsed ? null : <Text style={styles.meta}>{recognised ? localize('Báo giá thử nghiệm.', "Test quote.") : fromKael ? kaelPriceLocked(localize) : localize('Chưa xác minh nguồn giá của báo giá này.', "The source of this quote’s price has not been verified.")}</Text>}
        </View>}
      <View>
        <LedgerRow label={localize("Báo giá gồm", "Includes")} value={quote.scope} />
        {verified && earlier && hasCommercialQuoteTerms(earlier.basis, earlier.productionPriceVerified)
          ? <LedgerRow label={localize("Giá trước", "Previous price")} value={formatMoney(earlier.amountMinor, earlier.currency)} /> : null}
      </View>
      {failure ? <Text accessibilityLiveRegion="polite" style={[styles.changeNote, styles.failure]}>{failure}</Text> : null}
      {!canDecide && status === 'pending' ? <Text style={styles.changeNote}>{localize("Chưa cập nhật được. Mở lại mục này nhé.", "Not updated. Reopen this section.")}</Text> : null}
      {status === 'accepted' ? <Text style={styles.changeNote}>{localize("Chấp nhận báo giá chưa thu tiền. Xem trạng thái yêu cầu để biết bước tiếp theo.", "Accepting a quote does not charge you. Check the request to see the next matching step.")}</Text> : null}
      {lapsed && fromStaff ? <Text style={styles.changeNote}>{localize("Nhân viên NestScout sẽ xem lại yêu cầu này. Khi có giá mới, bạn nhận được thông báo.", "NestScout staff will review this request. You’ll be notified when there is a new price.")}</Text> : null}
      {!fromStaff && (lapsed || (status === 'pending' && quote.expired)) && onAskKael ? (
        <PressScale accessibilityRole="button" accessibilityLabel={status === 'rejected' ? localize("Hỏi Kael về giá khác cho báo giá đã từ chối", "Ask Kael for another price instead of the declined one") : localize("Hỏi Kael về báo giá đã hết hạn", "Ask Kael about the expired quote")} onPress={() => onAskKael(quote)} style={supportStyles.secondary}>
          <Text style={supportStyles.secondaryLabel}>{localize("Hỏi Kael về báo giá mới", "Ask Kael about a new quote")}</Text>
        </PressScale>
      ) : null}
      {status === 'pending' && !quote.expired && step === null ? (
        <View style={styles.actions}>
          <PressScale accessibilityRole="button" accessibilityLabel={localize(`Từ chối báo giá phiên bản ${quote.version}`, "Decline quote version " + (quote.version))} accessibilityState={{ disabled: busy || !canDecide }} disabled={busy || !canDecide} onPress={() => onStep('decline')} style={supportStyles.secondary} wrapperStyle={styles.action}>
            <Text style={supportStyles.secondaryLabel}>{localize("Từ chối", "Decline")}</Text>
          </PressScale>
          <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xem chi tiết báo giá phiên bản ${quote.version}`, "View details for quote version " + (quote.version))} onPress={() => onStep('review')} style={supportStyles.primary} wrapperStyle={styles.action}>
            <Text style={supportStyles.primaryLabel}>{localize("Xem chi tiết", "View details")}</Text>
          </PressScale>
        </View>
      ) : null}
      {status === 'pending' && !quote.expired && step === 'decline' ? (
        <View accessibilityLiveRegion="polite" style={styles.consent}>
          <View style={styles.heading}>
            <Text style={styles.consentTitle}>{localize("Từ chối báo giá này?", "Decline this quote?")}</Text>
            <Text style={styles.meta}>{localize("Bạn sẽ không chấp nhận lại báo giá này được.", "You won’t be able to accept this quote afterwards.")}</Text>
          </View>
          <View style={styles.actions}>
            <PressScale accessibilityRole="button" accessibilityLabel={localize("Giữ lại báo giá", "Keep this quote")} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => onStep(null)} style={supportStyles.secondary} wrapperStyle={styles.action}>
              <Text style={supportStyles.secondaryLabel}>{localize("Giữ lại", "Keep")}</Text>
            </PressScale>
            <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xác nhận từ chối báo giá phiên bản ${quote.version}`, `Confirm declining quote version ${quote.version}`)} accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => onDecide(quote.id, 'rejected')} style={supportStyles.primary} wrapperStyle={styles.action}>
              <Text style={supportStyles.primaryLabel}>{busy ? localize("Đang gửi…", "Sending…") : localize("Từ chối", "Decline")}</Text>
            </PressScale>
          </View>
        </View>
      ) : null}
      {status === 'pending' && !quote.expired && step === 'review' ? (
        <View style={styles.consent}>
          {verified ? <Text style={styles.consentTitle}>{localize("Trước khi chấp nhận", "Before accepting")}</Text> : null}
          {verified ? (
            <>
              <Text style={styles.consentLine}>{localize(`Bạn đồng ý với phạm vi và số tiền ${amount} ở trên.`, `You agree to the scope and the amount of ${amount} above.`)}</Text>
              <Text style={styles.consentLine}>{localize("Chấp nhận chưa thu tiền. Chỉ khoản đã xác minh mới được ghi nhận.", "Accepting does not charge you. Only verified payments are recorded.")}</Text>
              <Text style={styles.consentLine}>{localize("Bạn chốt giá rồi hệ thống mới tìm thợ. Có thợ xác nhận thì yêu cầu mới được giao.", "The search for a professional starts after you accept. The job is assigned once a professional confirms.")}</Text>
              {canDecide ? <SlideToConfirm label={localize("Trượt để chấp nhận", "Slide to accept")} accessibilityLabel={localize(`Xác nhận chấp nhận báo giá ${amount}`, "Confirm acceptance of quote for " + (amount))} disabled={busy} onConfirm={() => onDecide(quote.id, 'accepted')} /> : null}
            </>
          ) : <>
            <AcceptanceLock reason={acceptanceUnavailableMessage(quote.basis, localize)} />
            {onAskKael ? (
              <PressScale accessibilityRole="button" accessibilityLabel={localize("Hỏi Kael về giá chính thức của báo giá này", "Ask Kael for a verified price for this quote")} onPress={() => onAskKael(quote)} style={supportStyles.primary}>
                <Text style={supportStyles.primaryLabel}>{localize("Hỏi Kael về giá chính thức", "Ask Kael for a verified price")}</Text>
              </PressScale>
            ) : null}
          </>}
          <PressScale accessibilityRole="button" accessibilityLabel={localize("Quay lại, chưa chấp nhận", "Go back without accepting")} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => onStep(null)} style={supportStyles.secondary}>
            <Text style={supportStyles.secondaryLabel}>{localize("Quay lại", "Back")}</Text>
          </PressScale>
        </View>
      ) : null}
    </View>
  );
}

function AcceptanceLock({ reason }: { reason: string }) {
  const localize = useLocalizedCopy();
  return (
    <View style={styles.lock}>
      <Icon name="lock" size={metrics.noteIconSize} color={colors.sectionTitle} />
      <View style={styles.lockCopy}>
        <Text style={styles.consentTitle}>{localize("Chấp nhận đang khoá", "Acceptance unavailable")}</Text>
        <Text style={styles.consentLine}>{reason}</Text>
      </View>
    </View>
  );
}

function kaelPriceLocked(localize: Localize): string {
  return localize('Bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư để chấp nhận giá này.', 'Turn on “Share data with Kael” in Settings › Privacy to accept this price.');
}

function acceptanceUnavailableMessage(basis: string, localize: Localize): string {
  return basis === 'kael_evidence' ? kaelPriceLocked(localize) : isFixtureBasis(basis)
    ? 'Báo giá thử, chưa thể chấp nhận. Chỉ chấp nhận khi có giá chính thức đã xác minh.'
    : 'Chưa thể chấp nhận vì giá này chưa được xác minh là giá chính thức.';
}

const styles = StyleSheet.create({
  list: { gap: metrics.workerCardListGap },
  card: { padding: metrics.workerCardPadding, gap: metrics.workerCardGap, borderRadius: metrics.workerCardRadius, backgroundColor: colors.cardFill },
  heading: { gap: metrics.rowDetailGap },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: metrics.rowGap },
  requestTitle: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.workerNameSize, fontWeight: metrics.workerNameWeight },
  meta: { color: horizonColors.muted, fontSize: metrics.noteSize, lineHeight: metrics.rowDetailLineHeight },
  amount: { color: horizonColors.text, fontSize: metrics.quoteAmountSize, fontWeight: metrics.priceWeight, letterSpacing: metrics.quoteAmountTracking, fontVariant: ['tabular-nums'] },
  noPrice: { color: horizonColors.text, fontSize: metrics.fieldFontSize, fontWeight: metrics.fieldLabelWeight },
  listNote: { color: horizonColors.muted, fontSize: metrics.quoteLabelSize, lineHeight: metrics.quoteNoteLineHeight, paddingHorizontal: metrics.sectionTitleInset },
  failure: { color: colors.danger },
  changeNote: { color: horizonColors.muted, fontSize: metrics.quoteLabelSize, lineHeight: metrics.quoteNoteLineHeight },
  actions: { flexDirection: 'row', gap: metrics.buttonGap },
  action: { flex: 1 },
  consent: { gap: metrics.consentGap, paddingTop: metrics.consentPadding, borderTopWidth: StyleSheet.hairlineWidth, borderColor: horizonColors.ledger.rule },
  consentTitle: { color: horizonColors.text, fontSize: metrics.quoteScopeSize, fontWeight: metrics.fieldLabelWeight },
  consentLine: { color: horizonColors.text, fontSize: metrics.noteSize, lineHeight: metrics.rowDetailLineHeight },
  lock: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.noteGap },
  lockCopy: { flex: 1, minWidth: 0, gap: metrics.rowDetailGap },
});
