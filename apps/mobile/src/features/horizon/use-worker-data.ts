import { useCallback, useEffect, useState } from 'react';

import {
  WorkflowError, acceptOffer, addWorkerCertificate, advanceJob, declineOffer, pauseJob, proposeScope, markNotificationsRead, readNotifications, readWorkerEarnings, readWorkerJobCards, readWorkerPayout, readWorkerProfile, readWorkerSnapshot,
  removeWorkerCertificate, removeWorkerDocument, removeWorkerPayout, saveWorkerPayout, releaseJob, releaseOfferHold, reportJob, requestResume, saveWorkerCoverage, saveWorkerProfile, setWorkerAccepting, submitWork, uploadWorkerDocument,
  type CustomerNotification, type WorkerEarningRecord, type WorkerJobCard, type WorkerPayoutRecord, type WorkerProfileRecord,
} from '@/features/shared';

import type { WorkerCommand } from './worker-jobs';
import type { WorkerPayoutCommand } from './worker-payout';
import type { WorkerProfileCommand } from './worker-profile';
import type { WorkerSnapshot } from './worker-views';

export type WorkerDataStatus = 'idle' | 'loading' | 'ready' | 'error';

export type WorkerDataSource = 'snapshot' | 'cards' | 'profile' | 'earnings' | 'notifications';

export type WorkerData = { snapshot: WorkerSnapshot; cards: readonly WorkerJobCard[]; profile: WorkerProfileRecord | null; earnings: readonly WorkerEarningRecord[]; payout: WorkerPayoutRecord | null; payoutUnavailable?: boolean; notifications: readonly CustomerNotification[]; unavailable?: readonly WorkerDataSource[] };

const emptyData: WorkerData = { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], payout: null, notifications: [] };

export type WorkerDataController = {
  data: WorkerData;
  status: WorkerDataStatus;
  loaded: boolean;
  refresh: () => void;
  perform: (id: string, command: WorkerCommand) => Promise<string>;
  performProfile: (command: WorkerProfileCommand) => Promise<string>;
  performPayout: (command: WorkerPayoutCommand) => Promise<string>;
  markRead: (ids: readonly string[]) => Promise<void>;
};

async function loadAll(userId: string, signal: AbortSignal): Promise<WorkerData> {
  const settle = <T,>(promise: Promise<T>) => promise.then(value => ({ ok: true as const, value }), () => ({ ok: false as const }));
  const [snapshot, cards, profile, earnings, payout, notifications] = await Promise.all([
    settle(readWorkerSnapshot(userId, signal)), settle(readWorkerJobCards(userId, signal)), settle(readWorkerProfile(userId, signal)),
    settle(readWorkerEarnings(userId, signal)), settle(readWorkerPayout(userId, signal)), settle(readNotifications(userId, signal, 'worker')),
  ]);
  const unavailable: WorkerDataSource[] = [];
  if (!snapshot.ok) unavailable.push('snapshot');
  if (!cards.ok) unavailable.push('cards');
  if (!profile.ok) unavailable.push('profile');
  if (!earnings.ok) unavailable.push('earnings');
  if (!notifications.ok) unavailable.push('notifications');
  return { snapshot: snapshot.ok ? snapshot.value : emptyData.snapshot, cards: cards.ok ? cards.value : [], profile: profile.ok ? profile.value : null,
    earnings: earnings.ok ? earnings.value : [], payout: payout.ok ? payout.value : null, ...(!payout.ok ? { payoutUnavailable: true } : {}),
    notifications: notifications.ok ? notifications.value : [], unavailable };
}

type Loaded = { owner: string | null; data: WorkerData; loaded: boolean };

const emptyLoaded: Loaded = { owner: null, data: emptyData, loaded: false };

const accepted = 'Đã nhận việc. Xem trong mục Đã nhận.';
const held = 'Đã giữ chỗ cho khách. Đơn chưa được xác nhận; chờ khách đặt cọc và hệ thống xác minh thanh toán.';
const steps = ['Đang đến', 'Đã đến nơi'];

