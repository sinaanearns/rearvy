"""Typed actuation boundary around the unmodified upstream Agent S3.

Upstream's formatter and worker both evaluate an action. Replace both references
before constructing an agent; never evaluate Python supplied by a model.
"""
import ast
import hashlib
import inspect
import json
import math

ALLOWED = frozenset({"click", "type", "scroll", "drag_and_drop",
                     "highlight_text_span", "hotkey", "hold_and_press",
                     "open", "switch_applications", "save_to_knowledge",
                     "wait", "done", "fail"})
MODIFIERS = {"ctrl": "control", "control": "control", "alt": "alt",
             "shift": "shift", "win": "command", "command": "command"}
KEYS = {"enter": "enter", "return": "enter", "esc": "escape", "escape": "escape",
        "backspace": "backspace", "delete": "delete", "tab": "tab", "space": "space",
        "up": "up", "down": "down", "left": "left", "right": "right",
        "home": "home", "end": "end", "pageup": "pageup", "pagedown": "pagedown"}


def text(value, limit=8000):
    if not isinstance(value, str) or len(value) > limit or "\x00" in value:
        raise ValueError("Invalid action text")
    return value


def integer(value, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError("Invalid action number")
    if value != int(value) or not low <= value <= high:
        raise ValueError("Action number outside bounds")
    return int(value)


def key(value):
    value = text(value, 20).lower()
    if value in KEYS:
        return KEYS[value]
    if len(value) == 1 and value.isascii() and value.isalnum():
        return value
    if value.startswith("f") and value[1:].isdigit() and 1 <= int(value[1:]) <= 12:
        return value
    raise ValueError("Unsupported key")


def modifiers(values):
    if not isinstance(values, list) or len(values) > 4:
        raise ValueError("Invalid modifier list")
    return list(dict.fromkeys(MODIFIERS[text(v, 20).lower()] for v in values))


def parse_action(agent, code):
    if not isinstance(code, str) or len(code) > 16000:
        raise ValueError("Invalid action expression")
    node = ast.parse(code.strip(), mode="eval").body
    if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Name) and node.func.value.id == "agent"
            and node.func.attr in ALLOWED):
        raise ValueError("Expected one allowlisted agent action")
    if any(k.arg is None for k in node.keywords):
        raise ValueError("Expanded arguments are not allowed")
    args = [ast.literal_eval(arg) for arg in node.args]
    kwargs = {item.arg: ast.literal_eval(item.value) for item in node.keywords}
    if len(kwargs) != len(node.keywords):
        raise ValueError("Duplicate action arguments")
    method = getattr(agent, node.func.attr)
    if not getattr(method, "is_agent_action", False):
        raise ValueError("Not an upstream action")
    bound = inspect.signature(method).bind(*args, **kwargs)
    bound.apply_defaults()
    return node.func.attr, dict(bound.arguments)


