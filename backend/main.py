import os
import uuid
import queue
import threading
import asyncio
import sqlite3
import json
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse, FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from datetime import datetime

from service_wrapper import get_enabled_methods, run_method
import shutil
import pandas as pd
from accuracy.evaluator import get_all_fields_recursive

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Path to logs folder
LOGS_DIR = "/data/ducbm3/Service/llm-demo-service/logs"
os.makedirs(LOGS_DIR, exist_ok=True)

@app.get("/logs/{path:path}")
async def serve_logs(path: str):
    file_path = os.path.join(LOGS_DIR, path)
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="File not found")
    
    # Return FileResponse with explicit CORS headers as a fallback
    return FileResponse(
        file_path,
        headers={
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, OPTIONS",
            "Access-Control-Allow-Headers": "*"
        }
    )

# Temp directory for uploads
TEMP_DIR = "/data/ducbm3/DebugTools/backend/temp_uploads"
os.makedirs(TEMP_DIR, exist_ok=True)

# In-memory dictionary to store event queues for each request
job_queues = {}
# Dictionary to store stop events for active jobs
active_stop_events = {}

# DB Setup
DB_PATH = "/data/ducbm3/DebugTools/backend/debugger.db"

def init_db():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS datasets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT UNIQUE,
            name TEXT,
            method TEXT,
            file_path TEXT,
            config_path TEXT,
            label_path TEXT,
            status TEXT,
            init_info_json TEXT,
            steps_map_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS run_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT,
            event_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS step_marks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sub_request_id TEXT,
            step_name TEXT,
            is_failed INTEGER DEFAULT 0,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(sub_request_id, step_name)
        )
    ''')
    
    # Ensure columns exist in datasets
    cursor.execute("PRAGMA table_info(datasets)")
    cols = [c[1] for c in cursor.fetchall()]
    if 'init_info_json' not in cols:
        cursor.execute("ALTER TABLE datasets ADD COLUMN init_info_json TEXT")
    if 'steps_map_json' not in cols:
        cursor.execute("ALTER TABLE datasets ADD COLUMN steps_map_json TEXT")
    if 'accuracy_stats_json' not in cols:
        cursor.execute("ALTER TABLE datasets ADD COLUMN accuracy_stats_json TEXT")
    if 'is_sub_run' not in cols:
        cursor.execute("ALTER TABLE datasets ADD COLUMN is_sub_run INTEGER DEFAULT 0")
    if 'parent_request_id' not in cols:
        cursor.execute("ALTER TABLE datasets ADD COLUMN parent_request_id TEXT")
    if 'doc_type_group' not in cols:
        cursor.execute("ALTER TABLE datasets ADD COLUMN doc_type_group TEXT")
        
    conn.commit()
    conn.close()

init_db()

@app.get("/datasets")
async def get_datasets():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    
    # Fetch datasets
    cursor.execute('SELECT * FROM datasets ORDER BY created_at DESC')
    dataset_rows = cursor.fetchall()
    
    # Fetch all marks
    cursor.execute('SELECT sub_request_id, step_name, is_failed FROM step_marks WHERE is_failed = 1')
    marks_rows = cursor.fetchall()
    marks_map = {}
    for mr in marks_rows:
        key = f"{mr['sub_request_id']}_{mr['step_name']}"
        marks_map[key] = True

    datasets = []
    for row in dataset_rows:
        init_info = json.loads(row["init_info_json"]) if row["init_info_json"] else {}
        steps_map = json.loads(row["steps_map_json"]) if row["steps_map_json"] else {}
        
        # Merge marks into steps_map
        for key, val in steps_map.items():
            # key is like "[sub_req_id] step_name"
            if key.startswith("[") and "]" in key:
                sub_id = key[1:key.find("]")]
                s_name = key[key.find("]") + 2:]
                mark_key = f"{sub_id}_{s_name}"
                if mark_key in marks_map:
                    val["isMarkedFailed"] = True

        # Flatten batches for frontend
        batches = init_info.get("batches", [])
        expected_files = []
        for batch in batches:
            sub_id = batch.get('sub_request_id')
            b_name = batch.get('batch_name')
            for f in batch.get("files", []):
                expected_files.append({
                    "id": f"{sub_id}_{f.get('index')}",
                    "batch_name": b_name,
                    "sub_request_id": sub_id,
                    "name": f.get("name"),
                    "index": f.get("index"),
                    "totalPages": f.get("total_pages", 1)
                })

        datasets.append({
            "id": row["request_id"],
            "name": row["name"],
            "status": row["status"],
            "createdAt": row["created_at"],
            "expectedFiles": expected_files,
            "expectedSteps": init_info.get("steps", []),
            "stepsMap": steps_map,
            "accuracyStats": json.loads(row["accuracy_stats_json"]) if row["accuracy_stats_json"] else {},
            "config": {
                "method": row["method"],
                "file_path": row["file_path"],
                "config_path": row["config_path"],
                "label_path": row["label_path"]
            },
            "isSubRun": bool(row["is_sub_run"]) if row["is_sub_run"] else False,
            "parentRequestId": row["parent_request_id"] if row["parent_request_id"] else None,
            "docTypeGroup": row["doc_type_group"] if row["doc_type_group"] else None
        })
    conn.close()
    return {"datasets": datasets}

@app.delete("/datasets/{request_id}")
async def delete_dataset(request_id: str):
    if request_id in active_stop_events:
        active_stop_events[request_id].set()
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('DELETE FROM datasets WHERE request_id = ?', (request_id,))
    cursor.execute('DELETE FROM run_events WHERE request_id = ?', (request_id,))
    conn.commit()
    conn.close()
    return {"status": "deleted"}

class MarkStepPayload(BaseModel):
    sub_request_id: str
    step_name: str
    is_failed: bool

@app.post("/mark_step")
async def mark_step(payload: MarkStepPayload):
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('''
        INSERT INTO step_marks (sub_request_id, step_name, is_failed)
        VALUES (?, ?, ?)
        ON CONFLICT(sub_request_id, step_name) DO UPDATE SET is_failed = excluded.is_failed, updated_at = CURRENT_TIMESTAMP
    ''', (payload.sub_request_id, payload.step_name, 1 if payload.is_failed else 0))
    conn.commit()
    conn.close()
    return {"status": "success"}

def get_initial_accuracy_stats(label_path):
    if not label_path or not os.path.exists(label_path):
        return {}
    try:
        with open(label_path, 'r') as f:
            data = json.load(f)
            if not data: return {}
            # Get fields from first entry
            label_doc = data[0].get('data', [{}])[0]
            fields = get_all_fields_recursive(label_doc)
            stats = {}
            for f in sorted(fields):
                stats[f] = {"total": 0, "success": 0}
            return stats
    except:
        return {}

def update_accuracy_stats_in_db(request_id, accuracy_result):
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('SELECT accuracy_stats_json, label_path FROM datasets WHERE request_id = ?', (request_id,))
    row = cursor.fetchone()
    if not row: return
    
    current_stats = json.loads(row[0]) if row[0] else {}
    label_path = row[1]

    # Initialize if empty
    if not current_stats and label_path:
        current_stats = get_initial_accuracy_stats(label_path)

    # Update stats
    details = accuracy_result.get("details", [])
    for item in details:
        field = item.get("field")
        score = item.get("score", 0)
        if field in current_stats:
            current_stats[field]["total"] += 1
            current_stats[field]["success"] += score
        else:
            # New field found in this label
            current_stats[field] = {"total": 1, "success": score}

    cursor.execute('UPDATE datasets SET accuracy_stats_json = ? WHERE request_id = ?', (json.dumps(current_stats), request_id))
    conn.commit()
    conn.close()
    return current_stats

@app.get("/methods")
async def get_methods():
    methods = get_enabled_methods()
    return {"methods": methods}

class RunPayload(BaseModel):
    name: str = "New Dataset"
    method: str
    file_path: str
    config_path: str = ""
    label_path: str = ""

@app.post("/run")
async def run_pipeline(payload: RunPayload):
    request_id = str(uuid.uuid4())
    event_queue = queue.Queue()
    job_queues[request_id] = event_queue
    
    stop_event = threading.Event()
    active_stop_events[request_id] = stop_event
    
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('''
        INSERT INTO datasets (request_id, name, method, file_path, config_path, label_path, status, init_info_json, steps_map_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (request_id, payload.name, payload.method, payload.file_path, payload.config_path, payload.label_path, 'processing', None, '{}'))
    conn.commit()
    conn.close()

    thread = threading.Thread(
        target=run_method, 
        args=(request_id, payload.method, payload.file_path, payload.config_path, event_queue, payload.label_path, stop_event)
    )
    thread.daemon = True
    thread.start()
    
    return {"request_id": request_id}

