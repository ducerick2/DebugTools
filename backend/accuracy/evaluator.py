import os
import json
import Levenshtein
import re

# Reference: /data/ducbm3/Service/llm-demo-service/test_acc_v2.py

UNSIGN_CHARACTERS = {
    'a':'a', 'á':'a', 'à':'a', 'ả':'a', 'ã':'a', 'ạ':'a', 'ă':'a', 'ắ':'a', 'ằ':'a', 'ẳ':'a', 'ẵ':'a', 'ặ':'a', 'â':'a', 'ấ':'a', 'ầ':'a', 'ẩ':'a', 'ẫ':'a', 'ậ':'a',
    'e':'e', 'é':'e', 'è':'e', 'ẻ':'e', 'ẽ':'e', 'ẹ':'e', 'ê':'e', 'ế':'e', 'ề':'e', 'ể':'e', 'ễ':'e', 'ệ':'e',
    'i':'i', 'í':'i', 'ì':'i', 'ỉ':'i', 'ĩ':'i', 'ị':'i',
    'o':'o', 'ó':'o', 'ò':'o', 'ỏ':'o', 'õ':'o', 'ọ':'o', 'ô':'o', 'ố':'o', 'ồ':'o', 'ổ':'o', 'ỗ':'o', 'ộ':'o', 'ơ':'o', 'ớ':'o', 'ờ':'o', 'ở':'o', 'ỡ':'o', 'ợ':'o',
    'u':'u', 'ú':'u', 'ù':'u', 'ủ':'u', 'ũ':'u', 'ụ':'u', 'ư':'u', 'ứ':'u', 'ừ':'u', 'ử':'u', 'ữ':'u', 'ự':'u',
    'y':'y', 'ý':'y', 'ỳ':'y', 'ỷ':'y', 'ỹ':'y', 'ỵ':'y',
    'đ':'d'
}

MARKS = ['.', ',', ';', ':', '-', ' ', '/', '?', '*', '_', '+']

def tone_normalize(text):
    if not text: return ""
    text = text.replace('òa', 'oà')
    text = text.replace('óa', 'oá')
    text = text.replace('ỏa', 'oả')
    text = text.replace('õa', 'oã')
    text = text.replace('ọa', 'oạ')
    text = text.replace('òe', 'oè')
    text = text.replace('óe', 'oé')
    text = text.replace('ỏe', 'oẻ')
    text = text.replace('õe', 'oẽ')
    text = text.replace('ọe', 'oẹ')
    text = text.replace('ùy', 'uỳ')
    text = text.replace('úy', 'uý')
    text = text.replace('ủy', 'uỷ')
    text = text.replace('ũy', 'uỹ')
    text = text.replace('ụy', 'uỵ')
    return text

def remove_sign(text):
    if not text: return ""
    for c, c1 in UNSIGN_CHARACTERS.items():
        text = text.replace(c, c1)
    return text

def strip_marks(text):
    if not text: return ""
    while len(text) > 0 and text[0] in MARKS:
        text = text[1:]
    while len(text) > 0 and text[-1] in MARKS:
        text = text[:-1]
    return text

def normalize_text(text):
    if not text: return ""
    text = str(text).lower()
    text = tone_normalize(text)
    text = remove_sign(text)
    text = strip_marks(text)
    # Match test_acc_v2.py behavior: split and join to normalize spaces
    return " ".join(text.split())

def acc_by_word(label, ocr):
    if not label and not ocr: return 1.0
    if not label or not ocr: return 0.0
    
    label_norm = normalize_text(label)
    ocr_norm = normalize_text(ocr)
    
    if not label_norm and not ocr_norm: return 1.0
    if not label_norm or not ocr_norm: return 0.0

    label_words = label_norm.split(' ')
    ocr_words = ocr_norm.split(' ')

    N = max(len(label_words), len(ocr_words))
    
    # Matching test_acc_v2.py weighted Levenshtein logic
    if len(label_words) >= len(ocr_words):
        distance = Levenshtein.distance(ocr_words, label_words, weights=(1,0,1))
    else:
        distance = Levenshtein.distance(label_words, ocr_words, weights=(1,0,1))
    
    return (N - distance) / N

def get_all_fields_recursive(data, prefix=""):
    """Extracts all primitive field paths from a nested dictionary/list."""
    fields = []
    if isinstance(data, dict):
        for k, v in data.items():
            new_prefix = f"{prefix}.{k}" if prefix else k
            if isinstance(v, dict):
                fields.extend(get_all_fields_recursive(v, new_prefix))
            elif isinstance(v, list):
                if v and isinstance(v[0], dict):
                    fields.extend(get_all_fields_recursive(v[0], new_prefix))
                else:
                    fields.append(new_prefix)
            else:
                fields.append(new_prefix)
    return list(set(fields))

