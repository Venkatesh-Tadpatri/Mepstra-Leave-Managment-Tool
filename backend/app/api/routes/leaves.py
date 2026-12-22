from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import or_, and_, extract
from typing import List, Optional
from datetime import date, datetime
from app.db.database import get_db
from app.api.deps import get_current_user
from app.schemas.schemas import LeaveRequestCreate, HRLeaveRecordCreate, LeaveRequestResponse, LeaveRequestUpdate, LeaveBalanceResponse
from app.models.models import LeaveRequest, LeaveBalance, LeaveStatus, LeaveType, User, UserRole, SpecialLeaveCredit, Holiday
from app.services.leave_service import create_leave_request, get_or_create_balance, deduct_leave, restore_leave, revoke_leave_days
from app.services.email_service import send_leave_request_email, send_leave_status_email, send_admin_approved_manager_notification, send_hr_leave_notification_email

router = APIRouter(prefix="/leaves", tags=["Leaves"])


@router.post("/hr-record", response_model=LeaveRequestResponse, status_code=201)
def hr_record_leave(data: HRLeaveRecordCreate, db: Session = Depends(get_db),
                    current_user: User = Depends(get_current_user)):
    """Record a missed or emergency leave directly for an employee."""
    if current_user.role not in [UserRole.HR, UserRole.ADMIN, UserRole.MAIN_MANAGER]:
        raise HTTPException(403, "HR or Admin access required")
    employee = db.query(User).filter(User.id == data.employee_id, User.is_active == True).first()
    if not employee:
        raise HTTPException(404, "Employee not found")
    manager_id = data.manager_id or employee.manager_id
    if manager_id and not db.query(User).filter(User.id == manager_id, User.is_active == True).first():
        raise HTTPException(400, "Selected manager not found")
    try:
        # HR records are allowed for past dates and bypass advance-notice rules;
        # normal employee submissions continue using the standard policy checks.
        leave = create_leave_request(employee.id, data, db, bypass_policy=True)
    except ValueError as e:
        raise HTTPException(400, str(e))
    leave.manager_id = manager_id
    leave.status = LeaveStatus.APPROVED
    leave.manager_action = "hr_recorded"
    leave.manager_action_at = datetime.utcnow()
    leave.manager_comment = f"Recorded by HR: {current_user.full_name}"
    balance = get_or_create_balance(employee.id, leave.start_date.year, db)
    deduct_leave(balance, leave.leave_type, leave.total_days)
    db.commit()
    db.refresh(leave)
    return leave

WEEKEND_WORK_PREFIX = "weekend work request:"


def _is_weekend_work_request(leave: LeaveRequest) -> bool:
    return (
        leave.leave_type == LeaveType.SPECIAL
        and (leave.reason or "").strip().lower().startswith(WEEKEND_WORK_PREFIX)
    )


def _resolve_revoke_range(leave: LeaveRequest, data: LeaveRequestUpdate) -> tuple[date, date]:
    """Validate the (optional) partial-revoke date range, defaulting to the full leave."""
    revoke_start = data.revoke_start or leave.start_date
    revoke_end = data.revoke_end or leave.end_date
    if revoke_start > revoke_end:
        raise HTTPException(400, "revoke_start must be on or before revoke_end")
    if revoke_start < leave.start_date or revoke_end > leave.end_date:
        raise HTTPException(400, f"Revoke range must fall within the leave's dates ({leave.start_date} to {leave.end_date})")
    if leave.half_day and (revoke_start != leave.start_date or revoke_end != leave.end_date):
        raise HTTPException(400, "Half-day leave cannot be partially revoked")
    return revoke_start, revoke_end


def _credit_special_leave(leave: LeaveRequest, balance: LeaveBalance, db: Session):
    """Credit special leave balance and record a SpecialLeaveCredit for the 15-day avail rule.
    work_date  = the date the employee actually worked (start_date of the weekend request).
    earned_date = the date the credit was approved/granted (today).
    The 15-day cooling period is measured from work_date.
    """
    balance.special_total += leave.total_days
    credit = SpecialLeaveCredit(
        user_id=leave.user_id,
        year=leave.start_date.year,
        days=leave.total_days,
        work_date=leave.start_date,   # actual date worked
        earned_date=date.today(),     # approval date
    )
    db.add(credit)


