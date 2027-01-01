import { useState } from 'react';
import { Animated, Image, StyleSheet, Text, View, type ColorValue } from 'react-native';
import { Check, CircleAlert, Clock, Search, type LucideIcon } from 'lucide-react-native';

import { PressScale } from '@/features/shared';
import type { KaelApproval, KaelTask, KaelTaskStatus, KaelToolOutcome } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { AgentThinking } from './agent-thinking';
import { FadeIn } from './earnings-motion';
import { LedgerRow } from './ledger-row';
import { RequestPlaceConfirm } from './request-place';
import { kaelTaskImages } from './sidebar-icon-assets';
import { SlideToConfirm } from './slide-to-confirm';
import { supportStyles } from './support-shell';
import { useContentSwap } from './use-content-swap';
import type { KaelRunStep } from './use-kael-conversation';
import { WebSearchLog, type SearchStep } from './web-search-log';

const metrics = horizonLayout.kaelRuntime;
const motion = horizonLayout.kaelMotion;
const colors = horizonColors.kaelRuntime;

const kaelTaskStatusLabels: Readonly<Record<KaelTaskStatus, string>> = {
  pending: 'Chờ bắt đầu',
  running: 'Đang thực hiện',
  waiting_for_input: 'Cần thêm thông tin',
  waiting_for_approval: 'Chờ bạn xác nhận',
  paused: 'Tạm dừng',
  completed: 'Đã xong',
  failed: 'Không thành công',
  cancelled: 'Đã hủy',
};

type TaskResult = Pick<KaelTask, 'kind' | 'status' | 'summary'>;

function stoppedByUser({ kind, status, summary }: TaskResult): boolean {
  return kind !== 'service_request' && status === 'waiting_for_input' && summary.startsWith('Bạn đã dừng');
}

export function kaelTaskOutcome(task: TaskResult): string {
  const { kind, status, summary } = task;
  if (stoppedByUser(task)) return 'Đã dừng theo ý bạn';
  if (status === 'waiting_for_input' && summary.startsWith('Hệ thống chưa thực hiện')) return 'Chưa thực hiện được';
  if (status !== 'completed') return kaelTaskStatusLabels[status];
  const done = summary.split(/[;.,]/u)[0]?.trim() ?? '';
  if (kind === 'service_request') return done === 'Đã có đề xuất giá' ? done : 'Yêu cầu đã gửi';
  return done.startsWith('Đã ') && done.length <= metrics.taskOutcomeMax ? done : kaelTaskStatusLabels.completed;
}

const stalledStatuses: readonly KaelTaskStatus[] = ['running'];
const settledStatuses: readonly KaelTaskStatus[] = ['completed', 'cancelled'];

type TaskLook = Readonly<{ art: keyof typeof kaelTaskImages; color: ColorValue }>;

const activeLook: TaskLook = { art: 'working', color: colors.active };
const stalledLook: TaskLook = { art: 'reply', color: colors.yours };
const lapsedLook: TaskLook = { art: 'prepare', color: colors.yours };
const unclearLook: TaskLook = { art: 'unclear', color: colors.yours };

const taskLooks: Readonly<Record<KaelTaskStatus, TaskLook>> = {
  pending: { art: 'pending', color: colors.quiet },
  running: activeLook,
  waiting_for_input: { art: 'question', color: colors.yours },
  waiting_for_approval: { art: 'confirm', color: colors.yours },
  paused: { art: 'paused', color: colors.quiet },
  completed: { art: 'done', color: colors.done },
  failed: { art: 'failed', color: colors.failed },
  cancelled: { art: 'cancelled', color: colors.quiet },
};

const stepNotes: Readonly<Record<KaelToolOutcome, string | undefined>> = {
  succeeded: undefined, approval_required: 'Chờ bạn', failed: 'Chưa được', denied: 'Không được phép', unavailable: 'Chưa dùng được', uncertain: 'Chưa rõ',
};

const stepIcons: Readonly<Record<KaelToolOutcome, LucideIcon>> = {
  succeeded: Check, approval_required: Clock, failed: CircleAlert, denied: CircleAlert, unavailable: CircleAlert, uncertain: CircleAlert,
};

function finishedLabel(label: string): string {
  const action = label.replace(/^Đang /u, '');
  return action.charAt(0).toUpperCase() + action.slice(1);
}

export function finishedSteps(steps: readonly KaelRunStep[]): readonly SearchStep[] {
  const latest = new Map(steps.map(step => [step.tool, step]));
  return [...latest.values()].flatMap(step => step.outcome === null ? [] : [{
    id: step.id, label: finishedLabel(step.label), meta: step.reason === 'quantity_already_given' ? 'Đã có số lượng' : step.reason === 'invalid_arguments' ? 'Thông tin chưa hợp lệ' : stepNotes[step.outcome], icon: step.tool === 'web_search' && step.outcome === 'succeeded' ? Search : stepIcons[step.outcome],
  }]);
}

