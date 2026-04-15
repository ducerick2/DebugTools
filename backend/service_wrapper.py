import os
import sys
import queue
import logging
import base64
import time
import threading
from pathlib import Path

# Change directory to the service so relative paths work
SERVICE_DIR = "/data/ducbm3/Service/llm-demo-service"
if os.getcwd() != SERVICE_DIR:
    os.chdir(SERVICE_DIR)

sys.path.insert(0, SERVICE_DIR)

import utils
from debugger import Debugger
from reader import Reader
from core.context import get_context, initialize_context
from core.structures import Input
from tests.utils import filepath_to_images, is_image

class WebDebugger(Debugger):
    def __init__(self, request_id, file_name, event_queue, log_path='logs', clean_log_path=False, stop_event=None, total_pages=1):
        super().__init__(log_path, clean_log_path)
        self.request_id = request_id
        self.file_name = file_name
        self.event_queue = event_queue
        self.stop_event = stop_event
        self.total_pages = total_pages
        self.last_module_time = time.perf_counter()
        
        # Notify queue that processing started
        self.event_queue.put({
            "type": "process_start",
            "request_id": self.request_id,
            "source_file": self.file_name,
            "sub_request_id": self.request_id,
            "total_pages": self.total_pages,
            "timestamp": time.time()
        })

    def log_module(self, request_id, inp, out, module_name):
        # Check for cancellation
        if self.stop_event and self.stop_event.is_set():
            raise InterruptedError("Job cancelled by user")

        duration = time.perf_counter() - self.last_module_time
        self.last_module_time = time.perf_counter()
        
        super().log_module(request_id, inp, out, module_name)
        
        # Write time.log to output folder
        try:
            log_module_path_output = os.path.join(self.log_path, request_id, module_name, 'output')
            with open(os.path.join(log_module_path_output, 'time.log'), 'w') as f:
                f.write(f"{duration:.4f}")
        except Exception:
            pass

        # Notify queue with duration
        self.event_queue.put({
            "type": "step_done",
            "request_id": self.request_id,
            "module_name": f"[{self.file_name}] {module_name}",
            "original_module_name": module_name,
            "file_name": self.file_name,
            "error_code": out.error_code,
            "error_message": out.error_message,
            "duration": duration
        })

def load_env_from_bash(sh_path):
    if not os.path.exists(sh_path):
        return
    import subprocess
    command = f"source {sh_path} && env"
    proc = subprocess.Popen(command, stdout=subprocess.PIPE, shell=True, executable="/bin/bash")
    for line in proc.stdout:
        line_str = line.decode('utf-8').strip()
        if "=" in line_str:
            key, value = line_str.split("=", 1)
            os.environ[key] = value
            
def init_service_context(config_path=""):
    if config_path:
        load_env_from_bash(config_path)

    import core.context
    core.context._context = None # force re-init
    
    root_logger = logging.getLogger('root')
    time_logger = logging.getLogger('time')
    config_env = utils.load_yaml('configs/config_env.yaml')
    config_methods = utils.load_yaml('configs/config_methods.yaml')
    config_models = utils.load_yaml('configs/config_models.yaml')

    initialize_context(
        root_logger=root_logger,
        time_logger=time_logger,
        config_env=config_env,
        config_methods=config_methods,
        config_models=config_models,
        redis_db=None,
        debugger=None # We will inject WebDebugger on run
    )

def get_enabled_methods():
    config_methods = utils.load_yaml('configs/config_methods.yaml')
    return [k for k, v in config_methods.get('enable_methods', {}).items() if v]

