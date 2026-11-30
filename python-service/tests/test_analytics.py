from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_and_ready():
    assert client.get("/health").json()["status"] == "ok"
    assert client.get("/ready").json()["status"] == "ready"


def test_process_labs_validates_units_and_rejects_malformed():
    payload = {
        "records": [
            {
                "order_id": "L1",
                "patient_id": "P1",
                "test_code": "CBC",
                "value": 14.2,
                "unit": "g/dL",
                "ordered_at": "2026-12-01T08:00:00Z",
                "completed_at": "2026-12-01T08:40:00Z",
            },
            {
                "order_id": "L2",
                "patient_id": "P2",
                "test_code": "GLU",
                "value": 6.1,
                "unit": "mmol/L",  # wrong unit for GLU (expects mg/dL)
                "ordered_at": "2026-12-01T08:00:00Z",
                "completed_at": "2026-12-01T08:30:00Z",
            },
            {"order_id": "L3"},  # missing fields
        ]
    }
    res = client.post("/api/v1/process/labs", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["valid_count"] == 1
    assert body["rejected_count"] == 2
    assert body["average_turnaround_minutes"] == 40.0


def test_appointment_analytics_and_no_clinical_advice():
    payload = {
        "records": [
            {
                "appointment_id": "A1",
                "provider_id": "D1",
                "department": "Cardiology",
                "status": "completed",
                "scheduled_start": "2026-12-01T09:00:00Z",
                "checked_in_at": "2026-12-01T09:00:00Z",
                "started_at": "2026-12-01T09:10:00Z",
                "duration_minutes": 30,
            },
            {"appointment_id": "BAD"},
        ]
    }
    res = client.post("/api/v1/analytics/appointments", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["valid_count"] == 1
    assert body["rejected_count"] == 1
    assert body["average_wait_minutes"] == 10.0
    assert "no medical diagnoses" in body["advisory_notice"].lower()


def test_population_report():
    res = client.post(
        "/api/v1/analytics/population",
        json={"patients": [{"sex": "F", "age": 32}, {"sex": "M", "age": 67}, {"sex": "O", "age": None}]},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["total_patients"] == 3
    assert body["age_brackets"]["18-39"] == 1
    assert body["age_brackets"]["65+"] == 1
    assert body["age_brackets"]["unknown"] == 1
