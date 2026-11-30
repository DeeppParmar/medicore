## Clinical & Security Change Review Checklist

- [ ] Synthetic data only (no real patient, clinical, or financial records)
- [ ] Access control / RBAC / IDOR / consent checks reviewed if touching patient or clinical endpoints
- [ ] Database migrations are backward-safe and tested
- [ ] Automated tests added/updated for success, invalid input, auth/boundary, and failure paths
- [ ] No secrets or `.env` files committed
