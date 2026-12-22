import { Image, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatRating, minReviewsToShowRating, type WorkerReview, type WorkerStrength } from './content';
import { sidebarIconImageFor } from './sidebar-icon-assets';
import { SupportCard, SupportRow, SupportSection } from './support-shell';
import type { WorkerProfileView } from './worker-profile';

const metrics = horizonLayout.workerReviews;
const support = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

function rowArt(id: 'saved' | 'worker-reviews') {
  const source = sidebarIconImageFor(id);
  return source === undefined ? undefined : <Image accessibilityIgnoresInvertColors source={source} resizeMode="contain" style={styles.rowArt} />;
}

function starWidth(value: number, index: number): number {
  const filled = Math.max(0, Math.min(1, value - index));
  return metrics.star * filled;
}

function Stars({ value }: { value: number }) {
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`Điểm trung bình: ${formatRating(value)} trên ${metrics.starCount} sao`} style={styles.stars}>
      {Array.from({ length: metrics.starCount }, (_, index) => (
        <View key={index}>
          <Icon name="star" size={metrics.star} color={colors.strengthTrack} fill={colors.strengthTrack} />
          <View style={[styles.starFill, { width: starWidth(value, index) }]}>
            <Icon name="star" size={metrics.star} color={colors.ratingStar} fill={colors.ratingStar} />
          </View>
        </View>
      ))}
    </View>
  );
}

function RatedSummary({ count, average }: { count: number; average: number }) {
  return (
    <View style={[styles.summary, styles.rated]}>
      <View>
        <Text style={styles.score}>{formatRating(average)}</Text>
        <Text style={styles.caption}>trên {metrics.starCount}</Text>
      </View>
      <View style={styles.ratedSide}>
        <Stars value={average} />
        <Text style={styles.caption}>{count} đánh giá</Text>
      </View>
    </View>
  );
}

function PendingSummary({ count }: { count: number }) {
  return (
    <View style={[styles.summary, styles.pending]}>
      <View style={styles.pendingHead}>
        <Text style={styles.pendingTitle}>Chưa đủ</Text>
        <Text style={styles.pendingCount}>{count}/{minReviewsToShowRating}</Text>
      </View>
      <View accessible accessibilityRole="image" accessibilityLabel={`Đã có ${count} trên ${minReviewsToShowRating} đánh giá cần để hiện điểm`} style={styles.steps}>
        {Array.from({ length: minReviewsToShowRating }, (_, index) => <View key={index} style={[styles.step, index < count && styles.stepDone]} />)}
      </View>
      <Text style={styles.caption}>Còn {minReviewsToShowRating - count} đánh giá nữa để hiện điểm cho khách xem.</Text>
    </View>
  );
}

function Strength({ strength, total }: { strength: WorkerStrength; total: number }) {
  return (
    <View style={styles.strength}>
      <View style={styles.line}>
        <Text style={styles.name}>{strength.label}</Text>
        <Text style={styles.caption}>{strength.count} khách khen</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.bar, { flex: strength.count }]} />
        <View style={{ flex: Math.max(total - strength.count, 0) }} />
      </View>
    </View>
  );
}

function Review({ review }: { review: WorkerReview }) {
  return (
    <View style={styles.review}>
      <View style={styles.line}>
        <Text style={styles.name}>{review.author}</Text>
        <Text style={styles.caption}>{review.time}</Text>
      </View>
      <Text style={styles.caption}>{review.service}</Text>
      {review.text ? <Text style={styles.reviewText}>{review.text}</Text> : null}
    </View>
  );
}

export function WorkerReviewsTab({ profile }: { profile: WorkerProfileView }) {
  const count = profile.reviewCount;
  const rated = count >= minReviewsToShowRating;
  return (
    <>
      <SupportSection title="Điểm trung bình">
        {rated ? <RatedSummary count={count} average={profile.ratingAverage} /> : <PendingSummary count={count} />}
      </SupportSection>
      <SupportSection title="Điểm mạnh khách khen">
        <SupportCard flush>
          {rated && profile.strengths.length > 0
            ? profile.strengths.map(strength => <Strength key={strength.label} strength={strength} total={count} />)
            : <SupportRow leading={rowArt('saved')} title="Chưa có điểm mạnh" detail={rated ? 'Khách chưa chọn điểm mạnh nào.' : `Hiện khi bạn có ít nhất ${minReviewsToShowRating} đánh giá từ khách.`} />}
        </SupportCard>
      </SupportSection>
      <SupportSection title="Nhận xét gần đây">
        <SupportCard flush>
          {profile.reviews.length > 0
            ? profile.reviews.map(review => <Review key={review.id} review={review} />)
            : <SupportRow leading={rowArt('worker-reviews')} title="Chưa có nhận xét nào." detail="Lời khách viết sau mỗi việc sẽ nằm ở đây." />}
        </SupportCard>
      </SupportSection>
    </>
  );
}

const styles = StyleSheet.create({
  rowArt: { width: support.rowArtSize, height: support.rowArtSize },
  summary: { paddingHorizontal: support.rowPaddingHorizontal, paddingVertical: metrics.paddingVertical, borderRadius: support.cardRadius, borderCurve: 'continuous', backgroundColor: colors.cardFill },
  rated: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: support.rowGap },
  ratedSide: { alignItems: 'flex-end', gap: metrics.gap },
  score: { color: horizonColors.text, fontSize: metrics.scoreSize, lineHeight: metrics.scoreLine, letterSpacing: metrics.scoreTracking, fontWeight: metrics.scoreWeight, fontVariant: ['tabular-nums'] },
  caption: { color: colors.sectionTitle, fontSize: support.rowDetailSize, lineHeight: support.rowDetailLineHeight, fontVariant: ['tabular-nums'] },
  stars: { flexDirection: 'row', gap: metrics.starGap },
  starFill: { position: 'absolute', left: 0, top: 0, height: metrics.star, overflow: 'hidden' },
  pending: { gap: metrics.pendingGap },
  pendingHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  pendingTitle: { color: horizonColors.text, fontSize: metrics.pendingSize, lineHeight: metrics.pendingLine, letterSpacing: metrics.pendingTracking, fontWeight: metrics.scoreWeight },
  pendingCount: { color: colors.sectionTitle, fontSize: support.workerStatValueSize, fontWeight: support.rowTitleWeight, fontVariant: ['tabular-nums'] },
  steps: { flexDirection: 'row', gap: metrics.stepGap },
  step: { flex: 1, height: metrics.track, borderRadius: metrics.track, backgroundColor: colors.strengthTrack },
  stepDone: { backgroundColor: colors.strengthBar },
  line: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: support.rowGap },
  name: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: support.rowTitleSize, fontWeight: support.rowTitleWeight },
  strength: { gap: metrics.gap, paddingHorizontal: support.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  track: { flexDirection: 'row', height: metrics.track, borderRadius: metrics.track, backgroundColor: colors.strengthTrack, overflow: 'hidden' },
  bar: { borderRadius: metrics.track, backgroundColor: colors.strengthBar },
  review: { gap: support.rowDetailGap, paddingHorizontal: support.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  reviewText: { color: horizonColors.text, fontSize: support.rowTitleSize, lineHeight: metrics.reviewLine, marginTop: metrics.reviewTop },
});
