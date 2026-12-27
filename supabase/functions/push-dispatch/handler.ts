export type DispatchEnvironment = Record<string, string | undefined>;

export type DispatchDependencies = {
  env: DispatchEnvironment;
  fetcher?: typeof fetch;
  log?: (event: Record<string, string | number>) => void;
};

const reminder = ['Thợ đang đợi bạn', 'Hãy cho thợ biết bạn đã gặp thợ chưa.'];
const visits: Record<string, string[]> = {
  job_assigned: ['Đã có thợ nhận việc', 'Mở đơn để xem thông tin lịch hẹn.'],
  job_en_route: ['Thợ đang đến', 'Thợ đã lên đường tới điểm hẹn.'],
  job_arrived: ['Thợ đã đến nơi', 'Mở đơn để báo bạn đã gặp thợ hay chưa.'],
  remind1: reminder,
  remind2: reminder,
  automatic: reminder,
  unseen: ['Khách chưa thấy bạn', 'Hãy liên hệ với khách để tìm nhau.'],
  met: ['Đã gặp khách', 'Khách xác nhận đã gặp bạn.'],
  job_working: ['Thợ đã bắt đầu làm', 'Bạn có thể theo dõi tiến độ trong đơn.'],
  work_submitted: ['Thợ đã gửi kết quả', 'Mở đơn để kiểm tra và nghiệm thu.'],
  work_approved: ['Đã nghiệm thu', 'Mở đơn để xem kết quả nghiệm thu.'],
  job_completed: ['Đã hoàn tất công việc', 'Mở đơn để xem chi tiết.'],
  job_auto_accepted: ['Đã tự động nghiệm thu', 'Mở đơn để xem chi tiết.'],
};

type Delivery = { kind?: string; focus?: string; id: string; lease: string; destination: string; token: string; ticket: string | null };
type Ticket = { status?: string; id?: string; details?: { error?: string } };

const endpoint = 'https://exp.host/--/api/v2/push/';
const messages: Record<string, string> = {
  quotes: 'Bạn có cập nhật về báo giá.',
  'worker-offers': 'Có đề nghị mới cần bạn xem.',
  'worker-earnings': 'Thu nhập của bạn có cập nhật.',
  community: 'Bạn có cập nhật trong cộng đồng.',
  requests: 'Yêu cầu dịch vụ của bạn có cập nhật.',
};

function outcome(row: Delivery, result?: Ticket) {
  const ref = { id: row.id, lease: row.lease };
  if (result?.status === 'error' && result.details?.error === 'DeviceNotRegistered') return { ...ref, outcome: 'unregistered' };
  if (row.ticket && result?.status === 'error') return { ...ref, outcome: 'resend' };
  if (result?.status === 'ok') {
    if (row.ticket) return { ...ref, outcome: 'delivered' };
    if (typeof result.id === 'string' && result.id.length > 0) return { ...ref, outcome: 'accepted', ticket: result.id };
  }
  return { ...ref, outcome: 'retry' };
}

function respond(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export function createPushDispatch({ env, fetcher = fetch, log = console.error }: DispatchDependencies) {
  const secret = env.PUSH_DISPATCH_SECRET?.trim();
  const baseUrl = env.SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  const rpc = async (name: string, body: object): Promise<unknown> => {
    const response = await fetcher(`${baseUrl}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: serviceKey ?? '', Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`rpc ${name} failed with ${response.status}`);
    return response.json();
  };

  const submit = async (rows: Delivery[], receipts: boolean) => {
    const payload = receipts ? { ids: rows.map(row => row.ticket) } : rows.map(row => ({
      to: row.token, title: visits[row.kind ?? '']?.[0] ?? 'NestScout', body: visits[row.kind ?? '']?.[1] ?? messages[row.destination] ?? 'Bạn có cập nhật mới.',
      sound: 'default', data: { destination: row.destination, delivery: row.id, ...(row.focus ? { focus: row.focus } : {}) }, ttl: 1800,
    }));
    const response = await fetcher(endpoint + (receipts ? 'getReceipts' : 'send'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Expo unavailable');
    const { data } = await response.json() as { data: Ticket[] | Record<string, Ticket> };
    if (receipts && !Array.isArray(data)) return rows.map(row => outcome(row, data[row.ticket ?? '']));
    if (!receipts && Array.isArray(data) && data.length === rows.length) return rows.map((row, i) => outcome(row, data[i]));
    throw new Error('Unexpected Expo response');
  };

  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return respond(405, { error: 'Method not allowed.' });
    if (!secret || !baseUrl || !serviceKey) {
      log({ event: 'push_dispatch_misconfigured' });
      return respond(503, { error: 'Push delivery is not configured.' });
    }
    if (!constantTimeEqual(request.headers.get('x-dispatch-secret') ?? '', secret)) return respond(401, { error: 'Unauthorized.' });

    try {
      const batch = await rpc('dispatch_devices', { p_results: null }) as Delivery[];
      if (!Array.isArray(batch)) throw new Error('Invalid batch');
      let retry = 0;
      for (const receipts of [true, false]) {
        const rows = batch.filter(row => Boolean(row.ticket) === receipts);
        if (!rows.length) continue;
        const results = await submit(rows, receipts).catch(() => rows.map(row => outcome(row)));
        retry += results.filter(row => row.outcome === 'retry' || row.outcome === 'resend').length;
        await rpc('dispatch_devices', { p_results: results });
      }
      return respond(retry ? 502 : 200, { claimed: batch.length, retry });
    } catch {
      log({ event: 'push_dispatch_failed' });
      return respond(502, { error: 'Push dispatch failed.' });
    }
  };
}
