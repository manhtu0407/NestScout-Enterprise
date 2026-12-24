import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  AuthSessionError, WorkerSnapshotChangedError, WorkflowError, acceptOffer, addWorkerCertificate, advanceJob, declineOffer, pauseJob, proposeItemizedScope, markNotificationsRead, readNotifications, readWorkerEarnings, readWorkerJobCards, readWorkerPayout, readWorkerProfile, readWorkerQualification, readWorkerSnapshot,
  removeWorkerCertificate, removeWorkerDocument, removeWorkerPayout, saveWorkerPayout, releaseJob, releaseOfferHold, reportJob, requestResume, saveWorkerCoverage, saveWorkerProfile, setWorkerAccepting, submitWork, submitWorkerQualification, uploadMaterialReceipt, uploadWorkerDocument,
  type CustomerNotification, type Offer, type WorkerEarningRecord, type WorkerJobCard, type WorkerPayoutRecord, type WorkerProfileRecord, type WorkerQualificationRecord,
} from '@/features/shared';

import type { WorkerCommand } from './worker-jobs';
import type { WorkerPayoutCommand } from './worker-payout';
import type { WorkerProfileCommand } from './worker-profile';
import { announceProfileChange, subscribeProfileChanges } from './profile-changes';
import type { WorkerSnapshot } from './worker-views';

export type WorkerDataStatus = 'idle' | 'loading' | 'ready' | 'error';

export type WorkerDataSource = 'snapshot' | 'cards' | 'profile' | 'qualification' | 'earnings' | 'payout' | 'notifications';

export type WorkerData = { snapshot: WorkerSnapshot; snapshotChanged?: boolean; cards: readonly WorkerJobCard[]; profile: WorkerProfileRecord | null; qualification: WorkerQualificationRecord | null; earnings: readonly WorkerEarningRecord[]; payout: WorkerPayoutRecord | null; payoutLoaded?: boolean; payoutUnavailable?: boolean; payoutDenied?: boolean; notifications: readonly CustomerNotification[]; notificationsLoaded?: boolean; unavailable?: readonly WorkerDataSource[]; pending?: readonly WorkerDataSource[] };

const emptyData: WorkerData = { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, qualification: null, earnings: [], payout: null, notifications: [] };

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

type Loaded = { owner: string | null; generation: number; data: WorkerData; loaded: boolean };

const sources: readonly WorkerDataSource[] = ['snapshot', 'cards', 'profile', 'qualification', 'earnings', 'payout', 'notifications'];
const emptyLoaded: Loaded = { owner: null, generation: 0, data: emptyData, loaded: false };
let lastWorker: Loaded = emptyLoaded;

export function forgetWorkerData(): void {
  lastWorker = emptyLoaded;
}

const loadingFor = (owner: string, generation: number, previous?: Loaded): Loaded => ({ owner, generation, data: { ...emptyData, profile: previous?.owner === owner ? previous.data.profile : null, qualification: previous?.owner === owner ? previous.data.qualification : null, payout: previous?.owner === owner ? previous.data.payout : null, payoutLoaded: previous?.owner === owner && previous.data.payoutLoaded === true, notifications: previous?.owner === owner ? previous.data.notifications : [], notificationsLoaded: previous?.owner === owner && previous.data.notificationsLoaded === true, pending: sources, unavailable: [] }, loaded: true });

const accepted = 'Đã nhận việc. Xem trong mục Đã nhận.';
const held = 'Đã giữ chỗ cho khách. Đơn chưa được xác nhận; chờ khách đặt cọc và hệ thống xác minh thanh toán.';
const steps = ['Đang đến', 'Đã đến nơi'];
const isWorkSource = (source: WorkerDataSource) => source === 'snapshot' || source === 'cards';
const isLiveOffer = (offer: Offer) => Date.parse(offer.expires_at) > Date.now();