def run_method(request_id: str, method: str, fp_path: str, config_path: str, event_queue: queue.Queue, label_path: str = "", stop_event: threading.Event = None, is_sub_run: bool = False):
    init_service_context(config_path)
    context = get_context()
    
    # Create web debugger for init status
    log_dir = "logs"
    debugger_obj = WebDebugger(request_id, "sys_init", event_queue, log_path=log_dir, clean_log_path=False, stop_event=stop_event)
    
    context._debugger = debugger_obj
    
    event_queue.put({"type": "status", "status": f"Loading reader for {method}..."})
    
    old_enable = dict(context.config_methods['enable_methods'])
    for m in old_enable.keys():
        context.config_methods['enable_methods'][m] = False
    context.config_methods['enable_methods'][method] = True
    
    try:
        reader = Reader()
        if method not in reader.methods:
            event_queue.put({"type": "error", "error": f"Method {method} could not be loaded."})
            return
            
        inp_path_obj = Path(fp_path)
        if inp_path_obj.is_dir():
            fpaths = [p for p in inp_path_obj.glob('*') if not p.name.startswith('.')]
            fpaths.sort()
        else:
            fpaths = [inp_path_obj]
            
        if len(fpaths) == 0:
            event_queue.put({"type": "error", "error": "No files found to process."})
            return

        method_instance = reader.methods[method]
        steps_info = []
        seen_steps = set()
        
        # Collect steps from all step-list attributes (steps, pre_steps, print_steps, hw_steps, etc.)
        step_lists = []
        if hasattr(method_instance, 'steps') and method_instance.steps:
            step_lists.append(method_instance.steps)
        for attr_name in ['pre_steps', 'print_steps', 'hw_steps', 'post_steps']:
            attr = getattr(method_instance, attr_name, None)
            if attr:
                step_lists.append(attr)
        
        for step_list in step_lists:
            for step_group in step_list:
                for substep in step_group:
                    step_name = substep[0].__class__.__name__
                    if step_name not in seen_steps:
                        seen_steps.add(step_name)
                        steps_info.append(step_name)
        
        if label_path:
            steps_info.append("Accuracy")
                    
        batches_info = []
        for fp in fpaths:
            if 'ipynb' in str(fp): continue
            if inp_path_obj.is_dir():
                sub_request_id = os.path.join(inp_path_obj.name, fp.stem)
            else:
                sub_request_id = fp.stem
            
            files_in_batch = []
            try:
                images = filepath_to_images(fp)
                # Just one entry per file, track total_pages
                files_in_batch.append({"name": fp.name, "index": 0, "total_pages": len(images)})
            except:
                files_in_batch.append({"name": fp.name, "index": 0, "total_pages": 1})
            
            batches_info.append({
                "batch_name": fp.name,
                "sub_request_id": sub_request_id,
                "files": files_in_batch
            })

        event_queue.put({
            "type": "init_info",
            "batches": batches_info,
            "steps": steps_info,
            "request_id": request_id
        })

        total_time = 0
        for fp in fpaths:
            if 'ipynb' in str(fp):
                continue
            
            # CHECK FOR CANCELLATION
            if stop_event and stop_event.is_set():
                break
                
            event_queue.put({"type": "status", "status": f"Processing {fp.name}..."})
            
            if inp_path_obj.is_dir():
                sub_request_id = os.path.join(inp_path_obj.name, fp.stem)
            else:
                sub_request_id = fp.stem

            pdf_content = None
            if fp.suffix.lower() == '.pdf':
                with open(fp, 'rb') as f:
                    pdf_content = f.read()

            images = filepath_to_images(fp)
            max_pages = 100
            images = images[:max_pages]

            if len(images) == 0:
                continue

            debugger_obj = WebDebugger(sub_request_id, fp.name, event_queue, log_path=log_dir, clean_log_path=False, stop_event=stop_event, total_pages=len(images))
            context._debugger = debugger_obj
            reader.methods[method].debugger = debugger_obj

            inp_data = {
                'images': images,
                'has_split': is_sub_run,
                'pdf_content': pdf_content,
                'file_name': fp.name,
                'label_path': label_path
            }
        
            # Add method specific data as before
            if method == 'SplitICD':
                inp_data.update({'need_pdf': True, 'sorted_docs': ['ClaimForm', 'TTTaiNan', 'GiayRaVien', 'ChungNhanPhauThuat', 'MP', 'KQXetNghiem', 'VATLLM', 'BANGKE_CPKB', 'BANGKE_CPKB_TYPE2', 'ChanDoanHinhAnh', 'BHYT', 'BaoCaoYTe', 'TomTatBenhAn', 'Other'], 'need_sorted_index': True, 'is_input_pdf': True})
            elif method == 'LayoutRecovery':
                import base64 as b64
                inp_data.update({'pdf_content': b64.b64encode(pdf_content).decode('utf-8') if pdf_content else None, 'output_formats': ['ocr_pdf']})

            inp = Input(data=inp_data)
            
            try:
                s = time.perf_counter()
                out, metadata = reader.methods[method].predict(sub_request_id, inp)
                e = time.perf_counter()
                total_time += (e - s)

                if label_path:
                    try:
                        backend_dir = "/data/ducbm3/DebugTools/backend"
                        if backend_dir not in sys.path: sys.path.append(backend_dir)
                        from accuracy.evaluator import run_accuracy_eval
                        run_accuracy_eval(label_path=label_path, predict_data=out.get_data(), file_name=fp.name, debugger=debugger_obj, request_id=sub_request_id)
                    except Exception: pass
            except InterruptedError:
                # Catch the cancellation exception and stop processing files
                break
            
        # Check if we were cancelled
        if stop_event and stop_event.is_set():
             event_queue.put({"type": "error", "error": "Job cancelled by user"})
        else:
            event_queue.put({
                "type": "finished",
                "request_id": request_id, 
                "method": method,
                "time": total_time,
                "error_code": 0,
                "error_message": "",
            })
        
    except Exception as e:
        import traceback
        traceback.print_exc()
        event_queue.put({"type": "error", "error": str(e)})
    finally:
        context.config_methods['enable_methods'] = old_enable
