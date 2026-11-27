const MAX_INPUT_TOKENS: u64 = 200_000;
const MAX_RESERVATION: u64 = 333_333;

pub fn reservation(now: u64, checked_at: u64, input_rate: u64, cache_write_rate: u64, output_rate: u64, max_output: u64) -> Option<u64> {
    if checked_at == 0 || now.checked_sub(checked_at)? > 86_400 || input_rate < 500_000
        || cache_write_rate < 625_000 || output_rate < 2_500_000 || !(1..=1024).contains(&max_output) {
        return None;
    }
    let input = MAX_INPUT_TOKENS.checked_mul(input_rate.max(cache_write_rate))?.checked_add(999_999)? / 1_000_000;
    let output = max_output.checked_mul(output_rate)?.checked_add(999_999)? / 1_000_000;
    let total = input.checked_add(output)?;
    (total <= MAX_RESERVATION).then_some(total)
}

#[cfg(test)]
mod tests {
    use super::reservation;

    #[test]
    fn reserves_the_full_context_at_the_highest_input_rate() {
        assert_eq!(reservation(100_000, 99_999, 500_000, 625_000, 2_500_000, 1024), Some(127_560));
        assert_eq!(reservation(100_000, 99_999, 1_000_000, 625_000, 2_500_000, 1024), Some(202_560));
    }

    #[test]
    fn rejects_stale_unverified_understated_or_over_budget_rates() {
        assert_eq!(reservation(100_000, 1, 1_000_000, 1_250_000, 5_000_000, 1024), None);
        assert_eq!(reservation(100_000, 100_001, 1_000_000, 1_250_000, 5_000_000, 1024), None);
        assert_eq!(reservation(100_000, 99_999, 499_999, 625_000, 2_500_000, 1024), None);
        assert_eq!(reservation(100_000, 99_999, 500_000, 624_999, 2_500_000, 1024), None);
        assert_eq!(reservation(100_000, 99_999, 500_000, 625_000, 2_499_999, 1024), None);
        assert_eq!(reservation(100_000, 99_999, 1_000_000, 2_000_000, 5_000_000, 1024), None);
        assert_eq!(reservation(100_000, 99_999, u64::MAX, 1_250_000, 5_000_000, 1024), None);
    }
}
