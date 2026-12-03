const COMMISSION_PERCENT: i64 = 15;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Checkout {
    pub gross: i64,
    pub commission: i64,
    pub worker_earnings: i64,
    pub discount: i64,
    pub payable: i64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaymentMethod {
    Direct,
    EnterpriseQr,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct OrderPosting {
    pub commission: i64,
    pub promotion: i64,
    pub enterprise_cash: i64,
    pub worker_balance_change: i64,
    pub platform_contribution: i64,
}

impl Checkout {
    pub fn new(gross: i64, discount: i64) -> Option<Self> {
        if gross <= 0 || !(0..=gross).contains(&discount) {
            return None;
        }

        let commission =
            (gross / 100) * COMMISSION_PERCENT + ((gross % 100) * COMMISSION_PERCENT + 50) / 100;
        Some(Self {
            gross,
            commission,
            worker_earnings: gross - commission,
            discount,
            payable: gross - discount,
        })
    }

    pub fn posting(self, method: PaymentMethod) -> OrderPosting {
        let (enterprise_cash, worker_balance_change) = match method {
            PaymentMethod::Direct => (0, self.discount - self.commission),
            PaymentMethod::EnterpriseQr => (self.payable, self.worker_earnings),
        };

        OrderPosting {
            commission: self.commission,
            promotion: self.discount,
            enterprise_cash,
            worker_balance_change,
            platform_contribution: self.commission - self.discount,
        }
    }
}

pub fn direct_exposure(
    balance: i64,
    reserved: i64,
    held: i64,
    commission: i64,
    debt_limit: Option<i64>,
) -> bool {
    let Some(limit) = debt_limit else {
        return false;
    };
    if [reserved, held, commission, limit]
        .into_iter()
        .any(|amount| amount < 0)
    {
        return false;
    }
    let exposure = i128::from(reserved) + i128::from(held) + i128::from(commission);
    exposure - i128::from(balance) <= i128::from(limit)
}

pub fn can_withdraw(balance: i64, reserved: i64, held: i64, requested: i64) -> bool {
    if requested <= 0 || reserved < 0 || held < 0 {
        return false;
    }
    i128::from(requested) + i128::from(reserved) + i128::from(held) <= i128::from(balance)
}

#[no_mangle]
pub extern "C" fn checkout_commission(gross: i64, discount: i64) -> i64 {
    Checkout::new(gross, discount).map_or(-1, |checkout| checkout.commission)
}

#[no_mangle]
pub extern "C" fn checkout_direct_allowed(
    balance: i64,
    reserved: i64,
    held: i64,
    commission: i64,
    limit: i64,
) -> i32 {
    i32::from(direct_exposure(
        balance,
        reserved,
        held,
        commission,
        Some(limit),
    ))
}

#[no_mangle]
pub extern "C" fn withdrawal_allowed(
    balance: i64,
    reserved: i64,
    held: i64,
    requested: i64,
) -> i32 {
    i32::from(can_withdraw(balance, reserved, held, requested))
}

#[no_mangle]
pub extern "C" fn reward_increment(target: i64, released: i64, cap: i64, remaining: i64) -> i64 {
    if target <= 0 || released < 0 || target <= released || target > cap {
        return 0;
    }
    let increment = target - released;
    if increment <= remaining {
        increment
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn releases_only_a_funded_incremental_milestone() {
        assert_eq!(reward_increment(50_000, 20_000, 50_000, 30_000), 30_000);
        assert_eq!(reward_increment(50_000, 20_000, 50_000, 29_999), 0);
        assert_eq!(reward_increment(50_000, 50_000, 50_000, 50_000), 0);
        assert_eq!(reward_increment(50_000, 20_000, 49_999, 30_000), 0);
        assert_eq!(reward_increment(i64::MAX, i64::MIN, i64::MAX, i64::MAX), 0);
    }

    #[test]
    fn contract_vectors_balance() {
        let cases = [
            (PaymentMethod::Direct, 500_000, 0, 500_000, 75_000, -75_000),
            (
                PaymentMethod::EnterpriseQr,
                1_000_000,
                0,
                1_000_000,
                150_000,
                850_000,
            ),
            (
                PaymentMethod::Direct,
                400_000,
                20_000,
                380_000,
                60_000,
                -40_000,
            ),
            (
                PaymentMethod::EnterpriseQr,
                400_000,
                20_000,
                380_000,
                60_000,
                340_000,
            ),
        ];

        for (method, gross, discount, payable, commission, worker_change) in cases {
            let terms = Checkout::new(gross, discount).unwrap();
            let posting = terms.posting(method);
            assert_eq!(terms.payable, payable);
            assert_eq!(terms.worker_earnings, gross - commission);
            assert_eq!(posting.commission, commission);
            assert_eq!(posting.promotion, discount);
            assert_eq!(posting.worker_balance_change, worker_change);
            assert_eq!(
                posting.enterprise_cash - posting.worker_balance_change,
                posting.platform_contribution
            );
        }
    }

    #[test]
    fn rounds_half_up_and_rejects_invalid_amounts() {
        assert_eq!(checkout_commission(9, 0), 1);
        assert_eq!(checkout_commission(10, 0), 2);
        assert_eq!(checkout_commission(0, 0), -1);
        assert_eq!(checkout_commission(-1, 0), -1);
        assert_eq!(checkout_commission(10, 11), -1);
        assert_eq!(checkout_commission(10, -1), -1);
        assert_eq!(checkout_commission(i64::MAX, 0), 1_383_505_805_528_216_371);
    }

    #[test]
    fn exposure_and_withdrawals_include_existing_commitments() {
        assert!(!direct_exposure(0, 0, 0, 75_000, None));
        assert!(direct_exposure(-75_000, 25_000, 0, 50_000, Some(150_000)));
        assert!(!direct_exposure(-75_000, 25_000, 1, 50_000, Some(150_000)));
        assert!(!direct_exposure(i64::MIN, i64::MAX, 0, 0, Some(i64::MAX)));

        assert!(can_withdraw(825_000, 0, 300_000, 525_000));
        assert!(!can_withdraw(825_000, 1, 300_000, 525_000));
        assert!(!can_withdraw(-75_000, 0, 0, 1));
        assert!(!can_withdraw(i64::MAX, i64::MAX, i64::MAX, 1));
    }
}
