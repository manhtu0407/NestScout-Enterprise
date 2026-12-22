import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { DateCalendar, dayLabel } from '@/features/shared';
import { TimePicker } from './time-picker';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;
const reply = horizonColors.kaelReply;
const rich = horizonLayout.kaelRichReply;
const webReset = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0 } as const, default: undefined });
const otherId = 'other';

export type QuestionOption = Readonly<{ id: string; label: string }>;

export type DatePicking = Readonly<{ today?: Date; isUnavailable?: (date: Date) => boolean }>;

type Props = {
  question: string;
  hint?: string;
  options: readonly QuestionOption[];
  date?: DatePicking;
  progress?: Readonly<{ index: number; total: number }>;
  onAnswer: (answer: string) => void;
  onSkip?: () => void;
};

export function QuestionCard({ question, hint, options, date, progress, onAnswer, onSkip }: Props) {
  const [picked, setPicked] = useState<Date | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const label = date !== undefined ? (picked === null ? '' : `Thợ đến ${dayLabel(picked)}${time === null ? '' : ` lúc ${time}`}`) : selected === otherId ? other.trim() : options.find(option => option.id === selected)?.label ?? '';
  const ready = date !== undefined ? picked !== null : selected !== null && label !== '';
  const submit = () => {
    if (!ready) return;
    setAnswer(label);
    onAnswer(label);
  };
  if (answer !== null) {
    return <View accessibilityLiveRegion="polite" style={[styles.root, styles.answered]}>
      <Text style={styles.question}>{question}</Text>
      <View style={styles.answerRow}>
        <View style={styles.answerMark}><Check size={12} color={colors.solidFg} strokeWidth={3}/></View>
        <Text style={styles.answerText}>{answer}</Text>
      </View>
    </View>;
  }
  return <View style={styles.root}>
    {progress !== undefined && <View accessibilityLabel={`Câu ${progress.index} trên ${progress.total}`} style={styles.dots}>
      {Array.from({ length: progress.total }, (_, index) => <View key={index} style={[styles.pip, index < progress.index && styles.pipOn]}/>)}
    </View>}
    <Text style={styles.question}>{question}</Text>
    {hint !== undefined && <Text style={styles.hint}>{hint}</Text>}
    {date !== undefined ? <>
      <DateCalendar value={picked} onChange={setPicked} today={date.today} isUnavailable={date.isUnavailable}/>
      <TimePicker label="Giờ hẹn" value={time} onChange={setTime} minuteStep={30} placeholder="Chọn giờ (không bắt buộc)" />
    </> : <>
    <View style={styles.options}>
      {[...options, { id: otherId, label: 'Khác…' }].map(option => {
        const on = option.id === selected;
        return <Pressable key={option.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setSelected(option.id)} style={({ pressed }) => [styles.option, pressed && styles.optionPressed, on && styles.optionOn]}>
          <Text style={[styles.optionText, on && styles.optionTextOn]}>{option.label}</Text>
        </Pressable>;
      })}
    </View>
    {selected === otherId && <TextInput accessibilityLabel="Câu trả lời khác" value={other} onChangeText={setOther} placeholder="Mô tả thêm cho Kael" placeholderTextColor={colors.faint} autoFocus style={[styles.input, webReset]}/>}
    </>}
    <View style={styles.actions}>
      {onSkip !== undefined && <Pressable accessibilityRole="button" onPress={onSkip} style={styles.skip}><Text style={styles.skipText}>Bỏ qua</Text></Pressable>}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: !ready }} disabled={!ready} onPress={submit} style={[styles.submit, ready && styles.submitReady]}>
        <Text style={[styles.submitText, ready && styles.submitTextReady]}>Trả lời</Text>
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: rich.blockGap },
  answered: { gap: metrics.rowGap },
  dots: { flexDirection: 'row', gap: metrics.quarter },
  pip: { width: metrics.pipWidth, height: metrics.pipHeight, borderRadius: metrics.pillRadius, backgroundColor: colors.border },
  pipOn: { backgroundColor: colors.accent },
  question: { color: reply.ink, fontSize: rich.leadSize, fontWeight: rich.leadWeight, lineHeight: rich.leadLineHeight, letterSpacing: rich.leadTracking },
  hint: { color: colors.muted, fontSize: metrics.captionSize },
  options: { gap: metrics.tiny, borderRadius: rich.optionsRadius, overflow: 'hidden' },
  option: { minHeight: metrics.questionOptionMin, justifyContent: 'center', paddingVertical: metrics.taskPadding, paddingHorizontal: metrics.padding, borderRadius: metrics.quarter, backgroundColor: reply.optionFill },
  optionPressed: { transform: [{ scale: rich.optionPressScale }] },
  optionOn: { backgroundColor: reply.selected },
  optionText: { color: reply.ink, fontSize: metrics.inputFont, lineHeight: metrics.bodyLine },
  optionTextOn: { color: reply.selectedText, fontWeight: metrics.titleWeight },
  input: { minHeight: metrics.questionInputMin, paddingHorizontal: metrics.taskPadding, borderRadius: metrics.questionOptionRadius, borderWidth: metrics.hair, borderColor: colors.accent, color: colors.text, fontSize: metrics.bodySize },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: metrics.rowGap },
  skip: { paddingHorizontal: metrics.taskPadding, height: metrics.questionOptionMin, justifyContent: 'center' },
  skipText: { color: colors.muted, fontSize: metrics.bodySize },
  submit: { paddingHorizontal: metrics.submitPaddingX, height: metrics.questionOptionMin, borderRadius: metrics.questionOptionRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.neutralBg },
  submitReady: { backgroundColor: colors.solidBg },
  submitText: { color: colors.faint, fontSize: metrics.bodySize, fontWeight: metrics.titleWeight },
  submitTextReady: { color: colors.solidFg },
  answerRow: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap },
  answerMark: { width: metrics.radioSize, height: metrics.radioSize, borderRadius: metrics.pillRadius, backgroundColor: colors.successFg, alignItems: 'center', justifyContent: 'center' },
  answerText: { color: colors.text, fontSize: metrics.bodySize, fontWeight: metrics.titleWeight },
});
