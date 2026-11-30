from __future__ import annotations

from datetime import datetime
from typing import Any
from pydantic import BaseModel, Field, ValidationError

REFERENCE_UNITS: dict[str, dict[str, Any]] = {
    "CBC": {"unit": "g/dL", "min": 12.0, "max": 17.5},
    "GLU": {"unit": "mg/dL", "min": 70.0, "max": 99.0},
    "A1C": {"unit": "%", "min": 4.0, "max": 5.6},
    "CHOL": {"unit": "mg/dL", "min": 125.0, "max": 200.0},
    "NA": {"unit": "mmol/L", "min": 135.0, "max": 145.0},
}


class LabRecordInput(BaseModel):
    order_id: str = Field(min_length=1)
    patient_id: str = Field(min_length=1)
    test_code: str = Field(min_length=1)
    value: float
    unit: str = Field(min_length=1)
    ordered_at: datetime
    completed_at: datetime


class AppointmentRecordInput(BaseModel):
    appointment_id: str = Field(min_length=1)
    provider_id: str = Field(min_length=1)
    department: str = Field(min_length=1)
    status: str = Field(min_length=1)
    scheduled_start: datetime
    checked_in_at: datetime | None = None
    started_at: datetime | None = None
    duration_minutes: int = Field(gt=0, le=480)


def process_lab_dataset(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Validate synthetic lab records against unit/reference metadata and compute operational turnaround metrics."""
    valid_records: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    turnaround_minutes: list[float] = []
    abnormal_count = 0

    for idx, raw in enumerate(rows):
        try:
            rec = LabRecordInput.model_validate(raw)
        except ValidationError as exc:
            rejected.append({"row": idx, "reason": "schema_validation_failed", "details": exc.errors()[0]["msg"]})
            continue

        ref = REFERENCE_UNITS.get(rec.test_code.upper())
        if not ref:
            rejected.append({"row": idx, "order_id": rec.order_id, "reason": f"unknown_test_code:{rec.test_code}"})
            continue

        if rec.unit != ref["unit"]:
            rejected.append({
                "row": idx,
                "order_id": rec.order_id,
                "reason": f"invalid_unit:expected_{ref['unit']}_got_{rec.unit}",
            })
            continue

        if rec.completed_at < rec.ordered_at:
            rejected.append({"row": idx, "order_id": rec.order_id, "reason": "completed_before_ordered"})
            continue

        tat = (rec.completed_at - rec.ordered_at).total_seconds() / 60.0
        turnaround_minutes.append(tat)
        is_abnormal = rec.value < ref["min"] or rec.value > ref["max"]
        if is_abnormal:
            abnormal_count += 1

        valid_records.append({
            "order_id": rec.order_id,
            "patient_id": rec.patient_id,
            "test_code": rec.test_code.upper(),
            "value": rec.value,
            "unit": rec.unit,
            "in_reference_range": not is_abnormal,
            "turnaround_minutes": round(tat, 2),
        })

    avg_tat = round(sum(turnaround_minutes) / len(turnaround_minutes), 2) if turnaround_minutes else 0.0
    return {
        "total_rows": len(rows),
        "valid_count": len(valid_records),
        "rejected_count": len(rejected),
        "abnormal_count": abnormal_count,
        "average_turnaround_minutes": avg_tat,
        "valid_records": valid_records,
        "rejected_rows": rejected,
    }


def compute_appointment_analytics(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute appointment utilization, wait-time, and department breakdown without clinical recommendations."""
    valid = 0
    rejected = 0
    wait_times: list[float] = []
    by_status: dict[str, int] = {}
    by_department: dict[str, int] = {}
    booked_minutes = 0

    for raw in rows:
        try:
            rec = AppointmentRecordInput.model_validate(raw)
        except ValidationError:
            rejected += 1
            continue

        valid += 1
        by_status[rec.status] = by_status.get(rec.status, 0) + 1
        by_department[rec.department] = by_department.get(rec.department, 0) + 1
        if rec.status != "cancelled":
            booked_minutes += rec.duration_minutes
        if rec.checked_in_at and rec.started_at and rec.started_at >= rec.checked_in_at:
            wait_times.append((rec.started_at - rec.checked_in_at).total_seconds() / 60.0)

    avg_wait = round(sum(wait_times) / len(wait_times), 2) if wait_times else 0.0
    # Utilization against standard 8-hour (480 min) synthetic clinic day per active provider
    providers = {r.get("provider_id") for r in rows if isinstance(r, dict) and r.get("provider_id")}
    capacity_minutes = max(1, len(providers)) * 480
    utilization_pct = round(min(100.0, (booked_minutes / capacity_minutes) * 100.0), 2)

    return {
        "total_rows": len(rows),
        "valid_count": valid,
        "rejected_count": rejected,
        "utilization_percent": utilization_pct,
        "average_wait_minutes": avg_wait,
        "by_status": by_status,
        "by_department": by_department,
        "advisory_notice": "Operational metrics only; no medical diagnoses or treatment recommendations generated.",
    }
