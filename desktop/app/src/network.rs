// Windows marks phone hotspots, capped plans and networks the user chose as metered.
#[cfg(windows)]
pub fn metered() -> bool {
    use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};

    NetworkInformation::GetInternetConnectionProfile()
        .and_then(|profile| profile.GetConnectionCost())
        .and_then(|cost| cost.NetworkCostType())
        .is_ok_and(|kind| matches!(kind, NetworkCostType::Fixed | NetworkCostType::Variable))
}

#[cfg(not(windows))]
pub fn metered() -> bool {
    false
}
