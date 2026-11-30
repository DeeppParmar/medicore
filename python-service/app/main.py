from __future__ import annotations

from typing import Any
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.processor import compute_appointment_analytics, process_lab_dataset

app = FastAPI(
    title="MediCore Clinical Analytics & Processing Service",
    version="1.0.0",
    description="Operational analytics and synthetic dataset validation. Does not generate medical diagnoses or treatment recommendations.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

METRICS = {"requests_total": 0}


class DatasetPayload(BaseModel):
    records: list[dict[str, Any]]


class PopulationPayload(BaseModel):
    patients: list[dict[str, Any]]


@app.middleware("http")
async def count_requests(request, call_next):
    METRICS["requests_total"] += 1
    return await call_next(request)


@app.get("/health")
def health():
    return {"status": "ok", "service": "medicore-python-analytics"}


@app.get("/ready")
def ready():
    return {"status": "ready"}


@app.get("/metrics")
def metrics():
    return METRICS


@app.post("/api/v1/process/labs")
def process_labs(payload: DatasetPayload):
    return process_lab_dataset(payload.records)


@app.post("/api/v1/analytics/appointments")
def appointment_analytics(payload: DatasetPayload):
    return compute_appointment_analytics(payload.records)


@app.post("/api/v1/analytics/lab-turnaround")
def lab_turnaround(payload: DatasetPayload):
    summary = process_lab_dataset(payload.records)
    return {
        "valid_count": summary["valid_count"],
        "rejected_count": summary["rejected_count"],
        "average_turnaround_minutes": summary["average_turnaround_minutes"],
        "abnormal_count": summary["abnormal_count"],
        "advisory_notice": "Operational metrics only; no medical diagnoses or treatment recommendations generated.",
    }


@app.post("/api/v1/analytics/population")
def population_report(payload: PopulationPayload):
    by_sex: dict[str, int] = {}
    age_brackets = {"0-17": 0, "18-39": 0, "40-64": 0, "65+": 0, "unknown": 0}
    for p in payload.patients:
        sex = str(p.get("sex", "U")).upper()
        by_sex[sex] = by_sex.get(sex, 0) + 1
        age = p.get("age")
        if not isinstance(age, (int, float)) or age < 0:
            age_brackets["unknown"] += 1
        elif age < 18:
            age_brackets["0-17"] += 1
        elif age < 40:
            age_brackets["18-39"] += 1
        elif age < 65:
            age_brackets["40-64"] += 1
        else:
            age_brackets["65+"] += 1

    return {
        "total_patients": len(payload.patients),
        "by_sex": by_sex,
        "age_brackets": age_brackets,
        "advisory_notice": "Synthetic population demographics only; no clinical diagnoses or treatment recommendations.",
    }
