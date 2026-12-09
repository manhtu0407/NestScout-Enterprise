import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Icon, hasCommercialQuoteTerms, isDefinitiveFailure, isFixtureBasis, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { GuideTarget } from '@/features/onboarding';
import { formatMoney, type QuoteItem, type QuoteStatus } from './content';
import { workflowMessage } from './workflow-messages';
import { SlideToConfirm } from './slide-to-confirm';
import { SupportEmpty, SupportSection, SupportShell, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

type Decision = Exclude<QuoteStatus, 'pending'>;

type Props = { items?: readonly QuoteItem[]; onBack: () => void; onAskKael?: (quote: QuoteItem) => void; onDecide?: (quote: QuoteItem, status: Decision) => Promise<void> };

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
  const [confirming, setConfirming] = useState<string | null>(null);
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
      setFailure({ id, message: localize('Chưa thể cập nhật báo giá. Hãy mở lại mục này để thử lại.', "Could not update the quote. Reopen this section to try again.") });
      return;
    }
    if (status === 'accepted' && !hasCommercialQuoteTerms(quote.basis, quote.productionPriceVerified)) {
      setFailure({ id, message: acceptanceUnavailableMessage(quote.basis) });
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
      confirming={confirming === entry.quote.id}
      busy={busyId === entry.quote.id}
      canDecide={onDecide !== undefined}
      failure={failure?.id === entry.quote.id ? failure.message : null}
      onReview={() => setConfirming(entry.quote.id)}
      onCancelReview={() => setConfirming(null)}
      onDecide={decide}
      onAskKael={onAskKael}
    />
    </GuideTarget>
  );
  return (
    <SupportShell title={localize("Báo giá", "Quotes")} onBack={onBack}>
      {items.length === 0 ? (
        <SupportEmpty icon="receipt" title={localize("Chưa có báo giá", "No quotes yet")} body={localize("Báo giá cho yêu cầu của bạn sẽ hiện ở đây để bạn xem kỹ trước khi quyết định.", "Quotes for your requests will appear here so you can review them before deciding.")} />
      ) : (
        <>
          {waiting.length > 0 ? <SupportSection title={localize(`Chờ bạn quyết định · ${waiting.length}`, "Awaiting your decision · " + (waiting.length))}><View style={styles.list}>{waiting.map(render)}</View></SupportSection> : null}
          {expired.length > 0 ? <SupportSection title={localize("Đã hết hạn", "Expired")}><View style={styles.list}>{expired.map(render)}</View></SupportSection> : null}
          {answered.length > 0 ? <SupportSection title={localize("Đã trả lời", "Responded")}><View style={styles.list}>{answered.map(render)}</View></SupportSection> : null}
        </>
      )}
    </SupportShell>
  );
}

type CardProps = {
  entry: Entry;
  confirming: boolean;
  busy: boolean;
  canDecide: boolean;
  failure: string | null;
  onReview: () => void;
  onCancelReview: () => void;
  onDecide: (id: string, status: Decision) => void;
  onAskKael?: (quote: QuoteItem) => void;
};

