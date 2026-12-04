import { callRpc } from './customer-data-repository';

type FinanceOperation = 'finance_checkout_read' | 'finance_request_signature' | 'finance_direct_commitment' | 'finance_confirm_direct' | 'finance_referral'
  | 'finance_reconfirm_direct'
  | 'finance_worker_account' | 'finance_my_withdrawals' | 'finance_worker_rewards';

export function financeRpc(userId: string, operation: FinanceOperation, args: object, signal: AbortSignal) {
  return callRpc(userId, operation, args, signal);
}
