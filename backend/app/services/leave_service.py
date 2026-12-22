from sqlalchemy.orm import Session
from sqlalchemy import and_, extract
from datetime import date, datetime, timedelta
from app.models.models import LeaveRequest, LeaveBalance, LeaveStatus, LeaveType, User, UserRole, Holiday, HolidayType, EmergencyLeaveOverride, SpecialLeaveCredit
from app.schemas.schemas import LeaveRequestCreate
from typing import Optional

# Casual leave carry-forward:
#  * Each year, up to CARRY_FORWARD_MAX_DAYS unused days of that year's OWN
#    casual quota (e.g. 12) move into the "carried forward" pool.
#  * The pool accumulates year after year (unused carried days stay in it).
#  * Casual leave is consumed from the year's own quota first, then the pool.
# Stored as: casual_total = own quota + pool, casual_carried_forward = pool,
#            casual_used = all casual days used that year (own + pool).
CARRY_FORWARD_MAX_DAYS = 6
# Balances from this year on are kept in sync with the previous year's leftover
# (older years keep the value they were created with). Not a yearly setting.
CARRY_FORWARD_SYNC_FROM_YEAR = 2027

WEEKEND_WORK_PREFIX = "weekend work request:"


def is_working_saturday(d: date) -> bool:
    """2nd and 4th Saturdays of the month are working days."""
    return ((d.day - 1) // 7 + 1) % 2 == 0


def get_working_days(start: date, end: date, db: Session) -> float:
    holidays = db.query(Holiday).filter(
        Holiday.date.between(start, end),
        Holiday.holiday_type == HolidayType.MANDATORY
    ).all()
    holiday_dates = {h.date for h in holidays}

    count = 0.0
    current = start
    while current <= end:
        is_sunday = current.weekday() == 6
        is_saturday = current.weekday() == 5
        working_sat = is_saturday and is_working_saturday(current)
        if not is_sunday and (not is_saturday or working_sat) and current not in holiday_dates:
            count += 1
        current += timedelta(days=1)
    return count


def get_weekend_days(start: date, end: date, db: Session = None) -> float:
    """Count weekend days + mandatory holiday weekdays (both earn special leave credit)."""
    mandatory_dates = set()
    if db:
        holidays = db.query(Holiday).filter(
            Holiday.date.between(start, end),
            Holiday.holiday_type == HolidayType.MANDATORY
        ).all()
        mandatory_dates = {h.date for h in holidays}
    count = 0.0
    current = start
    while current <= end:
        if current.weekday() >= 5 or current in mandatory_dates:
            count += 1
        current += timedelta(days=1)
    return count


def has_weekday_in_range(start: date, end: date, db: Session = None) -> bool:
    """Returns True if range contains regular weekdays (excluding mandatory holidays)."""
    mandatory_dates = set()
    if db:
        holidays = db.query(Holiday).filter(
            Holiday.date.between(start, end),
            Holiday.holiday_type == HolidayType.MANDATORY
        ).all()
        mandatory_dates = {h.date for h in holidays}
    current = start
    while current <= end:
        if current.weekday() < 5 and current not in mandatory_dates:
            return True
        current += timedelta(days=1)
    return False


def get_or_create_balance(
    user_id: int,
    year: int,
    db: Session,
    casual_total: float = 12.0,
    sick_total: float = 6.0,
    optional_total: float = 2.0,
) -> LeaveBalance:
    balance = db.query(LeaveBalance).filter(
        LeaveBalance.user_id == user_id,
        LeaveBalance.year == year
    ).first()
    if not balance:
        carried_forward = compute_carry_forward(_get_prev_balance(user_id, year, db))

        balance = LeaveBalance(
            user_id=user_id,
            year=year,
            casual_total=casual_total + carried_forward,
            casual_carried_forward=carried_forward,
            sick_total=sick_total,
            optional_total=optional_total,
        )
        db.add(balance)
        db.commit()
        db.refresh(balance)
    elif sync_carry_forward(balance, db):
        db.commit()
        db.refresh(balance)
    return balance


def casual_split(balance: LeaveBalance) -> dict:
    """Split a balance's casual leave into own-quota and carried-forward parts
    (own quota is consumed first)."""
    pool = balance.casual_carried_forward or 0.0
    total = balance.casual_total or 0.0
    used = balance.casual_used or 0.0
    own_total = max(0.0, total - pool)
    own_used = min(used, own_total)
    pool_used = min(pool, max(0.0, used - own_total))
    return {
        "own_total": own_total, "own_used": own_used,
        "pool_total": pool, "pool_used": pool_used,
    }


def compute_carry_forward(prev_balance: Optional[LeaveBalance]) -> float:
    """Pool for the next year = unused part of previous pool
    + min(unused own quota of previous year, CARRY_FORWARD_MAX_DAYS)."""
    if not prev_balance:
        return 0.0
    c = casual_split(prev_balance)
    pool_left = max(0.0, c["pool_total"] - c["pool_used"])
    own_left = max(0.0, c["own_total"] - c["own_used"])
    return pool_left + min(own_left, float(CARRY_FORWARD_MAX_DAYS))


def _get_prev_balance(user_id: int, year: int, db: Session) -> Optional[LeaveBalance]:
    """Balance of year-1, kept up to date. If the employee has an older balance
    but none for year-1 (no activity that year), year-1 is created so the
    carry-forward chain is not broken."""
    prev = db.query(LeaveBalance).filter(
        LeaveBalance.user_id == user_id, LeaveBalance.year == year - 1
    ).first()
    if prev is None:
        older = db.query(LeaveBalance).filter(
            LeaveBalance.user_id == user_id, LeaveBalance.year < year - 1
        ).first()
        if older is None:
            return None
        return get_or_create_balance(user_id, year - 1, db)
    if sync_carry_forward(prev, db):
        db.commit()
        db.refresh(prev)
    return prev


def sync_carry_forward(balance: LeaveBalance, db: Session) -> bool:
    """Re-align the carried-forward pool with the previous year's current
    leftover (changes when previous-year leaves are taken, cancelled, revoked
    or recorded later). Returns True if changed; caller commits."""
    if balance.year < CARRY_FORWARD_SYNC_FROM_YEAR:
        return False
    new_cf = compute_carry_forward(_get_prev_balance(balance.user_id, balance.year, db))
    old_cf = balance.casual_carried_forward or 0.0
    if abs(new_cf - old_cf) < 1e-9:
        return False
    balance.casual_total = (balance.casual_total or 0.0) - old_cf + new_cf
    balance.casual_carried_forward = new_cf
    return True


def sync_carry_forward_for_year(year: int, db: Session) -> None:
    """Bulk sync for reports that read LeaveBalance rows directly."""
    if year < CARRY_FORWARD_SYNC_FROM_YEAR:
        return
    sync_carry_forward_for_year(year - 1, db)  # previous years first (chain)
    changed = False
    for b in db.query(LeaveBalance).filter(LeaveBalance.year == year).all():
        if sync_carry_forward(b, db):
            changed = True
    if changed:
        db.commit()


def get_special_leave_available(user_id: int, year: int, balance: LeaveBalance, db: Session) -> float:
    """Return special leave days available to avail.
    Only credits where work_date (actual day worked) is >= 15 days ago are eligible.
    Falls back to earned_date for legacy rows without work_date.
    """
    cutoff = date.today() - timedelta(days=15)
    all_credits = db.query(SpecialLeaveCredit).filter(
        SpecialLeaveCredit.user_id == user_id,
        SpecialLeaveCredit.year == year,
    ).all()
    total_eligible = sum(
        c.days for c in all_credits
        if (c.work_date or c.earned_date) <= cutoff
    )
    available = max(0.0, total_eligible - balance.special_used)
    return available


def has_emergency_override_today(user_id: int, db: Session) -> bool:
    return db.query(EmergencyLeaveOverride).filter(
        EmergencyLeaveOverride.user_id == user_id,
        EmergencyLeaveOverride.override_date == date.today()
    ).first() is not None


def check_leave_availability(balance: LeaveBalance, leave_type: LeaveType, days: float, db: Session = None) -> tuple[bool, str]:
    if leave_type == LeaveType.LOP:
        # LOP is always available (no balance limit in practice)
        return True, ""
    if leave_type == LeaveType.SPECIAL:
        # For compensatory leave, only credits earned >= 15 days ago are eligible
        if db is not None:
            available = get_special_leave_available(balance.user_id, balance.year, balance, db)
        else:
            available = max(0.0, balance.special_total - balance.special_used)
        if days > available:
            cutoff_days = 15
            return False, (
                f"Insufficient eligible Special leave. "
                f"You have {available} day(s) available (special leave can be availed only {cutoff_days} days after it is earned). "
                f"Requested: {days}"
            )
        return True, ""
    checks = {
        LeaveType.CASUAL:    (balance.casual_total    - balance.casual_used,    "Casual"),
        LeaveType.SICK:      (balance.sick_total      - balance.sick_used,      "Sick"),
        LeaveType.OPTIONAL:  (balance.optional_total  - balance.optional_used,  "Optional"),
        LeaveType.MATERNITY: (balance.maternity_total - balance.maternity_used, "Maternity"),
        LeaveType.PATERNITY: (balance.paternity_total - balance.paternity_used, "Paternity"),
    }
    available, label = checks.get(leave_type, (0, "Unknown"))
    if days > available:
        return False, f"Insufficient {label} leave balance. Available: {available}, Requested: {days}"
    return True, ""


def validate_advance_notice(leave_type: LeaveType, start_date: date, total_days: float, urgent: bool, emergency_override: bool = False) -> tuple[bool, str]:
    """
    Casual leave advance notice rules:
    - 1-day casual: apply at least 7 days (1 week) in advance
    - 2+ day casual: apply at least 15 days in advance
    - urgent flag allows bypass (manager override up to 1 day prior)
    """
    if leave_type != LeaveType.CASUAL:
        return True, ""
    if emergency_override:
        return True, ""

    today = date.today()
    days_until_start = (start_date - today).days

    if total_days <= 1:
        required_days = 7
    else:
        required_days = 15

    if days_until_start < required_days:
        if urgent and days_until_start >= 1:
            # Manager override: allowed if at least 1 day prior
            return True, ""
        if days_until_start < 1:
            return False, (
                f"Casual leave must be applied at least 1 day in advance. "
                f"Cannot apply for today or past dates."
            )
        return False, (
            f"Casual leave of {total_days} day(s) must be applied at least "
            f"{required_days} days in advance. "
            f"You have only {days_until_start} day(s). "
            f"Mark as 'Urgent' if manager has approved an exception."
        )
    return True, ""


def get_combined_casual_notice_window(user_id: int, start_date: date, end_date: date, db: Session) -> tuple[date, date, float]:
    """
    Merge the requested range with any of the user's active (pending/approved) casual
    leave requests that touch or overlap it, so the advance-notice check can't be
    dodged by splitting one multi-day leave into consecutive single-day applications.
    Returns (combined_start, combined_end, extra_days_from_other_requests).
    """
    active_statuses = [LeaveStatus.PENDING, LeaveStatus.APPROVED_BY_MANAGER, LeaveStatus.APPROVED]
    existing = db.query(LeaveRequest).filter(
        LeaveRequest.user_id == user_id,
        LeaveRequest.leave_type == LeaveType.CASUAL,
        LeaveRequest.status.in_(active_statuses),
    ).all()

    combined_start, combined_end = start_date, end_date
    combined_days = 0.0
    merged_ids = set()
    merged_any = True
    while merged_any:
        merged_any = False
        for req in existing:
            if req.id in merged_ids:
                continue
            if req.end_date + timedelta(days=1) < combined_start or req.start_date - timedelta(days=1) > combined_end:
                continue
            combined_start = min(combined_start, req.start_date)
            combined_end = max(combined_end, req.end_date)
            combined_days += req.total_days
            merged_ids.add(req.id)
            merged_any = True
    return combined_start, combined_end, combined_days


def is_manager_on_leave(manager_id: int, start_date: date, end_date: date, db: Session) -> bool:
    """Check if the manager has an approved leave overlapping with the given dates."""
    overlapping = db.query(LeaveRequest).filter(
        LeaveRequest.user_id == manager_id,
        LeaveRequest.status == LeaveStatus.APPROVED,
        LeaveRequest.start_date <= end_date,
        LeaveRequest.end_date >= start_date,
    ).first()
    return overlapping is not None


def get_admin_user(db: Session) -> Optional[User]:
    """Return the first active Admin user."""
    return db.query(User).filter(
        User.role == UserRole.ADMIN,
        User.is_active == True
    ).first()


def deduct_leave(balance: LeaveBalance, leave_type: LeaveType, days: float):
    if leave_type == LeaveType.CASUAL:
        balance.casual_used += days
    elif leave_type == LeaveType.SICK:
        balance.sick_used += days
    elif leave_type == LeaveType.OPTIONAL:
        balance.optional_used += days
    elif leave_type == LeaveType.MATERNITY:
        balance.maternity_used += days
    elif leave_type == LeaveType.PATERNITY:
        balance.paternity_used += days
    elif leave_type == LeaveType.SPECIAL:
        balance.special_used += days
    elif leave_type == LeaveType.LOP:
        balance.lop_used += days


def restore_leave(balance: LeaveBalance, leave_type: LeaveType, days: float):
    if leave_type == LeaveType.CASUAL:
        balance.casual_used = max(0, balance.casual_used - days)
    elif leave_type == LeaveType.SICK:
        balance.sick_used = max(0, balance.sick_used - days)
    elif leave_type == LeaveType.OPTIONAL:
        balance.optional_used = max(0, balance.optional_used - days)
    elif leave_type == LeaveType.MATERNITY:
        balance.maternity_used = max(0, balance.maternity_used - days)
    elif leave_type == LeaveType.PATERNITY:
        balance.paternity_used = max(0, balance.paternity_used - days)
    elif leave_type == LeaveType.SPECIAL:
        balance.special_used = max(0, balance.special_used - days)
    elif leave_type == LeaveType.LOP:
        balance.lop_used = max(0, balance.lop_used - days)


def _is_weekend_work_leave(leave: LeaveRequest) -> bool:
    return (
        leave.leave_type == LeaveType.SPECIAL
        and (leave.reason or "").strip().lower().startswith(WEEKEND_WORK_PREFIX)
    )


def _segment_total_days(leave: LeaveRequest, start: date, end: date, db: Session) -> float:
    if _is_weekend_work_leave(leave):
        return get_weekend_days(start, end, db)
    if leave.leave_type in (LeaveType.MATERNITY, LeaveType.PATERNITY):
        return (end - start).days + 1
    return get_working_days(start, end, db)


def revoke_leave_days(leave: LeaveRequest, revoke_start: date, revoke_end: date, db: Session) -> tuple[LeaveRequest, float]:
    """
    Revoke all or part of an approved leave request.
    - Full-range revoke: marks `leave` itself REVOKED, as before.
    - Partial revoke: shrinks `leave` to whichever remaining segment stays adjacent to its
      original start date, spins off a new APPROVED row for a trailing segment when the
      revoked range falls in the middle, and creates a new REVOKED row for the revoked dates.
    Restores the revoked days to the employee's balance (weekend-work credits are left
    untouched, matching prior full-revoke behavior).
    Returns (revoked_record, revoked_days) describing what was actually revoked, for use
    in the revoke notification email.
    """
    balance = get_or_create_balance(leave.user_id, leave.start_date.year, db)
    has_leading = revoke_start > leave.start_date
    has_trailing = revoke_end < leave.end_date

    if not has_leading and not has_trailing:
        leave.status = LeaveStatus.REVOKED
        revoked_days = leave.total_days
        if not _is_weekend_work_leave(leave):
            restore_leave(balance, leave.leave_type, revoked_days)
        return leave, revoked_days

    revoked_days = _segment_total_days(leave, revoke_start, revoke_end, db)

    def clone(start: date, end: date, status: LeaveStatus) -> LeaveRequest:
        row = LeaveRequest(
            user_id=leave.user_id, leave_type=leave.leave_type,
            start_date=start, end_date=end,
            total_days=_segment_total_days(leave, start, end, db),
            reason=leave.reason, status=status, half_day=False, half_day_type=None,
            is_retroactive=leave.is_retroactive, urgent=leave.urgent,
            manager_id=leave.manager_id, manager_action=leave.manager_action,
            manager_comment=leave.manager_comment, manager_action_at=leave.manager_action_at,
            main_manager_id=leave.main_manager_id, main_manager_action=leave.main_manager_action,
            main_manager_comment=leave.main_manager_comment, main_manager_action_at=leave.main_manager_action_at,
            hr_notified=leave.hr_notified,
        )
        db.add(row)
        return row

    if has_leading:
        if has_trailing:
            clone(revoke_end + timedelta(days=1), leave.end_date, LeaveStatus.APPROVED)
        leave.end_date = revoke_start - timedelta(days=1)
        leave.total_days = _segment_total_days(leave, leave.start_date, leave.end_date, db)
        revoked_record = clone(revoke_start, revoke_end, LeaveStatus.REVOKED)
    else:
        revoked_record = clone(revoke_start, revoke_end, LeaveStatus.REVOKED)
        leave.start_date = revoke_end + timedelta(days=1)
        leave.total_days = _segment_total_days(leave, leave.start_date, leave.end_date, db)

    if not _is_weekend_work_leave(leave):
        restore_leave(balance, leave.leave_type, revoked_days)

    return revoked_record, revoked_days


def create_leave_request(user_id: int, data: LeaveRequestCreate, db: Session, bypass_policy: bool = False):
    today = date.today()
    is_weekend_work_request = (
        data.leave_type == LeaveType.SPECIAL
        and (data.reason or "").strip().lower().startswith(WEEKEND_WORK_PREFIX)
    )
    emergency_override_active = has_emergency_override_today(user_id, db)

    # Sick leave: allow retroactive applications (past dates)
    # Other types: only allow today or future (unless retroactive flag)
    if not bypass_policy and data.leave_type != LeaveType.SICK and not is_weekend_work_request and not data.is_retroactive and not emergency_override_active:
        if data.start_date < today:
            raise ValueError("Leave start date cannot be in the past. For sick leave applied after return, use the retroactive option.")

    if is_weekend_work_request:
        if has_weekday_in_range(data.start_date, data.end_date, db):
            raise ValueError("Weekend work request must include only Saturday/Sunday or company declared holiday dates.")
        total_days = get_weekend_days(data.start_date, data.end_date, db)
        if data.half_day:
            if data.start_date != data.end_date:
                raise ValueError("Half-day weekend request can be applied for a single date only.")
            total_days = 0.5
        if total_days <= 0:
            raise ValueError("Select at least one weekend day for weekend work request.")
    elif data.leave_type in (LeaveType.MATERNITY, LeaveType.PATERNITY):
        # Maternity/Paternity counts all calendar days including weekends & holidays
        total_days = (data.end_date - data.start_date).days + 1
    else:
        total_days = get_working_days(data.start_date, data.end_date, db)
        if data.half_day:
            total_days = 0.5

    # Advance notice validation for casual leave — combine with adjacent/overlapping
    # active casual requests so the notice period can't be dodged by splitting a
    # multi-day leave into consecutive single-day applications.
    notice_start, notice_days = data.start_date, total_days
    if data.leave_type == LeaveType.CASUAL:
        merged_start, merged_end, extra_days = get_combined_casual_notice_window(
            user_id, data.start_date, data.end_date, db
        )
        if extra_days > 0:
            notice_start = merged_start
            notice_days = total_days + extra_days

    ok_notice, notice_msg = (True, "") if bypass_policy else validate_advance_notice(
        data.leave_type, notice_start, notice_days, data.urgent, emergency_override_active
    )
    if not ok_notice:
        if notice_days != total_days:
            notice_msg += (
                f" This request is adjacent to your existing casual leave request(s), forming a "
                f"combined {notice_days:g}-day leave, which requires the longer notice period."
            )
        raise ValueError(notice_msg)

    # Optional leave: must be on a declared optional holiday date
    if data.leave_type == LeaveType.OPTIONAL:
        if data.start_date != data.end_date:
            raise ValueError("Optional leave must be a single-day request — select one optional holiday.")
        optional_holiday = db.query(Holiday).filter(
            Holiday.date == data.start_date,
            Holiday.holiday_type == HolidayType.OPTIONAL,
        ).first()
        if not optional_holiday:
            raise ValueError(
                f"{data.start_date} is not a declared optional holiday. "
                "Optional leave can only be taken on the optional holidays listed in the company calendar."
            )

    # Check for overlapping leave on the same dates (pending or already approved)
    if not is_weekend_work_request:
        overlap = db.query(LeaveRequest).filter(
            LeaveRequest.user_id == user_id,
            LeaveRequest.status.in_([LeaveStatus.PENDING, LeaveStatus.APPROVED, LeaveStatus.APPROVED_BY_MANAGER]),
            LeaveRequest.start_date <= data.end_date,
            LeaveRequest.end_date >= data.start_date,
        ).first()
        if overlap:
            raise ValueError(
                f"You already have a {overlap.status.value.replace('_', ' ')} "
                f"{overlap.leave_type.value} leave from {overlap.start_date} to {overlap.end_date} "
                f"overlapping the selected dates."
            )

    if not is_weekend_work_request:
        year = data.start_date.year
        balance = get_or_create_balance(user_id, year, db)
        ok, msg = check_leave_availability(balance, data.leave_type, total_days, db)
        if not ok:
            raise ValueError(msg)

    user = db.query(User).filter(User.id == user_id).first()

    # Manager and HR leave requests must be approved by Admin.
    if user.role in [UserRole.MANAGER, UserRole.HR]:
        admin = get_admin_user(db)
        if not admin:
            raise ValueError("No active admin user available for approval routing.")
        approver_id = admin.id
    else:
        # Default approver is assigned manager; if manager is on leave, route to Admin.
        approver_id = user.manager_id
        if approver_id and is_manager_on_leave(approver_id, data.start_date, data.end_date, db):
            admin = get_admin_user(db)
            if admin:
                approver_id = admin.id

    leave = LeaveRequest(
        user_id=user_id,
        leave_type=data.leave_type,
        start_date=data.start_date,
        end_date=data.end_date,
        total_days=total_days,
        reason=data.reason,
        half_day=data.half_day,
        half_day_type=data.half_day_type,
        is_retroactive=data.is_retroactive,
        urgent=data.urgent,
        manager_id=approver_id,
    )
    db.add(leave)
    db.commit()
    db.refresh(leave)
    return leave