def get_nested_value(data, path, is_prediction=True):
    """
    Polymorphic value retrieval.
    Tries to follow path, but also falls back to flat search if needed.
    """
    if data is None: return "-"
    
    # Handle the common 'result' wrapper or if data is a dict containing 'result'
    if isinstance(data, dict) and 'result' in data:
        data = data['result']
    
    keys = path.split('.')
    curr = data
    
    try:
        for i, k in enumerate(keys):
            # Case 1: List handling (OCROutputGroup list)
            if isinstance(curr, list):
                if not curr: return "-"
                
                found = False
                # Try to find group_name matching the key
                for item in curr:
                    # Support both object attribute and dict access
                    name = getattr(item, 'group_name', None) or (item.get('group_name') if isinstance(item, dict) else None)
                    if name == k:
                        curr = getattr(item, 'infos', None) or (item.get('infos') if isinstance(item, dict) else None)
                        found = True
                        break
                
                if not found:
                    # Fallback for standard list indices or just nested items without groups
                    # Use find_key_recursive locally for this level if it's the leaf
                    if i == len(keys) - 1:
                        return find_key_recursive(curr, k)
                    
                    # Otherwise try taking the first element of the list (typical for diagnose[0])
                    first_item = curr[0]
                    if isinstance(first_item, dict):
                        curr = first_item.get(k, "-")
                    else:
                        curr = getattr(first_item, k, "-")
                continue
            
            # Case 2: Dict/Object handling
            if isinstance(curr, dict):
                curr = curr.get(k, "-")
            else:
                curr = getattr(curr, k, "-")

            # Auto-unwrap OCROutputInfo list if we hit it mid-path or at end
            if isinstance(curr, list) and len(curr) > 0:
                first = curr[0]
                # Check for .value or ['value']
                val = getattr(first, 'value', None)
                if val is None and isinstance(first, dict):
                    val = first.get('value')
                
                if val is not None:
                    curr = val

        # Final check if we have a list of OCROutputInfo at the very end
        if isinstance(curr, list) and len(curr) > 0:
            first = curr[0]
            curr = getattr(first, 'value', None) or (first.get('value') if isinstance(first, dict) else curr)

        if curr is None or curr == "" or curr == "-":
            # Very aggressive fallback: search the whole structure for the last key
            return find_key_recursive(data, keys[-1])
            
        return curr
    except Exception:
        return find_key_recursive(data, keys[-1])

def find_key_recursive(data, target_key):
    """Deep search for a key in any structure."""
    if isinstance(data, dict):
        if target_key in data:
            val = data[target_key]
            if isinstance(val, list) and len(val) > 0:
                first = val[0]
                return getattr(first, 'value', None) or (first.get('value') if isinstance(first, dict) else first)
            return val
        for v in data.values():
            res = find_key_recursive(v, target_key)
            if res != "-": return res
    elif isinstance(data, list):
        for item in data:
            # Special check for OCROutputGroup
            infos = getattr(item, 'infos', None) or (item.get('infos') if isinstance(item, dict) else None)
            if infos:
                res = find_key_recursive(infos, target_key)
                if res != "-": return res
            res = find_key_recursive(item, target_key)
            if res != "-": return res
    return "-"

def evaluate(label_doc, predict_doc, doc_type=None):
    # Dynamically determine fields from the label document
    all_possible_fields = get_all_fields_recursive(label_doc)
    results = []
    total_score = 0
    valid_fields = 0
    
    for field_path in sorted(all_possible_fields):
        l_val = get_nested_value(label_doc, field_path, is_prediction=False)
        p_val = get_nested_value(predict_doc, field_path, is_prediction=True)
        
        # Skip if label is explicitly ignored
        if l_val in ['-', 'uncheck', None]: continue
        
        score = acc_by_word(str(l_val), str(p_val))
        
        results.append({
            "field": field_path,
            "label": l_val,
            "predict": p_val,
            "score": score
        })
        total_score += score
        valid_fields += 1
        
    avg_accuracy = total_score / valid_fields if valid_fields > 0 else 0
    
    return {
        "summary": {
            "avg_accuracy": avg_accuracy,
            "total_fields": valid_fields,
            "total_score": total_score
        },
        "details": results
    }

def run_accuracy_eval(label_path, predict_data, file_name, debugger, request_id):
    if not debugger: return None
    
    error_msg = ""
    result = None
    
    try:
        if not label_path or not os.path.exists(label_path):
            error_msg = f"Label path not found: {label_path}"
            return None

        try:
            with open(label_path, 'r', encoding='utf-8') as f:
                label_data_all = json.load(f)
        except Exception as e:
            error_msg = f"Failed to parse label JSON: {str(e)}"
            return None

        label_doc = None
        # Normalizing filename to match label file
        base_name = os.path.splitext(file_name)[0].strip()
        available_files = []
        
        for item in label_data_all:
            fname = item.get('file', '')
            available_files.append(fname)
            label_file_base = os.path.splitext(fname)[0].strip()
            if label_file_base == base_name:
                if item.get('data'): label_doc = item['data'][0]
                break
        
        if not label_doc and len(label_data_all) == 1:
            label_doc = label_data_all[0].get('data', [None])[0]

        if not label_doc:
            samples = ", ".join(available_files[:3])
            error_msg = f"No ground truth for '{base_name}'. Label file contains: {samples}..."
            return None

        # Predict data can be a list of groups or a single doc dict (from ExtractInformation)
        if not predict_data:
            error_msg = "No prediction data available for evaluation"
            return None
        
        # Pass the data directly, evaluate() and get_nested_value() handle both dict and list
        if isinstance(predict_data, (dict, list)):
            ocr_doc = predict_data
        else:
            error_msg = f"Unexpected prediction data format: {type(predict_data)}"
            return None
            
        result = evaluate(label_doc, ocr_doc)
        
        # Log to debugger
        # We also need to log each detail row for the UI to pick up correctly
        debugger.log_Accuracy(request_id, {"file_name": file_name}, result, "Accuracy")
        return result

    except Exception as e:
        error_msg = f"Unexpected evaluation error: {str(e)}"
        return None
    finally:
        # ALWAYS notify the event queue for the UI
        debugger.event_queue.put({
            "type": "step_done",
            "request_id": request_id,
            "module_name": f"[{file_name}] Accuracy",
            "original_module_name": "Accuracy",
            "file_name": file_name,
            "error_code": 1 if error_msg else 0,
            "error_message": error_msg,
            "result": result
        })