def translate(agent, method, params, obs):
    """Use upstream grounding and OCR, with Rearvy's existing input executor."""
    agent.assign_screenshot(obs)
    actions = []

    def point(description):
        coords = agent.resize_coordinates(agent.generate_coords(text(description, 2000), obs))
        return {"x": integer(coords[0], 0, agent.width - 1),
                "y": integer(coords[1], 0, agent.height - 1)}

    def press(k, mods=None):
        return {"type": "keyPress", "key": key(k), "modifiers": modifiers(mods or [])}

    if method == "click":
        button = params["button_type"]
        if button not in ("left", "middle", "right"):
            raise ValueError("Invalid mouse button")
        actions.append({"type": "click", **point(params["element_description"]),
                        "button": button, "clicks": integer(params["num_clicks"], 1, 3),
                        "modifiers": modifiers(params["hold_keys"])})
    elif method == "type":
        if not isinstance(params["overwrite"], bool) or not isinstance(params["enter"], bool):
            raise ValueError("Invalid typing flags")
        if params["element_description"] is not None:
            actions.append({"type": "click", **point(params["element_description"])})
        if params["overwrite"]:
            actions.extend([press("a", ["ctrl"]), press("backspace")])
        actions.append({"type": "type", "text": text(params["text"])})
        if params["enter"]:
            actions.append(press("enter"))
    elif method == "scroll":
        clicks = integer(params["clicks"], -30, 30)
        if not isinstance(params["shift"], bool):
            raise ValueError("Invalid scroll modifier")
        actions.append({"type": "moveMouse", **point(params["element_description"])})
        if clicks:
            direction = ("left" if clicks > 0 else "right") if params["shift"] else ("up" if clicks > 0 else "down")
            actions.append({"type": "scroll", "amount": abs(clicks), "direction": direction})
    elif method in ("drag_and_drop", "highlight_text_span"):
        if method == "drag_and_drop":
            start = point(params["starting_description"])
            end = point(params["ending_description"])
            mods = modifiers(params["hold_keys"])
        else:
            start_coords = agent.generate_text_coords(text(params["starting_phrase"]), obs, alignment="start")
            end_coords = agent.generate_text_coords(text(params["ending_phrase"]), obs, alignment="end")
            start = {"x": integer(start_coords[0], 0, agent.width - 1), "y": integer(start_coords[1], 0, agent.height - 1)}
            end = {"x": integer(end_coords[0], 0, agent.width - 1), "y": integer(end_coords[1], 0, agent.height - 1)}
            if params["button"] != "left":
                raise ValueError("Text selection requires the left button")
            mods = []
        actions.append({"type": "dragMouse", "fromX": start["x"], "fromY": start["y"],
                        "toX": end["x"], "toY": end["y"], "modifiers": mods})
    elif method in ("hotkey", "hold_and_press"):
        values = params.get("keys", params.get("press_keys", []))
        if not isinstance(values, list) or not 1 <= len(values) <= 8:
            raise ValueError("Invalid keys")
        held = params.get("hold_keys", [])
        if method == "hotkey":
            actions.append(press(values[-1], values[:-1]))
        else:
            actions.extend(press(value, held) for value in values)
    elif method == "open":
        actions.append({"type": "launchApp", "appPath": text(params["app_or_filename"], 1000)})
    elif method == "switch_applications":
        actions.append({"type": "focusWindow", "title": text(params["app_code"], 300)})
    elif method == "wait":
        seconds = params.get("time", params.get("seconds", 1))
        if isinstance(seconds, bool) or not isinstance(seconds, (int, float)) or not 0 <= seconds <= 10:
            raise ValueError("Wait must be between zero and ten seconds")
        actions.append({"type": "wait", "ms": int(seconds * 1000)})
    elif method == "save_to_knowledge":
        notes = params["text"]
        if not isinstance(notes, list) or len(notes) > 20:
            raise ValueError("Invalid notes")
        agent.notes.extend(text(note, 2000) for note in notes)
        agent.notes = agent.notes[-40:]
    return {"method": method, "parameters": params, "actions": actions,
            "terminal": method if method in ("done", "fail") else None}


def install_boundary():
    from gui_agents.s3.utils import common_utils, formatters
    from gui_agents.s3.agents import worker

    def safe_create_code(agent, code, obs):
        cache_key = hashlib.sha256(code.encode() + obs["screenshot"]).hexdigest()
        cache = getattr(agent, "_rearvy_action_cache", None)
        if cache and cache[0] == cache_key:
            return cache[1]
        method, params = parse_action(agent, code)
        result = json.dumps(translate(agent, method, params, obs), allow_nan=False)
        agent._rearvy_action_cache = (cache_key, result)
        return result

    common_utils.create_pyautogui_code = safe_create_code
    formatters.create_pyautogui_code = safe_create_code
    worker.create_pyautogui_code = safe_create_code
    return safe_create_code
