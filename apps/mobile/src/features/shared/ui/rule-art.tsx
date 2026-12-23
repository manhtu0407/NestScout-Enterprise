import type { ReactNode } from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { horizonLayout } from '@/theme/layout';

const ruleImages = {
  agreement: require('../../../../assets/rule-icons/agreement.png') as ImageSourcePropType,
  deadline: require('../../../../assets/rule-icons/deadline.png') as ImageSourcePropType,
  'debt-due': require('../../../../assets/rule-icons/debt-due.png') as ImageSourcePropType,
  district: require('../../../../assets/rule-icons/district.png') as ImageSourcePropType,
  'forget-location': require('../../../../assets/rule-icons/forget-location.png') as ImageSourcePropType,
  'labour-quote': require('../../../../assets/rule-icons/labour-quote.png') as ImageSourcePropType,
  'late-withdrawal': require('../../../../assets/rule-icons/late-withdrawal.png') as ImageSourcePropType,
  'light-clear': require('../../../../assets/rule-icons/light-clear.png') as ImageSourcePropType,
  'light-paused': require('../../../../assets/rule-icons/light-paused.png') as ImageSourcePropType,
  'light-warn': require('../../../../assets/rule-icons/light-warn.png') as ImageSourcePropType,
  materials: require('../../../../assets/rule-icons/materials.png') as ImageSourcePropType,
  milestones: require('../../../../assets/rule-icons/milestones.png') as ImageSourcePropType,
  'monthly-orders': require('../../../../assets/rule-icons/monthly-orders.png') as ImageSourcePropType,
  nearby: require('../../../../assets/rule-icons/nearby.png') as ImageSourcePropType,
  'no-show': require('../../../../assets/rule-icons/no-show.png') as ImageSourcePropType,
  'payment-receipt': require('../../../../assets/rule-icons/payment-receipt.png') as ImageSourcePropType,
  'qr-soon': require('../../../../assets/rule-icons/qr-soon.png') as ImageSourcePropType,
  'receipt-photo': require('../../../../assets/rule-icons/receipt-photo.png') as ImageSourcePropType,
  'referral-points': require('../../../../assets/rule-icons/referral-points.png') as ImageSourcePropType,
  retry: require('../../../../assets/rule-icons/retry.png') as ImageSourcePropType,
  'start-point': require('../../../../assets/rule-icons/start-point.png') as ImageSourcePropType,
  warranty: require('../../../../assets/rule-icons/warranty.png') as ImageSourcePropType,
};

export type RuleArtId = keyof typeof ruleImages;

export function RuleArt({ id }: { id: RuleArtId }) {
  return <Image accessibilityIgnoresInvertColors source={ruleImages[id]} resizeMode="contain" style={styles.art} />;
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
  line: { flexDirection: 'row', alignItems: 'center', gap: horizonLayout.requestsScreen.cardGap },
  copy: { flex: 1, minWidth: 0 },
});
