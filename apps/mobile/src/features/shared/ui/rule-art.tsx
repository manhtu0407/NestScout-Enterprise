import type { ReactNode } from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { horizonLayout } from '@/theme/layout';

const ruleImages = {
  adult: require('../../../../assets/panel-icons/account.png') as ImageSourcePropType,
  agreement: require('../../../../assets/rule-icons/agreement.png') as ImageSourcePropType,
  'conduct-clear': require('../../../../assets/rule-icons/conduct-clear.png') as ImageSourcePropType,
  'conduct-paused': require('../../../../assets/rule-icons/conduct-paused.png') as ImageSourcePropType,
  'conduct-warn': require('../../../../assets/rule-icons/conduct-warn.png') as ImageSourcePropType,
  deadline: require('../../../../assets/rule-icons/deadline.png') as ImageSourcePropType,
  'debt-due': require('../../../../assets/rule-icons/debt-due.png') as ImageSourcePropType,
  district: require('../../../../assets/rule-icons/district.png') as ImageSourcePropType,
  'forget-location': require('../../../../assets/rule-icons/forget-location.png') as ImageSourcePropType,
  'labour-quote': require('../../../../assets/rule-icons/labour-quote.png') as ImageSourcePropType,
  'late-withdrawal': require('../../../../assets/rule-icons/late-withdrawal.png') as ImageSourcePropType,
  materials: require('../../../../assets/rule-icons/materials.png') as ImageSourcePropType,
  milestones: require('../../../../assets/rule-icons/milestones.png') as ImageSourcePropType,
  nearby: require('../../../../assets/rule-icons/nearby.png') as ImageSourcePropType,
  'no-show': require('../../../../assets/rule-icons/no-show.png') as ImageSourcePropType,
  'payment-receipt': require('../../../../assets/sidebar-icons/payout-receipt.png') as ImageSourcePropType,
  'qr-soon': require('../../../../assets/sidebar-icons/payout-qr.png') as ImageSourcePropType,
  'receipt-photo': require('../../../../assets/rule-icons/receipt-photo.png') as ImageSourcePropType,
  'referral-points': require('../../../../assets/sidebar-icons/invite-gift.png') as ImageSourcePropType,
  retry: require('../../../../assets/sidebar-icons/payout-reload.png') as ImageSourcePropType,
  'start-point': require('../../../../assets/rule-icons/start-point.png') as ImageSourcePropType,
  warranty: require('../../../../assets/rule-icons/warranty.png') as ImageSourcePropType,
};

export type RuleArtId = keyof typeof ruleImages;

export function RuleArt({ id, hero = false }: { id: RuleArtId; hero?: boolean }) {
  return <Image accessibilityIgnoresInvertColors source={ruleImages[id]} resizeMode="contain" style={hero ? styles.hero : styles.art} />;
}

export function RuleLine({ id, children }: { id: RuleArtId; children: ReactNode }) {
  return (
    <View style={styles.line}>
      <RuleArt id={id} />
      <View style={styles.copy}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  art: { width: horizonLayout.supportScreens.rowArtSize, height: horizonLayout.supportScreens.rowArtSize },
  hero: { width: horizonLayout.workerEarningsScreenStyle.heroArtSize, height: horizonLayout.workerEarningsScreenStyle.heroArtSize },
  line: { flexDirection: 'row', alignItems: 'center', gap: horizonLayout.requestsScreen.cardGap },
  copy: { flex: 1, minWidth: 0 },
});
