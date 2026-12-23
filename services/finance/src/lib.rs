const COMMISSION_BPS: i64 = 1_500;
const FIRST_ORDER_BPS: i64 = 1_499;
const CUSTOMER_INVITER_BPS: i64 = 1_000;
const MATERIAL_RECEIPT_THRESHOLD: i64 = 200_000;

fn rounded_bps(amount: i64, basis_points: i64) -> i64 {
    (amount / 10_000) * basis_points + ((amount % 10_000) * basis_points + 5_000) / 10_000
}

#[no_mangle]
pub extern "C" fn checkout_discount(gross: i64, promotion: i32) -> i64 {
    if gross <= 0 {
        return -1;
    }
    match promotion {
        0 => 0,
        1 => rounded_bps(gross, FIRST_ORDER_BPS),
        2 => rounded_bps(gross, CUSTOMER_INVITER_BPS),
        _ => -1,
    }
}

#[no_mangle]
pub extern "C" fn labour_discount(labour: i64, promotion: i32) -> i64 {
    match (labour, promotion) {
        (0, 0..=2) => 0,
        _ => checkout_discount(labour, promotion),
    }
}

#[no_mangle]
pub extern "C" fn commissionable_labour(gross: i64, materials: i64, evidenced: i64) -> i64 {
    if gross <= 0 || !(0..=gross).contains(&materials) || !(0..=materials).contains(&evidenced) {
        return -1;
    }
    if materials < MATERIAL_RECEIPT_THRESHOLD {
        gross - materials
    } else {
        gross - evidenced
    }
}

