"""Optional Python service starter for future server-side integrations.
Run: pip install -r requirements.txt && uvicorn main:app --reload --port 8000
The core static/Supabase portal does not depend on this service.
"""
from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(title="CODE-X Optional Python API")

@app.get("/health")
def health():
    return {"status": "ok", "service": "CODE-X Python API"}

class EvaluationNote(BaseModel):
    submission_id: str
    reviewer_note: str

@app.post("/review-note")
def review_note(payload: EvaluationNote):
    # Starter endpoint only. Add authenticated Supabase JWT verification
    # before connecting this to student submission records.
    return {"received": True, "submission_id": payload.submission_id,
            "reviewer_note": payload.reviewer_note}
