"""Small correctness and performance benchmark for synthetic lab dataset processing."""
import time
from app.processor import process_lab_dataset

def run_benchmark(n: int = 2000) -> None:
    rows = [
        {
            "order_id": f"LAB-{i}",
            "patient_id": f"PAT-{i % 100}",
            "test_code": "CBC",
            "value": 14.0,
            "unit": "g/dL",
            "ordered_at": "2026-12-01T08:00:00Z",
            "completed_at": "2026-12-01T08:30:00Z",
        }
        for i in range(n)
    ]
    start = time.perf_counter()
    res = process_lab_dataset(rows)
    elapsed_ms = (time.perf_counter() - start) * 1000
    assert res["valid_count"] == n
    assert res["rejected_count"] == 0
    assert res["average_turnaround_minutes"] == 30.0
    print(f"Processed {n} lab records in {elapsed_ms:.2f} ms (valid={res['valid_count']})")

if __name__ == "__main__":
    run_benchmark()