export function KaelRunActivity({ label, steps = [] }: { label: string; steps?: readonly KaelRunStep[] }) {
  const finished = finishedSteps(steps);
  return <View style={styles.activity}>
    {finished.length > 0 && <WebSearchLog steps={finished} revealed={finished.length} working={false}/>}
    <AgentThinking label={label}/>
  </View>;
}

function TaskRow({ look, title, status, divided }: { look: TaskLook; title: string; status: string; divided: boolean }) {
  const swap = useContentSwap(status, metrics.taskMotion);
  return <View accessible accessibilityLabel={`${title}: ${status}`} style={styles.taskRow}>
    <Animated.View style={swap}><Image accessibilityIgnoresInvertColors source={kaelTaskImages[look.art]} resizeMode="contain" style={styles.taskArt}/></Animated.View>
    <View style={[styles.taskCopy, divided && styles.taskRule]}>
      <Text style={styles.taskTitle}>{title}</Text>
      <Animated.View style={[styles.taskStatusSwap, swap]}><Text style={[styles.taskStatus, { color: look.color }]}>{status}</Text></Animated.View>
    </View>
  </View>;
}

type TaskListProps = { tasks: readonly KaelTask[]; processingTaskId?: string | null; processingLabel?: string | null; idle?: boolean; approvals?: readonly KaelApproval[] };

export function KaelTaskList({ tasks, processingTaskId = null, processingLabel = null, idle = false, approvals }: TaskListProps) {
  const [open, setOpen] = useState(false);
  if (tasks.length === 0) return null;
  const earlier = tasks.filter(task => settledStatuses.includes(task.status) && task.id !== processingTaskId).slice(0, -1);
  const folds = earlier.length >= metrics.taskFoldFrom;
  const shown = folds && !open ? tasks.filter(task => !earlier.includes(task)) : tasks;
  const foldLabel = open ? 'Thu gọn việc đã kết thúc' : `Xem ${earlier.length} việc đã kết thúc`;
  return <FadeIn><View accessibilityLabel="Việc Kael đang theo dõi" style={styles.tasks}>
    {folds && <PressScale accessibilityRole="button" accessibilityLabel={foldLabel} accessibilityState={{ expanded: open }} onPress={() => setOpen(value => !value)} style={styles.taskFold}>
      <Text style={styles.taskFoldText}>{foldLabel}</Text>
    </PressScale>}
    {shown.map((task, index) => {
      const transient = task.id === processingTaskId && processingLabel !== null;
      const stalled = idle && !transient && stalledStatuses.includes(task.status);
      const lapsed = idle && !transient && approvals !== undefined && task.status === 'waiting_for_approval' && !approvals.some(approval => approval.task_id === task.id);
      const uncertain = idle && !transient && approvals?.some(approval => approval.task_id === task.id && approval.kind === 'reconcile') === true;
      const look = transient ? activeLook : uncertain ? unclearLook : stalled ? stalledLook : lapsed ? lapsedLook : taskLooks[stoppedByUser(task) ? 'cancelled' : task.status];
      const label = transient ? processingLabel : uncertain ? 'Chưa rõ kết quả' : stalled ? 'Đang chờ bạn nhắn tiếp' : lapsed ? 'Cần chuẩn bị lại' : kaelTaskOutcome(task);
      return <TaskRow key={task.id} look={look} title={task.title} status={label} divided={folds || index > 0}/>;
    })}
  </View></FadeIn>;
}

type ApprovalProps = { approval: KaelApproval; userId?: string | null; disabled: boolean; onDecide: (approval: KaelApproval, approve: boolean) => void };

const detailOrder = ['Mã đơn', 'Công việc', 'Yêu cầu', 'Mô tả', 'Danh mục dịch vụ', 'Phạm vi', 'Phạm vi hiện tại', 'Phạm vi thợ đề nghị', 'Kết quả thợ gửi', 'Địa điểm', 'Thời gian mong muốn',
  'Giờ hẹn', 'Trạng thái hiện tại', 'Bước tiếp theo', 'Đề nghị', 'Nội dung yêu cầu', 'Lý do', 'Lý do khiếu nại', 'Quyết định của bạn', 'Ai cần đồng ý', 'Lịch hiện tại', 'Lịch đề nghị', 'Báo giá', 'Giá',
  'Giá đã thỏa thuận', 'Giá hiện tại', 'Giá đề nghị', 'Chênh lệch', 'Lý do của thợ', 'Khách muốn làm', 'Bạn xin đến lúc', 'Trùng lịch', 'Phiên bản', 'Hết hạn', 'Lời mời hết hạn', 'Lượt mời còn lại',
  'Cơ sở báo giá', 'Bảo hành', 'Điểm vi phạm', 'Sau khi xác nhận'];