pub fn monthly_reward_target(eligible_orders: i64) -> i64 {
    match eligible_orders {
        100.. => 1_000_000,
        50..=99 => 500_000,
        25..=49 => 300_000,
        5..=24 => 100_000,
        _ => 0,
    }
}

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

        let commission = rounded_bps(gross, COMMISSION_BPS);
        Some(Self {
            gross,
            commission,
            worker_earnings: gross - commission,
            discount,
            payable: gross - discount,
        })
    }

    pub fn on_labour(gross: i64, labour: i64, discount: i64) -> Option<Self> {
        if gross <= 0 || !(0..=gross).contains(&labour) {
            return None;
        }

        let commission = rounded_bps(labour, COMMISSION_BPS);
        if !(0..=commission).contains(&discount) {
            return None;
        }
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
pub extern "C" fn labour_commission(gross: i64, labour: i64, discount: i64) -> i64 {
    Checkout::on_labour(gross, labour, discount).map_or(-1, |checkout| checkout.commission)
}

#[no_mangle]
pub extern "C" fn commission_refund(
    commission: i64,
    discount: i64,
    labour: i64,
    refunded_labour: i64,
) -> i64 {
    if commission < 0
        || !(0..=commission).contains(&discount)
        || labour < 0
        || !(0..=labour).contains(&refunded_labour)
    {
        return -1;
    }
    if labour == 0 {
        return 0;
    }
    let retained = i128::from(commission - discount);
    let labour = i128::from(labour);
    let returned = (retained * i128::from(refunded_labour) * 2 + labour) / (labour * 2);
    returned as i64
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
    fn founder_v2_preserves_worker_earnings_for_both_promotions() {
        for (promotion, discount, payable, retained) in
            [(1, 149_900, 850_100, 100), (2, 100_000, 900_000, 50_000)]
        {
            assert_eq!(checkout_discount(1_000_000, promotion), discount);
            let terms = Checkout::new(1_000_000, discount).unwrap();
            assert_eq!(terms.commission, 150_000);
            assert_eq!(terms.payable, payable);
            assert_eq!(terms.worker_earnings, 850_000);
            assert_eq!(
                terms.posting(PaymentMethod::Direct).worker_balance_change,
                -retained
            );
            let enterprise = terms.posting(PaymentMethod::EnterpriseQr);
            assert_eq!(enterprise.enterprise_cash, payable);
            assert_eq!(enterprise.worker_balance_change, 850_000);
            assert_eq!(enterprise.platform_contribution, retained);
        }
    }

    #[test]
    fn labour_rules_match_the_approved_examples() {
        let cases = [
            (400_000, 0, 600_000, 90_000, 0, 1_000_000, -90_000),
            (400_000, 1, 600_000, 90_000, 89_940, 910_060, -60),
            (400_000, 2, 600_000, 90_000, 60_000, 940_000, -30_000),
            (0, 0, 1_000_000, 150_000, 0, 1_000_000, -150_000),
        ];
        for (evidenced, promotion, base, commission, discount, payable, worker_change) in cases {
            assert_eq!(commissionable_labour(1_000_000, 400_000, evidenced), base);
            assert_eq!(checkout_discount(base, promotion), discount);
            let terms = Checkout::on_labour(1_000_000, base, discount).unwrap();
            assert_eq!(terms.commission, commission);
            assert_eq!(terms.payable, payable);
            assert_eq!(terms.worker_earnings, 1_000_000 - commission);
            assert_eq!(
                terms.posting(PaymentMethod::Direct).worker_balance_change,
                worker_change
            );
        }
    }

    #[test]
    fn material_receipts_are_required_from_the_threshold() {
        assert_eq!(commissionable_labour(500_000, 199_999, 0), 300_001);
        assert_eq!(commissionable_labour(500_000, 200_000, 0), 500_000);
        assert_eq!(commissionable_labour(500_000, 200_000, 150_000), 350_000);
        assert_eq!(commissionable_labour(500_000, 200_000, 200_000), 300_000);
        assert_eq!(commissionable_labour(500_000, 500_000, 500_000), 0);
        for (gross, materials, evidenced) in [
            (0, 0, 0),
            (500_000, 500_001, 0),
            (500_000, -1, 0),
            (500_000, 200_000, 200_001),
            (500_000, 200_000, -1),
        ] {
            assert_eq!(commissionable_labour(gross, materials, evidenced), -1);
        }
    }

    #[test]
    fn labour_promotions_never_exceed_the_commission() {
        for labour in (0..=20_000).chain([1_000_003, 9_007_199_254_740_991]) {
            let gross = labour.max(1);
            for promotion in 0..=2 {
                let discount = labour_discount(labour, promotion);
                let terms = Checkout::on_labour(gross, labour, discount).unwrap();
                assert!(discount <= terms.commission);
                assert!(terms.posting(PaymentMethod::Direct).worker_balance_change <= 0);
            }
        }
        assert!(Checkout::on_labour(1_000_000, 600_000, 90_001).is_none());
        assert!(Checkout::on_labour(1_000_000, 1_000_001, 0).is_none());
        assert!(Checkout::on_labour(1_000_000, -1, 0).is_none());
        assert_eq!(labour_discount(-1, 1), -1);
        assert_eq!(labour_discount(600_000, 3), -1);
    }

    #[test]
    fn refunds_return_the_retained_commission_in_proportion() {
        assert_eq!(commission_refund(90_000, 0, 600_000, 600_000), 90_000);
        assert_eq!(commission_refund(90_000, 0, 600_000, 200_000), 30_000);
        assert_eq!(commission_refund(90_000, 89_940, 600_000, 600_000), 60);
        assert_eq!(commission_refund(90_000, 60_000, 600_000, 300_000), 15_000);
        assert_eq!(commission_refund(90_000, 0, 600_000, 0), 0);
        assert_eq!(commission_refund(0, 0, 0, 0), 0);
        assert_eq!(commission_refund(90_000, 0, 600_000, 600_001), -1);
        assert_eq!(commission_refund(90_000, 90_001, 600_000, 1), -1);
        assert_eq!(commission_refund(90_000, 0, 600_000, -1), -1);
        assert_eq!(
            commission_refund(i64::MAX, 0, i64::MAX, i64::MAX),
            i64::MAX
        );
    }

    #[test]
    fn founder_v2_milestones_are_cumulative_and_capped() {
        let cases = [
            (4, 0),
            (5, 100_000),
            (24, 100_000),
            (25, 300_000),
            (49, 300_000),
            (50, 500_000),
            (99, 500_000),
            (100, 1_000_000),
            (101, 1_000_000),
        ];
        for (orders, cumulative) in cases {
            assert_eq!(monthly_reward_target(orders), cumulative);
        }
    }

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