@router.post("", response_model=LeaveRequestResponse, status_code=201)
def apply_leave(data: LeaveRequestCreate, background_tasks: BackgroundTasks,
                db: Session = Depends(get_db),
                current_user: User = Depends(get_current_user)):
    try:
        leave = create_leave_request(current_user.id, data, db)
    except ValueError as e:
        raise HTTPException(400, str(e))

    # Send email to manager/approver in background
    if leave.manager_id:
        approver = db.query(User).filter(User.id == leave.manager_id).first()
        if approver:
            background_tasks.add_task(
                send_leave_request_email,
                current_user.full_name, leave.leave_type.value,
                leave.start_date, leave.end_date, leave.total_days,
                leave.reason, approver.email, approver.full_name, leave.id
            )

    # Notify all active HR users (skip if the applicant is HR themselves)
    for hr in db.query(User).filter(User.role == UserRole.HR, User.is_active == True, User.id != current_user.id).all():
        background_tasks.add_task(
            send_leave_request_email,
            current_user.full_name, leave.leave_type.value,
            leave.start_date, leave.end_date, leave.total_days,
            leave.reason, hr.email, hr.full_name, leave.id
        )

    db.refresh(leave)
    return leave


@router.get("", response_model=List[LeaveRequestResponse])
def get_leaves(
    status: Optional[str] = None,
    year: Optional[int] = None,
    leave_type: Optional[str] = None,
    team: Optional[bool] = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    q = db.query(LeaveRequest)

    is_limited_admin = current_user.role == UserRole.ADMIN and current_user.manager_id is not None

    if team and current_user.role == UserRole.MANAGER:
        # Manager sees their own leave + all assigned employees' leaves
        managed_ids = [
            u.id for u in db.query(User).filter(
                User.manager_id == current_user.id,
                User.is_active == True
            ).all()
        ]
        q = q.filter(LeaveRequest.user_id.in_([current_user.id] + managed_ids))
    elif team and current_user.role == UserRole.HR:
        pass  # HR sees all leaves
    elif current_user.role in [UserRole.EMPLOYEE, UserRole.TEAM_LEAD, UserRole.MANAGER, UserRole.HR] or is_limited_admin:
        q = q.filter(LeaveRequest.user_id == current_user.id)
    elif current_user.role in [UserRole.MAIN_MANAGER, UserRole.ADMIN]:
        pass  # main admin / main_manager sees all

    if status:
        q = q.filter(LeaveRequest.status == status)
    if year:
        # Include any leave that overlaps the year (e.g. 21 Dec 2026 - 01 Jan 2027 shows in both)
        q = q.filter(LeaveRequest.start_date <= date(year, 12, 31), LeaveRequest.end_date >= date(year, 1, 1))
    if leave_type:
        q = q.filter(LeaveRequest.leave_type == leave_type)

    return q.order_by(LeaveRequest.created_at.desc()).all()


@router.get("/pending", response_model=List[LeaveRequestResponse])
def get_pending_approvals(db: Session = Depends(get_db),
                          current_user: User = Depends(get_current_user)):
    if current_user.role == UserRole.TEAM_LEAD:
        dept_ids = [u.id for u in db.query(User).filter(
            User.department_id == current_user.department_id,
            User.is_active == True,
            User.role.in_([UserRole.EMPLOYEE, UserRole.TEAM_LEAD])
        ).all()]
        return (
            db.query(LeaveRequest)
            .filter(
                LeaveRequest.user_id.in_(dept_ids),
                LeaveRequest.status == LeaveStatus.PENDING
            )
            .all()
        )
    if current_user.role == UserRole.MANAGER:
        return (
            db.query(LeaveRequest)
            .join(User, LeaveRequest.user_id == User.id)
            .filter(
                User.manager_id == current_user.id,
                LeaveRequest.status == LeaveStatus.PENDING
            )
            .all()
        )
    elif current_user.role in [UserRole.MAIN_MANAGER, UserRole.ADMIN]:
        # Limited admin (Admin dept employee) has no approval rights
        if current_user.role == UserRole.ADMIN and current_user.manager_id is not None:
            return []
        # Main admin / main_manager see all pending leaves
        return db.query(LeaveRequest).filter(
            LeaveRequest.status == LeaveStatus.PENDING
        ).all()
    elif current_user.role == UserRole.HR:
        # HR view-only: sees all pending
        return db.query(LeaveRequest).filter(
            LeaveRequest.status == LeaveStatus.PENDING
        ).all()
    return []


@router.get("/balance", response_model=LeaveBalanceResponse)
def get_balance(year: Optional[int] = None, db: Session = Depends(get_db),
                current_user: User = Depends(get_current_user)):
    y = year or date.today().year
    return get_or_create_balance(current_user.id, y, db)


@router.get("/special-credits")
def get_special_credits(year: Optional[int] = None, db: Session = Depends(get_db),
                        current_user: User = Depends(get_current_user)):
    """Return all special leave credits for the current user with cooling-period info."""
    from datetime import timedelta
    y = year or date.today().year
    credits = db.query(SpecialLeaveCredit).filter(
        SpecialLeaveCredit.user_id == current_user.id,
        SpecialLeaveCredit.year == y,
    ).order_by(SpecialLeaveCredit.earned_date).all()
    today = date.today()
    result = []
    for c in credits:
        # Cooling period starts from work_date (when employee actually worked).
        # Fall back to earned_date for legacy rows that predate the work_date column.
        cooling_start = c.work_date if c.work_date else c.earned_date
        available_from = cooling_start + timedelta(days=15)
        result.append({
            "id": c.id,
            "days": c.days,
            "work_date": str(cooling_start),
            "earned_date": str(c.earned_date),
            "available_from": str(available_from),
            "is_eligible": today >= available_from,
        })
    return result


@router.get("/balance/{user_id}", response_model=LeaveBalanceResponse)
def get_user_balance(user_id: int, year: Optional[int] = None,
                     db: Session = Depends(get_db),
                     current_user: User = Depends(get_current_user)):
    if current_user.role not in [UserRole.ADMIN, UserRole.HR, UserRole.MAIN_MANAGER, UserRole.MANAGER]:
        raise HTTPException(403, "Not authorized")
    y = year or date.today().year
    return get_or_create_balance(user_id, y, db)


@router.get("/report")
def leave_report(
    year: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Admin/HR/Manager: full leave report with monthly breakdown and per-employee records."""
    allowed = [UserRole.ADMIN, UserRole.MAIN_MANAGER, UserRole.HR, UserRole.MANAGER, UserRole.TEAM_LEAD]
    if current_user.role not in allowed:
        raise HTTPException(403, "Not authorized")
    if current_user.role == UserRole.ADMIN and current_user.manager_id is not None:
        raise HTTPException(403, "Not authorized")

    y = year or date.today().year

    q = db.query(LeaveRequest).filter(
        LeaveRequest.status.in_([LeaveStatus.APPROVED, LeaveStatus.REJECTED]),
        LeaveRequest.start_date.between(date(y, 1, 1), date(y, 12, 31)),
        # Exclude weekend work SUBMISSIONS (not a leave day taken).
        # Compensate leaves (SPECIAL type with normal reason) are still included.
        ~(
            (LeaveRequest.leave_type == LeaveType.SPECIAL) &
            LeaveRequest.reason.like("Weekend work request:%")
        ),
    )
    if current_user.role == UserRole.MANAGER:
        assigned_ids = [u.id for u in db.query(User).filter(
            User.manager_id == current_user.id, User.is_active == True).all()]
        q = q.filter(LeaveRequest.user_id.in_(assigned_ids))
    elif current_user.role == UserRole.TEAM_LEAD:
        dept_ids = [u.id for u in db.query(User).filter(
            User.department_id == current_user.department_id,
            User.is_active == True,
            User.role.in_([UserRole.EMPLOYEE, UserRole.TEAM_LEAD])
        ).all()]
        q = q.filter(LeaveRequest.user_id.in_(dept_ids))

    reqs = q.order_by(LeaveRequest.start_date.asc()).all()

    monthly = {m: 0.0 for m in range(1, 13)}
    for r in reqs:
        if r.status == LeaveStatus.APPROVED:
            monthly[r.start_date.month] += r.total_days

    emp_map: dict = {}
    for r in reqs:
        uid = r.user_id
        if uid not in emp_map:
            u = r.user
            emp_map[uid] = {
                "employee_name": u.full_name if u else "—",
                "profile_image": u.profile_image if u else None,
                "department": u.department.name if u and u.department else "—",
                "role": u.role.value if u and u.role else "—",
                "business_unit": u.business_unit.value if u and u.business_unit else None,
                "count": 0.0,
                "leaves": [],
                "rejected_leaves": [],
            }
        entry = {
            "start_date": str(r.start_date),
            "end_date": str(r.end_date),
            "days": r.total_days,
            "leave_type": r.leave_type.value if r.leave_type else "—",
            "reason": r.reason or "",
            "applied_on": r.created_at.strftime("%d/%m/%Y %I:%M %p") if r.created_at else "—",
        }
        if r.status == LeaveStatus.APPROVED:
            approved_by = "—"
            if r.main_manager and r.main_manager_action == "approve":
                approved_by = r.main_manager.full_name
            elif r.manager and r.manager_action == "approve":
                approved_by = r.manager.full_name
            emp_map[uid]["count"] += r.total_days
            emp_map[uid]["leaves"].append({**entry, "approved_by": approved_by})
        else:
            rejected_by = "—"
            comment = ""
            if r.main_manager and r.main_manager_action == "reject":
                rejected_by = r.main_manager.full_name
                comment = r.main_manager_comment or ""
            elif r.manager and r.manager_action == "reject":
                rejected_by = r.manager.full_name
                comment = r.manager_comment or ""
            emp_map[uid]["rejected_leaves"].append({**entry, "rejected_by": rejected_by, "comment": comment})

    # Keep employees who have at least one approved or rejected leave in scope
    # (the frontend separately filters the default table view to approved-only)
    employees = [e for e in emp_map.values() if e["leaves"] or e["rejected_leaves"]]

    return {
        "year": y,
        "total": sum(r.total_days for r in reqs if r.status == LeaveStatus.APPROVED),
        "monthly": [{"month": m, "count": monthly[m]} for m in range(1, 13)],
        "employees": employees,
    }


@router.get("/weekend-work-report")
def weekend_work_report(
    year: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """All roles: employees/managers/HR see weekend work records scoped to their access."""
    allowed = [UserRole.ADMIN, UserRole.MAIN_MANAGER, UserRole.HR, UserRole.MANAGER, UserRole.TEAM_LEAD, UserRole.EMPLOYEE]
    if current_user.role not in allowed:
        raise HTTPException(403, "Not authorized")

    y = year or date.today().year

    q = db.query(LeaveRequest).filter(
        LeaveRequest.leave_type == LeaveType.SPECIAL,
        LeaveRequest.status == LeaveStatus.APPROVED,
        LeaveRequest.start_date.between(date(y, 1, 1), date(y, 12, 31)),
    )
    if current_user.role == UserRole.EMPLOYEE:
        q = q.filter(LeaveRequest.user_id == current_user.id)
    elif current_user.role == UserRole.MANAGER:
        assigned_ids = [u.id for u in db.query(User).filter(
            User.manager_id == current_user.id, User.is_active == True).all()]
        q = q.filter(LeaveRequest.user_id.in_(assigned_ids))
    elif current_user.role == UserRole.TEAM_LEAD:
        dept_ids = [u.id for u in db.query(User).filter(
            User.department_id == current_user.department_id,
            User.is_active == True,
            User.role.in_([UserRole.EMPLOYEE, UserRole.TEAM_LEAD])
        ).all()]
        q = q.filter(LeaveRequest.user_id.in_(dept_ids))

    reqs = q.order_by(LeaveRequest.start_date.asc()).all()

    holidays = {h.date: h.name for h in db.query(Holiday).filter(
        extract("year", Holiday.date) == y
    ).all()}

    emp_map: dict = {}
    for r in reqs:
        uid = r.user_id
        if uid not in emp_map:
            u = r.user
            emp_map[uid] = {
                "employee_name": u.full_name if u else "—",
                "profile_image": u.profile_image if u else None,
                "department": u.department.name if u and u.department else "—",
                "role": u.role.value if u and u.role else "—",
                "count": 0.0,
                "records": [],
            }
        emp_map[uid]["count"] += r.total_days
        work_date = r.start_date
        if work_date in holidays:
            day_type = f"Holiday — {holidays[work_date]}"
        else:
            day_type = work_date.strftime("%A")
        reason = r.reason or ""
        if reason.lower().startswith("weekend work request:"):
            reason = reason[len("weekend work request:"):].strip()
        approved_by = "—"
        if r.main_manager and r.main_manager_action == "approve":
            approved_by = r.main_manager.full_name
        elif r.manager and r.manager_action == "approve":
            approved_by = r.manager.full_name
        emp_map[uid]["records"].append({
            "date": str(work_date),
            "day": day_type,
            "reason": reason,
            "approved_by": approved_by,
            "days": r.total_days,
        })

    return {
        "year": y,
        "total_employees": len(emp_map),
        "total_days": sum(r.total_days for r in reqs),
        "employees": list(emp_map.values()),
    }


@router.get("/{leave_id}", response_model=LeaveRequestResponse)
def get_leave(leave_id: int, db: Session = Depends(get_db),
              current_user: User = Depends(get_current_user)):
    leave = db.query(LeaveRequest).filter(LeaveRequest.id == leave_id).first()
    if not leave:
        raise HTTPException(404, "Leave not found")
    if current_user.role == UserRole.EMPLOYEE and leave.user_id != current_user.id:
        raise HTTPException(403, "Not authorized")
    return leave


@router.put("/{leave_id}/action", response_model=LeaveRequestResponse)
def action_leave(leave_id: int, data: LeaveRequestUpdate, background_tasks: BackgroundTasks,
                 db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_user)):
    # HR, Team Lead, and limited Admin (Admin dept employee) are view-only
    if current_user.role == UserRole.HR:
        raise HTTPException(403, "HR has view-only access to leave records")
    if current_user.role == UserRole.TEAM_LEAD:
        raise HTTPException(403, "Team leads have view-only access to leave records")
    if current_user.role == UserRole.ADMIN and current_user.manager_id is not None:
        raise HTTPException(403, "Admin employees cannot approve or reject leave records")

    leave = db.query(LeaveRequest).filter(LeaveRequest.id == leave_id).first()
    if not leave:
        raise HTTPException(404, "Leave not found")

    employee = db.query(User).filter(User.id == leave.user_id).first()

    if current_user.role in [UserRole.MANAGER, UserRole.TEAM_LEAD]:
        if employee.manager_id != current_user.id:
            raise HTTPException(403, "Not your team's leave")

        if data.action == "approve" and _is_weekend_work_request(leave):
            if date.today() < leave.start_date:
                raise HTTPException(400, f"Weekend work request can only be approved on or after the work date ({leave.start_date})")

        if data.action == "revoke":
            if leave.status != LeaveStatus.APPROVED:
                raise HTTPException(400, "Only approved leaves can be revoked")
            if date.today() < leave.start_date:
                raise HTTPException(400, f"This leave can only be revoked on or after its start date ({leave.start_date})")
            revoke_start, revoke_end = _resolve_revoke_range(leave, data)
            revoked_record, revoked_days = revoke_leave_days(leave, revoke_start, revoke_end, db)
            revoked_record.manager_comment = data.comment
            revoked_record.manager_action = "revoke"
            revoked_record.manager_action_at = datetime.utcnow()
            db.commit()
            background_tasks.add_task(
                send_leave_status_email,
                employee.email, employee.full_name,
                revoked_record.leave_type.value, revoked_record.start_date, revoked_record.end_date,
                revoked_days, "revoked", data.comment or "", leave.reason
            )
            for hr in db.query(User).filter(User.role == UserRole.HR, User.is_active == True, User.id != employee.id).all():
                background_tasks.add_task(
                    send_hr_leave_notification_email,
                    hr.email, hr.full_name, employee.full_name,
                    revoked_record.leave_type.value, revoked_record.start_date, revoked_record.end_date,
                    revoked_days, "revoked", data.comment or "", leave.reason
                )
        else:
            if leave.status != LeaveStatus.PENDING:
                raise HTTPException(400, "Leave is not pending")
            if data.action == "approve":
                leave.status = LeaveStatus.APPROVED
                balance = get_or_create_balance(leave.user_id, leave.start_date.year, db)
                if _is_weekend_work_request(leave):
                    _credit_special_leave(leave, balance, db)
                else:
                    deduct_leave(balance, leave.leave_type, leave.total_days)
                db.commit()
                background_tasks.add_task(
                    send_leave_status_email,
                    employee.email, employee.full_name,
                    leave.leave_type.value, leave.start_date, leave.end_date,
                    leave.total_days, "approved", data.comment or "", leave.reason
                )
                for hr in db.query(User).filter(User.role == UserRole.HR, User.is_active == True, User.id != employee.id).all():
                    background_tasks.add_task(
                        send_hr_leave_notification_email,
                        hr.email, hr.full_name, employee.full_name,
                        leave.leave_type.value, leave.start_date, leave.end_date,
                        leave.total_days, "approved", data.comment or "", leave.reason
                    )
            else:
                leave.status = LeaveStatus.REJECTED
                background_tasks.add_task(
                    send_leave_status_email,
                    employee.email, employee.full_name,
                    leave.leave_type.value, leave.start_date, leave.end_date,
                    leave.total_days, "rejected", data.comment or "", leave.reason
                )
                for hr in db.query(User).filter(User.role == UserRole.HR, User.is_active == True, User.id != employee.id).all():
                    background_tasks.add_task(
                        send_hr_leave_notification_email,
                        hr.email, hr.full_name, employee.full_name,
                        leave.leave_type.value, leave.start_date, leave.end_date,
                        leave.total_days, "rejected", data.comment or "", leave.reason
                    )
        leave.manager_comment = data.comment
        leave.manager_action = data.action
        leave.manager_action_at = datetime.utcnow()

    elif current_user.role in [UserRole.MAIN_MANAGER, UserRole.ADMIN]:
        if data.action == "approve" and _is_weekend_work_request(leave):
            if date.today() < leave.start_date:
                raise HTTPException(400, f"Weekend work request can only be approved on or after the work date ({leave.start_date})")

        if data.action == "revoke":
            if leave.status != LeaveStatus.APPROVED:
                raise HTTPException(400, "Only approved leaves can be revoked")
            if date.today() < leave.start_date:
                raise HTTPException(400, f"This leave can only be revoked on or after its start date ({leave.start_date})")
            revoke_start, revoke_end = _resolve_revoke_range(leave, data)
            revoked_record, revoked_days = revoke_leave_days(leave, revoke_start, revoke_end, db)
            revoked_record.main_manager_id = current_user.id
            revoked_record.main_manager_comment = data.comment
            revoked_record.main_manager_action = "revoke"
            revoked_record.main_manager_action_at = datetime.utcnow()
            db.commit()
            background_tasks.add_task(
                send_leave_status_email,
                employee.email, employee.full_name,
                revoked_record.leave_type.value, revoked_record.start_date, revoked_record.end_date,
                revoked_days, "revoked", data.comment or "", leave.reason
            )
            for hr in db.query(User).filter(User.role == UserRole.HR, User.is_active == True, User.id != employee.id).all():
                background_tasks.add_task(
                    send_hr_leave_notification_email,
                    hr.email, hr.full_name, employee.full_name,
                    revoked_record.leave_type.value, revoked_record.start_date, revoked_record.end_date,
                    revoked_days, "revoked", data.comment or "", leave.reason
                )
        else:
            if leave.status != LeaveStatus.PENDING:
                raise HTTPException(400, "Leave cannot be actioned at this stage")
            if data.action == "approve":
                leave.status = LeaveStatus.APPROVED
                balance = get_or_create_balance(leave.user_id, leave.start_date.year, db)
                if _is_weekend_work_request(leave):
                    _credit_special_leave(leave, balance, db)
                else:
                    deduct_leave(balance, leave.leave_type, leave.total_days)
                db.commit()
                background_tasks.add_task(
                    send_leave_status_email,
                    employee.email, employee.full_name,
                    leave.leave_type.value, leave.start_date, leave.end_date,
                    leave.total_days, "approved", data.comment or "", leave.reason
                )
                for hr in db.query(User).filter(User.role == UserRole.HR, User.is_active == True, User.id != employee.id).all():
                    background_tasks.add_task(
                        send_hr_leave_notification_email,
                        hr.email, hr.full_name, employee.full_name,
                        leave.leave_type.value, leave.start_date, leave.end_date,
                        leave.total_days, "approved", data.comment or "", leave.reason
                    )
                if leave.manager_id and leave.manager_id != current_user.id:
                    assigned_mgr = db.query(User).filter(User.id == leave.manager_id).first()
                    if assigned_mgr and assigned_mgr.role not in [UserRole.ADMIN, UserRole.MAIN_MANAGER]:
                        background_tasks.add_task(
                            send_admin_approved_manager_notification,
                            assigned_mgr.email, assigned_mgr.full_name,
                            employee.full_name, leave.leave_type.value,
                            leave.start_date, leave.end_date, leave.total_days,
                            leave.reason, data.comment or ""
                        )
            else:
                leave.status = LeaveStatus.REJECTED
                background_tasks.add_task(
                    send_leave_status_email,
                    employee.email, employee.full_name,
                    leave.leave_type.value, leave.start_date, leave.end_date,
                    leave.total_days, "rejected", data.comment or "", leave.reason
                )
                for hr in db.query(User).filter(User.role == UserRole.HR, User.is_active == True, User.id != employee.id).all():
                    background_tasks.add_task(
                        send_hr_leave_notification_email,
                        hr.email, hr.full_name, employee.full_name,
                        leave.leave_type.value, leave.start_date, leave.end_date,
                        leave.total_days, "rejected", data.comment or "", leave.reason
                    )
        leave.main_manager_id = current_user.id
        leave.main_manager_comment = data.comment
        leave.main_manager_action = data.action
        leave.main_manager_action_at = datetime.utcnow()
    else:
        raise HTTPException(403, "Not authorized to action leave")

    db.commit()
    db.refresh(leave)
    return leave


@router.delete("/{leave_id}")
def cancel_leave(leave_id: int, db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_user)):
    leave = db.query(LeaveRequest).filter(LeaveRequest.id == leave_id).first()
    if not leave:
        raise HTTPException(404, "Leave not found")
    if leave.user_id != current_user.id:
        raise HTTPException(403, "Not authorized")
    if leave.status != LeaveStatus.PENDING:
        raise HTTPException(400, "Only pending leave requests can be withdrawn")
    # Pending leaves were never approved so no balance was deducted — just delete
    db.delete(leave)
    db.commit()
    return {"message": "Leave request withdrawn"}
