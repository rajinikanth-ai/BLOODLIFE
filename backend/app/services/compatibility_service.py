from typing import Literal


BloodComponent = Literal["red_blood_cells"]
BloodGroup = Literal["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]

VALID_BLOOD_GROUPS = frozenset({
    "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-",
})

RED_BLOOD_CELL_DONOR_COMPATIBILITY = {
    "A+": frozenset({"A+", "A-", "O+", "O-"}),
    "A-": frozenset({"A-", "O-"}),
    "B+": frozenset({"B+", "B-", "O+", "O-"}),
    "B-": frozenset({"B-", "O-"}),
    "AB+": frozenset({"A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"}),
    "AB-": frozenset({"A-", "B-", "AB-", "O-"}),
    "O+": frozenset({"O+", "O-"}),
    "O-": frozenset({"O-"}),
}


def is_valid_blood_group(blood_group: str) -> bool:
    return blood_group in VALID_BLOOD_GROUPS


def is_red_blood_cell_compatible(donor_blood_group: str, recipient_blood_group: str) -> bool:
    """Check donor-to-recipient compatibility for red blood cell transfusion."""
    if not is_valid_blood_group(donor_blood_group) or not is_valid_blood_group(recipient_blood_group):
        return False
    return donor_blood_group in RED_BLOOD_CELL_DONOR_COMPATIBILITY[recipient_blood_group]


def compatible_red_blood_cell_donor_groups(recipient_blood_group: str) -> frozenset[str]:
    if not is_valid_blood_group(recipient_blood_group):
        raise ValueError("Invalid blood group")
    return RED_BLOOD_CELL_DONOR_COMPATIBILITY[recipient_blood_group]


def compatible_donor_groups_for_component(
    recipient_blood_group: str,
    component_type: str,
) -> frozenset[str]:
    """Return conservative ABO/Rh groups for donor discovery, not transfusion approval."""
    if not is_valid_blood_group(recipient_blood_group):
        raise ValueError("Invalid blood group")

    normalized_component = component_type.upper()
    if normalized_component in ("RED_BLOOD_CELLS", "PRBC"):
        return compatible_red_blood_cell_donor_groups(recipient_blood_group)

    if normalized_component == "PLASMA":
        abo = recipient_blood_group.rstrip("+-")
        plasma_donors = {
            "O": {"O", "A", "B", "AB"},
            "A": {"A", "AB"},
            "B": {"B", "AB"},
            "AB": {"AB"},
        }[abo]
        return frozenset(
            group for group in VALID_BLOOD_GROUPS
            if group.rstrip("+-") in plasma_donors
        )

    if normalized_component in ("PLATELETS", "WHOLE_BLOOD", "CRYOPRECIPITATE"):
        return frozenset({recipient_blood_group})

    raise ValueError("Unsupported blood component")