class RerunPayload(BaseModel):
    request_id: str
    file_path: str = ""  # Optional override for single-file rerun

@app.post("/rerun")
async def rerun_pipeline(payload: RerunPayload):
    request_id = payload.request_id
    
    # 1. Stop any existing job for this request
    if request_id in active_stop_events:
        active_stop_events[request_id].set()
    if request_id in job_queues:
        del job_queues[request_id]
    
    # 2. Fetch original config from DB
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    cursor.execute('SELECT method, file_path, config_path, label_path FROM datasets WHERE request_id = ?', (request_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Dataset not found")
    
    method = row["method"]
    file_path = payload.file_path if payload.file_path else row["file_path"]
    config_path = row["config_path"] or ""
    label_path = row["label_path"] or ""
    
    # 3. Clear old events and reset state
    cursor.execute('DELETE FROM run_events WHERE request_id = ?', (request_id,))
    cursor.execute('''
        UPDATE datasets SET status = ?, init_info_json = NULL, steps_map_json = ?, accuracy_stats_json = NULL, file_path = ?
        WHERE request_id = ?
    ''', ('processing', '{}', file_path, request_id))
    
    # 4. Delete child sub-run datasets tied to this parent
    cursor.execute('SELECT request_id FROM datasets WHERE parent_request_id = ?', (request_id,))
    child_rows = cursor.fetchall()
    for child in child_rows:
        child_id = child['request_id']
        cursor.execute('DELETE FROM run_events WHERE request_id = ?', (child_id,))
        cursor.execute('DELETE FROM step_marks WHERE sub_request_id LIKE ?', (f'{child_id}%',))
        cursor.execute('DELETE FROM datasets WHERE request_id = ?', (child_id,))
        # Stop any running child jobs
        if child_id in active_stop_events:
            active_stop_events[child_id].set()
            active_stop_events.pop(child_id, None)
        job_queues.pop(child_id, None)
    
    conn.commit()
    conn.close()
    
    # 5. Start fresh run with same request_id
    event_queue = queue.Queue()
    job_queues[request_id] = event_queue
    
    stop_event = threading.Event()
    active_stop_events[request_id] = stop_event
    
    thread = threading.Thread(
        target=run_method,
        args=(request_id, method, file_path, config_path, event_queue, label_path, stop_event)
    )
    thread.daemon = True
    thread.start()
    
    return {"request_id": request_id, "status": "rerunning"}

class RunPagesPayload(BaseModel):
    name: str = "Page Run"
    method: str
    sub_request_id: str
    page_indices: list
    source_step: str = "KPRotatePage"
    config_path: str = "/data/ducbm3/Service/llm-demo-service/configs/temp_config.sh"
    parent_request_id: str = ""
    doc_type_group: str = ""

@app.post("/run_pages")
async def run_pages(payload: RunPagesPayload):
    request_id = str(uuid.uuid4())
    
    # Create temp directory with copies of selected page images
    temp_dir = os.path.join(TEMP_DIR, f"pages_{request_id}")
    os.makedirs(temp_dir, exist_ok=True)
    
    source_dir = os.path.join(LOGS_DIR, payload.sub_request_id, payload.source_step, "output")
    
    copied = 0
    for idx in payload.page_indices:
        src = os.path.join(source_dir, f"page_{idx}.jpg")
        if os.path.exists(src):
            dest = os.path.join(temp_dir, f"page_{idx}.jpg")
            shutil.copy2(src, dest)
            copied += 1
    
    if copied == 0:
        raise HTTPException(status_code=400, detail="No page images found to process")
    
    event_queue = queue.Queue()
    job_queues[request_id] = event_queue
    
    stop_event = threading.Event()
    active_stop_events[request_id] = stop_event
    
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('''
        INSERT INTO datasets (request_id, name, method, file_path, config_path, label_path, status, init_info_json, steps_map_json, is_sub_run, parent_request_id, doc_type_group)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (request_id, payload.name, payload.method, temp_dir, payload.config_path, '', 'processing', None, '{}', 1, payload.parent_request_id, payload.doc_type_group))
    conn.commit()
    conn.close()
    
    thread = threading.Thread(
        target=run_method,
        args=(request_id, payload.method, temp_dir, payload.config_path, event_queue, '', stop_event, True)
    )
    thread.daemon = True
    thread.start()
    
    return {"request_id": request_id}

async def event_generator(request_id: str):
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    
    # Fetch history
    cursor.execute('SELECT event_json FROM run_events WHERE request_id = ? ORDER BY id ASC', (request_id,))
    history_rows = cursor.fetchall()
    
    # Fetch marks specifically for this run if we want to replay them? 
    # Actually App.jsx gets them from /datasets rest call which is better for initialization.
    # Replay stream just replays raw events.
    conn.close()
    
    for row in history_rows:
        yield f"data: {row[0]}\n\n"

    if request_id not in job_queues:
        return
        
    q = job_queues[request_id]
    
    while True:
        try:
            if not q.empty():
                event = q.get_nowait()
                event_str = json.dumps(event)
                
                conn = sqlite3.connect(DB_PATH)
                cursor = conn.cursor()
                cursor.execute('INSERT INTO run_events (request_id, event_json) VALUES (?, ?)', (request_id, event_str))
                
                if event.get("type") == "init_info":
                    cursor.execute('UPDATE datasets SET init_info_json = ? WHERE request_id = ?', (event_str, request_id))
                elif event.get("type") == "step_done":
                    cursor.execute('SELECT steps_map_json FROM datasets WHERE request_id = ?', (request_id,))
                    res = cursor.fetchone()
                    steps_map = json.loads(res[0]) if res and res[0] else {}
                    
                    subReqId = event.get("request_id", request_id)
                    key = f"[{subReqId}] {event.get('original_module_name') or event.get('module_name')}"
                    steps_map[key] = {
                        "originalModuleName": event.get("original_module_name") or event.get("module_name"),
                        "status": "finished" if event.get("error_code") == 0 else "error",
                        "requestId": subReqId,
                        "fileName": event.get("file_name", "Document"),
                        "duration": event.get("duration")
                    }
                    cursor.execute('UPDATE datasets SET steps_map_json = ? WHERE request_id = ?', (json.dumps(steps_map), request_id))
                    
                    # NEW: Update aggregate accuracy if this is the Accuracy step
                    if event.get("original_module_name") == "Accuracy":
                        accuracy_result = event.get("result")
                        if accuracy_result:
                            new_stats = update_accuracy_stats_in_db(request_id, accuracy_result)
                            # Broadcast the update
                            broadcast_event = {
                                "type": "acc_update",
                                "request_id": request_id,
                                "stats": new_stats
                            }
                            yield f"data: {json.dumps(broadcast_event)}\n\n"

                elif event.get("type") == "error" or event.get("type") == "finished":
                    status = 'complete' if event.get("type") == "finished" else 'error'
                    cursor.execute('UPDATE datasets SET status = ? WHERE request_id = ?', (status, request_id))
                    active_stop_events.pop(request_id, None)
                    
                conn.commit()
                conn.close()
                yield f"data: {event_str}\n\n"
                if event.get("type") == "error" or event.get("type") == "finished":
                    break
            else:
                await asyncio.sleep(0.1)
        except queue.Empty:
            await asyncio.sleep(0.1)
        except Exception:
            break

@app.get("/stream/{request_id}")
async def stream_progress(request_id: str):
    return StreamingResponse(event_generator(request_id), media_type="text/event-stream")

@app.get("/datasets/{request_id}/accuracy")
async def get_accuracy_stats(request_id: str):
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('SELECT accuracy_stats_json, label_path FROM datasets WHERE request_id = ?', (request_id,))
    row = cursor.fetchone()
    conn.close()
    
    if not row:
        raise HTTPException(status_code=404, detail="Dataset not found")
    
    stats = json.loads(row[0]) if row[0] else {}
    if not stats and row[1]:
        # Try to init if empty
        stats = get_initial_accuracy_stats(row[1])
    
    return {"stats": stats}

@app.post("/export/accuracy")
async def export_accuracy(payload: dict):
    request_id = payload.get("request_id")
    save_path = payload.get("save_path")
    file_type = payload.get("file_type", "csv") # csv or excel
    
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute('SELECT accuracy_stats_json, name FROM datasets WHERE request_id = ?', (request_id,))
    row = cursor.fetchone()
    conn.close()
    
    if not row or not row[0]:
        raise HTTPException(status_code=404, detail="Accuracy data not found")
    
    stats = json.loads(row[0])
    data = []
    for field, vals in stats.items():
        total = vals.get("total", 0)
        success = vals.get("success", 0)
        acc = (success / total * 100) if total > 0 else 0
        data.append({
            "Field": field,
            "Total Samples": total,
            "Successful Samples": round(success, 2),
            "Accuracy %": round(acc, 2)
        })
    
    df = pd.DataFrame(data)
    os.makedirs(os.path.dirname(save_path), exist_ok=True)
    
    if file_type == "excel" or save_path.endswith(".xlsx"):
        df.to_excel(save_path, index=False)
    else:
        df.to_csv(save_path, index=False)
        
    return {"status": "success", "path": save_path}

@app.post("/export/step-inputs")
async def export_step_inputs(payload: dict):
    request_id = payload.get("request_id")
    step_name = payload.get("step_name")
    save_path = payload.get("save_path")
    
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    # Get all failed markers for this run's sub_request_ids
    # We need to map sub_request_ids to files in this request
    cursor.execute('SELECT init_info_json, name FROM datasets WHERE request_id = ?', (request_id,))
    ds_row = cursor.fetchone()
    if not ds_row:
        conn.close()
        raise HTTPException(status_code=404, detail="Dataset not found")
        
    init_info = json.loads(ds_row[0]) if ds_row[0] else {}
    ds_name = ds_row[1]
    
    # Get failed sub_request_ids for this step
    cursor.execute('SELECT sub_request_id FROM step_marks WHERE step_name = ? AND is_failed = 1', (step_name,))
    failed_rows = cursor.fetchall()
    failed_sub_ids = [r[0] for r in failed_rows]
    
    # Filter only sub_ids that belong to this dataset batches
    dataset_sub_ids = []
    for batch in init_info.get("batches", []):
        dataset_sub_ids.append(batch.get("sub_request_id"))
    
    targets = [sid for sid in failed_sub_ids if sid in dataset_sub_ids]
    conn.close()
    
    if not targets:
        return {"status": "warning", "message": "No failed files found for this step in this dataset."}
        
    os.makedirs(save_path, exist_ok=True)
    
    copied_count = 0
    for sub_id in targets:
        # Source directory in logs: logs/[DatasetName]/[SubID]/[StepName]/input OR previous step output
        # Based on service_wrapper and log structure check
        # Usually step input is what was fed into the module
        # A safe way is to copy the whole folder for that step for that file
        src_dir = os.path.join(LOGS_DIR, ds_name, sub_id, step_name)
        if os.path.exists(src_dir):
            dest_dir = os.path.join(save_path, sub_id)
            if os.path.exists(dest_dir): shutil.rmtree(dest_dir)
            shutil.copytree(src_dir, dest_dir)
            copied_count += 1
            
    return {"status": "success", "count": copied_count, "path": save_path}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