export function useWorkerData(userId: string | null): WorkerDataController {
  const [loaded, setLoaded] = useState<Loaded>(emptyLoaded);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const current = loaded.owner === userId ? loaded : emptyLoaded;
  const status: WorkerDataStatus = userId === null ? 'idle' : failedFor === userId ? 'error' : current.loaded ? 'ready' : 'loading';

  const refresh = useCallback(() => {
    setFailedFor(null);
    setReloadKey(key => key + 1);
  }, []);

  useEffect(() => {
    if (userId === null) return undefined;
    const controller = new AbortController();
    loadAll(userId, controller.signal).then(
      next => {
        if (controller.signal.aborted) return;
        setLoaded({ owner: userId, data: next, loaded: true });
        setFailedFor(null);
      },
      () => {
        if (!controller.signal.aborted) setFailedFor(userId);
      },
    );
    return () => controller.abort();
  }, [userId, reloadKey]);

  useEffect(() => {
    if (userId === null || !current.loaded) return undefined;
    const now = Date.now();
    const deadlines = current.data.snapshot.offers.map(offer => Date.parse(offer.expires_at))
      .filter(deadline => Number.isFinite(deadline) && deadline > now);
    if (deadlines.length === 0) return undefined;
    const timeout = setTimeout(refresh, Math.min(Math.min(...deadlines) - now + 1000, 2 ** 31 - 1));
    return () => clearTimeout(timeout);
  }, [userId, current.loaded, current.data.snapshot.offers, refresh]);

  const perform = useCallback(async (id: string, command: WorkerCommand): Promise<string> => {
    if (userId === null) throw new WorkflowError('forbidden');
    const { snapshot } = current.data;
    const signal = new AbortController().signal;
    try {
      if (command.type === 'accept' || command.type === 'decline' || command.type === 'releaseHold') {
        const offer = snapshot.offers.find(item => item.invitation_id === id);
        if (!offer) throw new WorkflowError('unavailable');
        if (command.type === 'accept') {
          const kind = await acceptOffer(userId, offer, signal);
          return kind === 'hold' ? held : accepted;
        }
        if (command.type === 'releaseHold') {
          await releaseOfferHold(userId, offer.invitation_id, signal);
          return 'Đã hủy giữ chỗ. Khách chưa được yêu cầu thanh toán.';
        }
        await declineOffer(userId, offer, signal);
        return 'Đã từ chối lời mời này.';
      }
      const job = snapshot.jobs.find(item => item.job_id === id);
      if (!job) throw new WorkflowError('unavailable');
      switch (command.type) {
        case 'advance': {
          const next = job.stage === 'assigned' ? 'en_route' : job.stage === 'en_route' ? 'arrived' : job.stage === 'arrived' ? 'working' : null;
          if (next === null) throw new WorkflowError('rejected');
          await advanceJob(userId, job, next, signal);
          return next === 'working' ? 'Đã bắt đầu làm. Xem trong mục Đang làm.' : `Đã cập nhật: ${steps[next === 'en_route' ? 0 : 1]}.`;
        }
        case 'pause':
          await pauseJob(userId, job, command.category, signal);
          return command.category === 'safety_concern'
            ? 'Đã tạm dừng vì lo ngại an toàn. Việc này không thể làm tiếp.'
            : 'Đã tạm dừng việc. Muốn làm tiếp cần khách đồng ý.';
        case 'resume':
          await requestResume(userId, job, signal);
          return 'Đã gửi yêu cầu làm tiếp. Chờ khách đồng ý.';
        case 'submit':
          await submitWork(userId, id, job.version, command.key, command.evidence, signal);
          return 'Đã nộp kết quả. Chờ khách duyệt.';
        case 'propose':
          await proposeScope(userId, id, job.version, command.key, command.scope, command.amount, command.rationale, signal);
          return 'Đã gửi đề xuất đổi phạm vi. Chờ khách quyết định.';
        case 'release':
          await releaseJob(userId, job, command.reason, command.key, signal);
          return 'Đã rút khỏi việc này. Hãy theo dõi trạng thái điều phối.';
        default:
          await reportJob(userId, id, job.version, command.key, command.kind, command.details, signal);
          return command.kind === 'delay' ? 'Đã ghi nhận báo chậm. Không có khoản phí hay thay đổi lịch tự động.' : 'Đã ghi nhận khách không trả lời.';
      }
    } finally {
      refresh();
    }
  }, [current.data, refresh, userId]);

  const performProfile = useCallback(async (command: WorkerProfileCommand): Promise<string> => {
    if (userId === null) throw new WorkflowError('forbidden');
    const signal = new AbortController().signal;
    try {
      switch (command.type) {
        case 'save': {
          const { draft } = command;
          await saveWorkerProfile(userId, {
            display_name: draft.name, trade: draft.trade, area: draft.area, experience_years: draft.experienceYears, about: draft.about, skills: draft.skills,
          }, signal);
          return 'Đã lưu hồ sơ nghề.';
        }
        case 'coverage':
          await saveWorkerCoverage(userId, command.radiusKm, command.serviceIds, signal);
          return 'Đã lưu khu vực và dịch vụ nhận.';
        case 'accepting':
          await setWorkerAccepting(userId, command.accepting, signal);
          return command.accepting ? 'Đã bật nhận việc.' : 'Đã tắt nhận việc.';
        case 'addCertificate':
          await addWorkerCertificate(userId, command.title, signal);
          return 'Đã thêm chứng chỉ. Khách chỉ thấy chứng chỉ sau khi được xác minh.';
        case 'addDocument':
          await uploadWorkerDocument(userId, command.kind, command.file, command.title, signal);
          return command.kind === 'identity' ? 'Đã tải giấy tờ lên. Hồ sơ chờ xác minh.' : 'Đã tải tệp lên. Khách chỉ thấy sau khi được xác minh.';
        case 'removeDocument':
          await removeWorkerDocument(userId, command.id, signal);
          return 'Đã xóa tệp.';
        default:
          await removeWorkerCertificate(userId, command.id, signal);
          return 'Đã xóa chứng chỉ.';
      }
    } finally {
      refresh();
    }
  }, [refresh, userId]);

  const performPayout = useCallback(async (command: WorkerPayoutCommand): Promise<string> => {
    if (userId === null) throw new WorkflowError('forbidden');
    const signal = new AbortController().signal;
    try {
      if (command.type === 'save') {
        await saveWorkerPayout(userId, command.draft.input, command.draft.qr, command.existingQrPath, signal);
        return 'Đã lưu tài khoản nhận tiền. Chờ xác minh.';
      }
      await removeWorkerPayout(userId, signal);
      return 'Đã xóa tài khoản nhận tiền.';
    } finally {
      refresh();
    }
  }, [refresh, userId]);

  const markRead = useCallback(async (ids: readonly string[]): Promise<void> => {
    if (userId === null) throw new WorkflowError('forbidden');
    const targets = new Set(ids);
    const readAt = new Date().toISOString();
    setLoaded(previous => previous.owner === userId
      ? { ...previous, data: { ...previous.data, notifications: previous.data.notifications.map(item => (targets.has(item.id) && item.read_at === null ? { ...item, read_at: readAt } : item)) } }
      : previous);
    try {
      await markNotificationsRead(userId, ids, new AbortController().signal);
    } catch (error) {
      refresh();
      throw error;
    }
  }, [refresh, userId]);

  return { data: current.data, status, loaded: current.loaded, refresh, perform, performProfile, performPayout, markRead };
}