export function useWorkerData(userId: string | null): WorkerDataController {
  const [loaded, setLoaded] = useState<Loaded>(() => ({ ...lastWorker, generation: -1 }));
  const [reloadKey, setReloadKey] = useState(0);
  const activeRead = useRef<AbortController | null>(null);
  const activeCommand = useRef<AbortController | null>(null);
  const queuedRefresh = useRef(false);
  const authority = useRef<{ owner: string; generation: number; snapshot: WorkerSnapshot } | null>(null);
  const current = userId === null ? emptyLoaded : loaded.owner === userId && loaded.generation === reloadKey ? loaded : loadingFor(userId, reloadKey, loaded);
  const status: WorkerDataStatus = userId === null ? 'idle' : current.loaded ? 'ready' : 'loading';
  const { snapshot, pending, unavailable } = current.data;
  const workReady = current.loaded && !pending?.some(isWorkSource) && !unavailable?.some(isWorkSource);

  const refresh = useCallback(() => {
    if (queuedRefresh.current) return;
    queuedRefresh.current = true;
    authority.current = null;
    activeRead.current?.abort();
    setReloadKey(key => key + 1);
  }, []);

  useEffect(() => {
    if (userId !== null && loaded.owner === userId && loaded.generation >= 0) lastWorker = loaded;
  }, [loaded, userId]);

  const [profileOrigin] = useState<object>(() => ({}));
  useEffect(() => {
    if (userId === null) return undefined;
    return subscribeProfileChanges((changed, origin) => {
      if (changed === userId && origin !== profileOrigin) refresh();
    });
  }, [profileOrigin, refresh, userId]);

  useLayoutEffect(() => {
    authority.current = userId !== null && workReady ? { owner: userId, generation: reloadKey, snapshot } : null;
    return () => { authority.current = null; };
  }, [userId, reloadKey, workReady, snapshot]);

  useLayoutEffect(() => () => {
    activeCommand.current?.abort();
    activeCommand.current = null;
  }, [userId]);

  useEffect(() => {
    queuedRefresh.current = false;
    if (userId === null) return undefined;
    const controller = new AbortController();
    activeRead.current = controller;
    let deniedWork = false;
    const complete = (source: WorkerDataSource, patch: Partial<WorkerData>, failed: boolean, error?: unknown) => {
      if (controller.signal.aborted) return;
      const work = isWorkSource(source);
      if (work && deniedWork) return;
      const denied = work && (error instanceof AuthSessionError || (error instanceof WorkflowError && error.failure === 'forbidden'));
      if (denied) deniedWork = true;
      setLoaded(previous => {
        if (controller.signal.aborted) return previous;
        const base = previous.owner === userId && previous.generation === reloadKey ? previous : loadingFor(userId, reloadKey, previous);
        if (denied) return { ...base, data: { ...base.data, snapshot: emptyData.snapshot, snapshotChanged: false, cards: emptyData.cards,
          pending: (base.data.pending ?? []).filter(item => !isWorkSource(item)),
          unavailable: [...(base.data.unavailable ?? []).filter(item => !isWorkSource(item)), 'snapshot', 'cards'] } };
        return { ...base, data: { ...base.data, ...patch,
          pending: (base.data.pending ?? []).filter(item => item !== source),
          unavailable: failed ? [...(base.data.unavailable ?? []), source] : base.data.unavailable } };
      });
    };
    const track = <T,>(source: WorkerDataSource, promise: Promise<T>, project: (value: T) => Partial<WorkerData>, failure: (error: unknown) => Partial<WorkerData> = () => ({})) => {
      void promise.then(value => complete(source, project(value), false), (error: unknown) => {
        complete(source, source === 'snapshot' && error instanceof WorkerSnapshotChangedError ? { snapshotChanged: true } : failure(error), true, error);
      });
    };
    track('snapshot', readWorkerSnapshot(userId, controller.signal), value => ({ snapshot: { ...value, offers: value.offers.filter(isLiveOffer) } }));
    track('cards', readWorkerJobCards(userId, controller.signal), value => ({ cards: value }));
    track('profile', readWorkerProfile(userId, controller.signal), value => ({ profile: value }));
    track('qualification', readWorkerQualification(userId, controller.signal), value => ({ qualification: value }));
    track('earnings', readWorkerEarnings(userId, controller.signal), value => ({ earnings: value }));
    track('payout', readWorkerPayout(userId, controller.signal), value => ({ payout: value, payoutLoaded: true, payoutUnavailable: false, payoutDenied: false }), error => error instanceof WorkflowError && error.failure === 'forbidden' ? { payout: null, payoutLoaded: false, payoutUnavailable: true, payoutDenied: true } : { payoutUnavailable: true, payoutDenied: false });
    track('notifications', readNotifications(userId, controller.signal, 'worker'), value => ({ notifications: value, notificationsLoaded: true }));
    return () => {
      controller.abort();
      if (activeRead.current === controller) activeRead.current = null;
    };
  }, [userId, reloadKey]);

  useEffect(() => {
    if (userId === null || !current.loaded) return undefined;
    const now = Date.now();
    const deadlines = current.data.snapshot.offers.map(offer => Date.parse(offer.expires_at))
      .filter(deadline => Number.isFinite(deadline) && deadline > now);
    if (deadlines.length === 0) return undefined;
    const timeout = setTimeout(refresh, Math.min(Math.min(...deadlines) - now, 2 ** 31 - 1));
    return () => clearTimeout(timeout);
  }, [userId, current.loaded, current.data.snapshot.offers, refresh]);

  const perform = useCallback(async (id: string, command: WorkerCommand): Promise<string> => {
    if (userId === null) throw new WorkflowError('forbidden');
    const verified = authority.current;
    if (verified?.owner !== userId || verified.generation !== reloadKey || verified.snapshot !== snapshot) throw new WorkflowError('unavailable');
    if (activeCommand.current !== null) throw new WorkflowError('rejected');
    const controller = new AbortController();
    activeCommand.current = controller;
    const { signal } = controller;
    const completed = (message: string) => {
      if (signal.aborted) throw new WorkflowError('unknown');
      return message;
    };
    try {
      if (command.type === 'accept' || command.type === 'decline' || command.type === 'releaseHold') {
        const offer = snapshot.offers.find(item => item.invitation_id === id);
        if (!offer) throw new WorkflowError('unavailable');
        if (!isLiveOffer(offer)) throw new WorkflowError('expired');
        if (command.type === 'accept') {
          const kind = await acceptOffer(userId, offer, signal);
          return completed(kind === 'hold' ? held : accepted);
        }
        if (command.type === 'releaseHold') {
          await releaseOfferHold(userId, offer.invitation_id, signal);
          return completed('Đã hủy giữ chỗ. Khách chưa được yêu cầu thanh toán.');
        }
        await declineOffer(userId, offer, signal);
        return completed('Đã từ chối lời mời này.');
      }
      const job = snapshot.jobs.find(item => item.job_id === id);
      if (!job) throw new WorkflowError('unavailable');
      switch (command.type) {
        case 'advance': {
          const next = job.stage === 'assigned' ? 'en_route' : job.stage === 'en_route' ? 'arrived' : job.stage === 'arrived' ? 'working' : null;
          if (next === null) throw new WorkflowError('rejected');
          await advanceJob(userId, job, next, signal);
          return completed(next === 'working' ? 'Đã bắt đầu làm. Xem trong mục Đang làm.' : `Đã cập nhật: ${steps[next === 'en_route' ? 0 : 1]}.`);
        }
        case 'pause':
          await pauseJob(userId, job, command.category, signal);
          return completed(command.category === 'safety_concern'
            ? 'Đã tạm dừng vì lo ngại an toàn. Việc này không thể làm tiếp.'
            : 'Đã tạm dừng việc. Muốn làm tiếp cần khách đồng ý.');
        case 'resume':
          await requestResume(userId, job, signal);
          return completed('Đã gửi yêu cầu làm tiếp. Chờ khách đồng ý.');
        case 'submit':
          await submitWork(userId, id, job.version, command.key, command.evidence, signal);
          return completed('Đã nộp kết quả. Chờ khách duyệt.');
        case 'propose':
          await proposeItemizedScope(userId, id, job.version, command.key, { scope: command.scope, labour: command.labour, materials: command.materials, rationale: command.rationale }, signal);
          return completed('Đã gửi đề xuất đổi phạm vi. Chờ khách quyết định.');
        case 'receipt':
          await uploadMaterialReceipt(userId, command.changeId, command.positions, command.file, signal);
          return completed('Đã thêm ảnh hóa đơn.');
        case 'release':
          await releaseJob(userId, job, command.reason, command.key, signal);
          return completed('Đã rút khỏi việc này. Hãy theo dõi trạng thái điều phối.');
        default:
          await reportJob(userId, id, job.version, command.key, command.kind, command.details, signal);
          return completed(command.kind === 'delay' ? 'Đã ghi nhận báo chậm. Không có khoản phí hay thay đổi lịch tự động.' : 'Đã ghi nhận khách không trả lời.');
      }
    } finally {
      if (activeCommand.current === controller) {
        activeCommand.current = null;
        refresh();
      }
    }
  }, [reloadKey, refresh, snapshot, userId]);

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
        case 'submitQualification':
          await submitWorkerQualification(userId, signal);
          return 'Đã gửi hồ sơ xét duyệt.';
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
      announceProfileChange(userId, profileOrigin);
      refresh();
    }
  }, [profileOrigin, refresh, userId]);

  const performPayout = useCallback(async (command: WorkerPayoutCommand): Promise<string> => {
    if (userId === null) throw new WorkflowError('forbidden');
    const signal = new AbortController().signal;
    const show = (patch: Partial<WorkerData>) => setLoaded(previous => previous.owner === userId ? { ...previous, data: { ...previous.data, ...patch } } : previous);
    const reconcile = async () => show({ payout: await readWorkerPayout(userId, signal), payoutLoaded: true, payoutUnavailable: false, payoutDenied: false });
    try {
      if (command.type === 'save') await saveWorkerPayout(userId, command.draft.input, command.draft.qr, command.existingQrPath, signal);
      else await removeWorkerPayout(userId, signal);
    } catch (error) {
      if (error instanceof AuthSessionError || (error instanceof WorkflowError && error.failure === 'forbidden')) refresh();
      else await reconcile().catch(() => undefined);
      throw error;
    }
    try {
      await reconcile();
    } catch {
      show({ payout: null, payoutLoaded: false });
      refresh();
    }
    return command.type === 'save' ? 'Đã lưu tài khoản nhận tiền. Chờ xác minh.' : 'Đã xóa tài khoản nhận tiền.';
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