function orderedDetails(details: KaelApproval['details']) {
  const rank = (label: string) => { const place = detailOrder.indexOf(label); return place < 0 ? detailOrder.length : place; };
  return Object.entries(details).sort(([first], [second]) => rank(first) - rank(second));
}

function ApprovalDetails({ approval }: { approval: KaelApproval }) {
  return <>
    <Text style={styles.cardTitle}>{approval.summary}</Text>
    <View>{orderedDetails(approval.details).map(([label, value]) => <LedgerRow key={label} label={label} value={value}/>)}</View>
  </>;
}

export function KaelApprovalCard({ approval, userId, disabled, onDecide }: ApprovalProps) {
  if (approval.kind === 'reconcile') {
    return <View accessibilityLabel={`Cần kiểm tra lại: ${approval.summary}`} style={styles.card}>
      <ApprovalDetails approval={approval}/>
      <Text style={styles.footnote}>{approval.tool === 'service_request_submit'
        ? 'Kiểm tra lại không gửi trùng. Bạn không cần xác nhận lại.'
        : 'Chưa rõ kết quả. Không cần xác nhận lại.'}</Text>
      <PressScale accessibilityRole="button" accessibilityLabel={`Kiểm tra lại ${approval.summary}`} accessibilityState={{ disabled }} disabled={disabled} onPress={() => onDecide(approval, true)} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>Kiểm tra lại</Text>
      </PressScale>
    </View>;
  }
  const confirmation = { label: 'Trượt để xác nhận', accessibilityLabel: `Xác nhận ${approval.summary}`, disabled };
  return <View accessibilityLabel={`Cần xác nhận: ${approval.summary}`} style={styles.card}>
    <ApprovalDetails approval={approval}/>
    <Text style={styles.footnote}>{approval.tool === 'service_request_submit' ? 'Chưa gửi cho đến khi bạn xác nhận.' : 'Chưa làm gì cho đến khi bạn xác nhận.'}</Text>
    {approval.tool === 'service_request_submit' && userId
      ? <RequestPlaceConfirm key={userId} userId={userId} submissionKey={approval.id} location={approval.details['Địa điểm'] ?? ''} {...confirmation} onReady={() => onDecide(approval, true)}/>
      : <SlideToConfirm {...confirmation} onConfirm={() => onDecide(approval, true)}/>}
    <PressScale accessibilityRole="button" accessibilityLabel="Không thực hiện" disabled={disabled} onPress={() => onDecide(approval, false)} style={styles.decline}>
      <Text style={styles.declineText}>Không thực hiện</Text>
    </PressScale>
  </View>;
}

export function KaelIncompleteNote() {
  return <Text style={styles.incomplete}>Phản hồi chưa hoàn tất</Text>;
}

const styles = StyleSheet.create({
  activity: { gap: metrics.cardGap, paddingVertical: motion.thinkingPaddingVertical },
  tasks: { paddingHorizontal: metrics.taskInset, borderRadius: metrics.taskRadius, borderCurve: 'continuous', backgroundColor: colors.cardSurface },
  taskFold: { minHeight: metrics.declineHeight, justifyContent: 'center' },
  taskFoldText: { color: colors.decline, fontSize: metrics.declineSize, fontWeight: metrics.declineWeight },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: metrics.taskRowGap },
  taskArt: { width: metrics.taskArt, height: metrics.taskArt },
  taskCopy: { flex: 1, minWidth: 0, paddingVertical: metrics.taskPaddingVertical },
  taskRule: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.rule },
  taskTitle: { color: colors.taskTitle, fontSize: metrics.taskTitleSize, lineHeight: metrics.taskTitleLineHeight, fontWeight: metrics.taskTitleWeight },
  taskStatusSwap: { transformOrigin: 'left center' },
  taskStatus: { fontSize: metrics.taskStatusSize, lineHeight: metrics.taskStatusLineHeight },
  card: { gap: metrics.cardGap, padding: metrics.cardPadding, borderRadius: metrics.cardRadius, borderCurve: 'continuous', backgroundColor: colors.cardSurface },
  cardTitle: { color: colors.title, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight },
  footnote: { color: colors.detailLabel, fontSize: metrics.detailLabelSize, lineHeight: metrics.detailLabelLineHeight },
  decline: { minHeight: metrics.declineHeight, alignItems: 'center', justifyContent: 'center' },
  declineText: { color: colors.decline, fontSize: metrics.declineSize, fontWeight: metrics.declineWeight },
  incomplete: { color: colors.incomplete, fontSize: metrics.incompleteSize, lineHeight: metrics.incompleteLineHeight },
});