function QuoteCard({ entry, confirming, busy, canDecide, failure, onReview, onCancelReview, onDecide, onAskKael }: CardProps) {
  const localize = useLocalizedCopy();
  const { quote, status, earlier } = entry;
  const recognised = isFixtureBasis(quote.basis);
  const verified = hasCommercialQuoteTerms(quote.basis, quote.productionPriceVerified);
  const amount = formatMoney(quote.amountMinor, quote.currency);
  return (
    <View style={styles.card}>
      <View style={styles.titleRow}>
        <Text numberOfLines={2} style={styles.requestTitle}>{quote.requestTitle}</Text>
        <View style={styles.versionChip}>
          <Text style={styles.versionText}>Phiên bản {quote.version}</Text>
        </View>
      </View>
      {!verified ? <Text style={styles.notice}>{recognised ? localize('Báo giá thử nghiệm.', "Test quote.") : quote.basis === 'kael_evidence' && status === 'pending' && !quote.expired ? localize('Đề xuất của Kael cần thợ xác nhận phạm vi và giá.', "A professional must confirm the scope and price of Kael’s proposal.") : localize('Chưa xác minh nguồn giá của báo giá này.', "The source of this quote’s price has not been verified.")}</Text> : null}
      {verified ? <View>
        <Text style={styles.label}>{localize("Giá báo", "Quoted price")}</Text>
        <Text accessibilityLabel={localize(`Giá báo ${amount}`, "Quoted price: " + (amount))} style={styles.amount}>{amount}</Text>
        {earlier && hasCommercialQuoteTerms(earlier.basis, earlier.productionPriceVerified)
          ? <Text style={styles.earlier}>Thay phiên bản {earlier.version} ({formatMoney(earlier.amountMinor, earlier.currency)})</Text> : null}
      </View> : null}
      <View>
        <Text style={styles.label}>{localize("Báo giá này gồm", "What this quote includes")}</Text>
        <Text style={styles.scope}>{quote.scope}</Text>
      </View>
      <View style={styles.expiryRow}>
        <Icon name="clock" size={metrics.noteIconSize} color={quote.expired ? colors.danger : colors.valid} />
        <Text style={[styles.expiry, quote.expired ? styles.expiryExpired : styles.expiryValid]}>{quote.expiresLabel}</Text>
      </View>
      <Text style={styles.changeNote}>{localize("Nếu phát sinh thêm việc hoặc đổi giá, bạn sẽ được hỏi và phải đồng ý trước.", "Any extra work or change in price requires your approval first.")}</Text>
      {failure ? <Text accessibilityLiveRegion="polite" style={[styles.changeNote, styles.expiryExpired]}>{failure}</Text> : null}
      {!canDecide && status === 'pending' ? <Text style={styles.changeNote}>{localize("Chưa thể cập nhật báo giá. Hãy mở lại mục này để thử lại.", "Could not update the quote. Reopen this section to try again.")}</Text> : null}
      {status === 'accepted' ? (
        <View style={styles.resultBlock}>
          <Badge label={localize("Đã chấp nhận", "Accepted")} tone="success" dot />
          <Text style={styles.changeNote}>{localize("Chấp nhận báo giá chưa thu tiền. Xem trạng thái yêu cầu để biết bước ghép thợ tiếp theo.", "Accepting a quote does not charge you. Check the request to see the next matching step.")}</Text>
        </View>
      ) : null}
      {status === 'rejected' ? (
        <Badge label={localize("Đã từ chối", "Declined")} tone="danger" dot />
      ) : null}
      {status === 'pending' && quote.expired && onAskKael ? (
        <PressScale accessibilityRole="button" accessibilityLabel={localize("Hỏi Kael về báo giá đã hết hạn", "Ask Kael about the expired quote")} onPress={() => onAskKael(quote)} style={supportStyles.secondary}>
          <Text style={supportStyles.secondaryLabel}>{localize("Hỏi Kael về báo giá mới", "Ask Kael about a new quote")}</Text>
        </PressScale>
      ) : null}
      {status === 'pending' && !quote.expired && !confirming ? (
        <View style={styles.actions}>
          <PressScale accessibilityRole="button" accessibilityLabel={localize(`Từ chối báo giá phiên bản ${quote.version}`, "Decline quote version " + (quote.version))} accessibilityState={{ disabled: busy || !canDecide }} disabled={busy || !canDecide} onPress={() => onDecide(quote.id, 'rejected')} style={supportStyles.secondary} wrapperStyle={styles.action}>
            <Text style={supportStyles.secondaryLabel}>{localize("Từ chối", "Decline")}</Text>
          </PressScale>
          <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xem chi tiết báo giá phiên bản ${quote.version}`, "View details for quote version " + (quote.version))} onPress={onReview} style={supportStyles.primary} wrapperStyle={styles.action}>
            <Text style={supportStyles.primaryLabel}>{localize("Xem chi tiết", "View details")}</Text>
          </PressScale>
        </View>
      ) : null}
      {status === 'pending' && !quote.expired && confirming ? (
        <View style={styles.consent}>
          <Text style={styles.consentTitle}>{verified ? localize("Trước khi chấp nhận", "Before accepting") : localize("Trạng thái báo giá", "Quote status")}</Text>
          {verified ? (
            <>
              <Text style={styles.consentLine}>• Bạn đồng ý với phạm vi và số tiền {amount} ở trên.</Text>
              <Text style={styles.consentLine}>{localize("• Chấp nhận chưa thu tiền. Chỉ khoản thanh toán được hệ thống xác minh mới được ghi nhận.", "• Accepting does not charge you. Only verified payments are recorded.")}</Text>
              <Text style={styles.consentLine}>{localize("• Chưa có thợ được giao. Việc ghép thợ phụ thuộc vào trạng thái điều phối của yêu cầu.", "• A professional has not been assigned yet. Check the request for matching updates.")}</Text>
              {canDecide ? <SlideToConfirm label={localize("Trượt để chấp nhận", "Slide to accept")} accessibilityLabel={localize(`Xác nhận chấp nhận báo giá ${amount}`, "Confirm acceptance of quote for " + (amount))} disabled={busy} onConfirm={() => onDecide(quote.id, 'accepted')} /> : null}
            </>
          ) : <>
            <AcceptanceLock reason={acceptanceUnavailableMessage(quote.basis)} />
            {onAskKael ? (
              <PressScale accessibilityRole="button" accessibilityLabel={localize("Hỏi Kael về giá chính thức của báo giá này", "Ask Kael for a verified price for this quote")} onPress={() => onAskKael(quote)} style={supportStyles.primary}>
                <Text style={supportStyles.primaryLabel}>{localize("Hỏi Kael về giá chính thức", "Ask Kael for a verified price")}</Text>
              </PressScale>
            ) : null}
          </>}
          <PressScale accessibilityRole="button" accessibilityLabel={localize("Quay lại, chưa chấp nhận", "Go back without accepting")} accessibilityState={{ disabled: busy }} disabled={busy} onPress={onCancelReview} style={supportStyles.secondary}>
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

function acceptanceUnavailableMessage(basis: string): string {
  return isFixtureBasis(basis)
    ? 'Đây là báo giá thử nên chưa thể chấp nhận. Bạn chỉ chấp nhận được khi có giá chính thức đã xác minh.'
    : 'Chưa thể chấp nhận vì giá này chưa được xác minh là giá chính thức.';
}

const styles = StyleSheet.create({
  list: { gap: metrics.workerCardListGap },
  card: { padding: metrics.workerCardPadding, gap: metrics.workerCardGap, borderRadius: metrics.workerCardRadius, backgroundColor: colors.cardFill },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: metrics.rowGap },
  requestTitle: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.workerNameSize, fontWeight: metrics.workerNameWeight },
  versionChip: { minHeight: metrics.quoteVersionHeight, paddingHorizontal: metrics.statusChipPaddingHorizontal, borderRadius: metrics.statusChipRadius, backgroundColor: colors.tileFill, justifyContent: 'center' },
  versionText: { color: colors.sectionTitle, fontSize: metrics.quoteLabelSize, fontWeight: metrics.heroChipWeight },
  notice: { color: colors.sectionTitle, fontSize: metrics.quoteLabelSize, lineHeight: metrics.quoteNoteLineHeight },
  label: { color: colors.sectionTitle, fontSize: metrics.quoteLabelSize, fontWeight: metrics.fieldLabelWeight, marginBottom: metrics.rowDetailGap },
  amount: { color: horizonColors.text, fontSize: metrics.quoteAmountSize, fontWeight: metrics.priceWeight, letterSpacing: metrics.quoteAmountTracking, fontVariant: ['tabular-nums'] },
  earlier: { color: horizonColors.muted, fontSize: metrics.quoteLabelSize, marginTop: metrics.rowDetailGap },
  scope: { color: horizonColors.text, fontSize: metrics.quoteScopeSize, lineHeight: metrics.quoteScopeLineHeight },
  expiryRow: { flexDirection: 'row', alignItems: 'center', gap: metrics.noteGap },
  expiry: { flex: 1, color: horizonColors.muted, fontSize: metrics.noteSize },
  expiryExpired: { color: colors.danger },
  expiryValid: { color: colors.valid },
  changeNote: { color: horizonColors.muted, fontSize: metrics.quoteLabelSize, lineHeight: metrics.quoteNoteLineHeight },
  actions: { flexDirection: 'row', gap: metrics.buttonGap },
  action: { flex: 1 },
  disabled: { opacity: metrics.saveDisabledOpacity },
  consent: { gap: metrics.consentGap, padding: metrics.consentPadding, borderRadius: metrics.consentRadius, backgroundColor: colors.searchFill },
  consentTitle: { color: horizonColors.text, fontSize: metrics.quoteScopeSize, fontWeight: metrics.fieldLabelWeight },
  consentLine: { color: horizonColors.text, fontSize: metrics.noteSize, lineHeight: metrics.rowDetailLineHeight },
  resultBlock: { gap: metrics.consentGap },
  lock: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.noteGap, padding: metrics.consentPadding, borderRadius: metrics.consentRadius, backgroundColor: colors.tileFill },
  lockCopy: { flex: 1, minWidth: 0, gap: metrics.rowDetailGap },
});
